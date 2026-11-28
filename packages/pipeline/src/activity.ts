/**
 * Nightly Activity summaries (ux-improvements spec, Requirement 7).
 *
 * Once a day, mind appends a dated markdown section — generated only from the
 * events table, never a model call — to the current week's file under
 * activityDir(): `<yyyy>/<mm>.<Month>/<monday-day>`. The files are notes the
 * operator reads and edits, so the job is strictly append-only: it never
 * rewrites or reorders what is already there, and a second run for the same
 * date changes nothing.
 *
 * The section summarizes the day that just ended (yesterday, local time), so
 * it always covers a complete day and can never be an empty "today so far".
 */

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { actions, activityDir, type Db, events, logger, thoughts } from "@mind/core";
import { and, eq, gte, inArray, lt } from "drizzle-orm";

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_INTERVAL_MS = 60 * 60 * 1000; // hourly: cheap, and catches a missed night

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** Local calendar date label, YYYY-MM-DD. */
function dayLabel(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Local midnight of the day containing `date`. */
function localDayStart(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/** Local Monday of the week containing `date`. */
function localMonday(date: Date): Date {
  const day = localDayStart(date);
  day.setDate(day.getDate() - ((day.getDay() + 6) % 7));
  return day;
}

/**
 * `<dir>/<yyyy>/<mm>.<Month>/<monday-day>` — the file for the week containing
 * `date`, named for its Monday (spec: `2026/11.November/23`).
 */
export function activityWeekFile(dir: string, date: Date): string {
  const monday = localMonday(date);
  return join(
    dir,
    String(monday.getFullYear()),
    `${pad(monday.getMonth() + 1)}.${MONTHS[monday.getMonth()]}`,
    pad(monday.getDate()),
  );
}

/** True when the file already carries a `## <label>` section. */
function hasSection(content: string, label: string): boolean {
  return new RegExp(`^##\\s+${label}\\s*$`, "m").test(content);
}

// ── The day's summary, built only from events mind already stores ────────────

/** signal.* event kinds reported under "Signals", in display order. */
const SIGNAL_OUTCOMES: readonly [string, string][] = [
  ["signal.acknowledged", "acknowledged"],
  ["signal.reviewed", "marked reviewed"],
  ["signal.resolved", "resolved"],
  ["signal.deferred", "deferred"],
  ["signal.handed_over", "handed over"],
  ["signal.unfiled", "unfiled"],
  ["signal.thought_linked", "linked to a goal"],
  ["signal.thought_unlinked", "unlinked from a goal"],
  ["signal.reclassified", "reclassified"],
  ["signal.undone", "undone"],
];

const TRASH_KINDS = new Set(["signal.trashed", "signal.trash_restored", "signal.trash_kept"]);
const KNOWN_SIGNAL_KINDS = new Set(SIGNAL_OUTCOMES.map(([kind]) => kind));

function payloadOf(raw: string): Record<string, unknown> {
  try {
    const p: unknown = JSON.parse(raw);
    return typeof p === "object" && p !== null ? (p as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Goal titles for the ids in `payloads`, in first-seen order; missing goals are skipped. */
function goalTitles(db: Db, ids: string[]): string[] {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const rows = db
    .select({ id: thoughts.id, title: thoughts.title })
    .from(thoughts)
    .where(inArray(thoughts.id, unique))
    .all();
  const byId = new Map(rows.map((r) => [r.id, r.title]));
  return unique.map((id) => byId.get(id)).filter((t): t is string => typeof t === "string");
}

function listOrCount(titles: string[], one: string, many: string): string {
  if (titles.length === 0) return "";
  const shown = titles.slice(0, 5).join(", ");
  const more = titles.length > 5 ? `, +${titles.length - 5} more` : "";
  return `${titles.length} ${titles.length === 1 ? one : many} (${shown}${more})`;
}

/** Markdown lines for one local day, from [startIso, endIso). */
export function activitySummary(db: Db, startIso: string, endIso: string): string {
  const rows = db
    .select()
    .from(events)
    .where(and(gte(events.at, startIso), lt(events.at, endIso)))
    .all();

  const focusedIds: string[] = [];
  const doneIds: string[] = [];
  const prunedIds: string[] = [];
  const outcomeCounts = new Map<string, number>(); // event kind -> count
  let trashed = 0;
  let trashRestored = 0;
  let trashKept = 0;
  const sentActionIds: string[] = [];
  const resolvedIds: string[] = [];
  const proposalKinds = new Map<string, string>(); // proposalEventId -> kind

  // direction.proposal events carry the kind; resolved events only carry the id.
  for (const e of db.select().from(events).where(eq(events.kind, "direction.proposal")).all()) {
    const kind = payloadOf(e.payload)["kind"];
    if (typeof kind === "string") proposalKinds.set(e.id, kind);
  }

  for (const e of rows) {
    const p = payloadOf(e.payload);
    switch (e.kind) {
      case "goal.focused":
      case "goal.unfocused":
        if (typeof p["goalId"] === "string") focusedIds.push(p["goalId"]);
        break;
      case "goal.done":
        if (typeof p["goalId"] === "string") doneIds.push(p["goalId"]);
        break;
      case "goal.pruned":
        if (typeof p["goalId"] === "string") prunedIds.push(p["goalId"]);
        break;
      case "signal.trashed":
        trashed += 1;
        break;
      case "signal.trash_restored":
        trashRestored += 1;
        break;
      case "signal.trash_kept":
        trashKept += 1;
        break;
      case "action.sent":
        if (typeof p["actionId"] === "string") sentActionIds.push(p["actionId"]);
        break;
      case "direction.proposal.resolved":
        if (p["resolution"] === "accepted" && typeof p["proposalEventId"] === "string") {
          resolvedIds.push(p["proposalEventId"]);
        }
        break;
      default:
        // Any other signal.* event is still an outcome worth a count, under
        // its own name — a kind this version does not know still shows up.
        if (e.kind.startsWith("signal.") && !TRASH_KINDS.has(e.kind)) {
          outcomeCounts.set(e.kind, (outcomeCounts.get(e.kind) ?? 0) + 1);
        }
    }
  }

  // Replies sent: action.sent covers every outbound action; count only replies.
  let repliesSent = 0;
  if (sentActionIds.length > 0) {
    const replyIds = new Set(
      db
        .select({ id: actions.id })
        .from(actions)
        .where(and(inArray(actions.id, [...new Set(sentActionIds)]), eq(actions.kind, "reply")))
        .all()
        .map((r) => r.id),
    );
    repliesSent = sentActionIds.filter((id) => replyIds.has(id)).length;
  }

  const learningsAccepted = resolvedIds.filter((id) => proposalKinds.get(id) === "learning").length;

  const lines: string[] = [];
  const goalParts = [
    listOrCount(goalTitles(db, focusedIds), "goal focused", "goals focused"),
    listOrCount(goalTitles(db, doneIds), "goal completed", "goals completed"),
    listOrCount(goalTitles(db, prunedIds), "goal pruned", "goals pruned"),
  ].filter(Boolean);
  if (goalParts.length > 0) lines.push(`- Goals: ${goalParts.join("; ")}`);

  const signalParts = SIGNAL_OUTCOMES.flatMap(([kind, label]) => {
    const n = outcomeCounts.get(kind) ?? 0;
    return n > 0 ? [`${n} ${label}`] : [];
  });
  for (const [kind, n] of outcomeCounts) {
    if (!KNOWN_SIGNAL_KINDS.has(kind)) signalParts.push(`${n} ${kind.slice("signal.".length)}`);
  }
  if (signalParts.length > 0) lines.push(`- Signals: ${signalParts.join(", ")}`);

  if (repliesSent > 0) lines.push(`- Replies sent: ${repliesSent}`);

  const mailParts = [
    trashed > 0 ? `${trashed} moved to Trash` : "",
    trashRestored > 0 ? `${trashRestored} restored` : "",
    trashKept > 0 ? `${trashKept} kept` : "",
  ].filter(Boolean);
  if (mailParts.length > 0) lines.push(`- Mail: ${mailParts.join(", ")}`);

  if (learningsAccepted > 0) lines.push(`- Learnings accepted: ${learningsAccepted}`);

  return lines.length > 0 ? `${lines.join("\n")}\n` : "- No recorded activity.\n";
}

// ── Append-only file writes ──────────────────────────────────────────────────

export interface ActivityWrite {
  path: string;
  /** True when a new section was appended; false when the date already had one. */
  written: boolean;
}

/**
 * Appends `## <dayLabel>` for the local day containing `day` to that week's
 * file. Idempotent: a file that already has the section is left untouched.
 */
export function appendActivityForDay(
  db: Db,
  day: Date,
  dir: string = activityDir(),
): ActivityWrite {
  const start = localDayStart(day);
  const end = new Date(start.getTime() + DAY_MS);
  const label = dayLabel(start);
  const path = activityWeekFile(dir, day);

  const existing = existsSync(path) ? readFileSync(path, "utf8") : "";
  if (hasSection(existing, label)) return { path, written: false };

  const summary = activitySummary(db, start.toISOString(), end.toISOString());
  const section = `## ${label}\n\n${summary}`;
  const content = existing
    ? `${existing.endsWith("\n") ? existing : `${existing}\n`}\n${section}\n`
    : `# Week of ${dayLabel(localMonday(day))}\n\n${section}\n`;

  mkdirSync(dirname(path), { recursive: true });
  if (existing) appendFileSync(path, `\n${section}\n`);
  else appendFileSync(path, content);
  return { path, written: true };
}

/** One tick: make sure the day that just ended has its section. */
export function ensureActivity(
  db: Db,
  now: Date = new Date(),
  dir: string = activityDir(),
): ActivityWrite {
  const yesterday = new Date(now.getTime() - DAY_MS);
  return appendActivityForDay(db, yesterday, dir);
}

export function startActivityJob(db: Db, intervalMs = DEFAULT_INTERVAL_MS): NodeJS.Timeout {
  const tick = () => {
    try {
      const r = ensureActivity(db);
      if (r.written) logger.info({ path: r.path }, "activity: wrote daily section");
    } catch (err) {
      logger.warn({ err }, "activity: failed to write daily section");
    }
  };
  tick();
  return setInterval(tick, intervalMs);
}

// ── Listing, for GET /activity ───────────────────────────────────────────────

export interface ActivityFileEntry {
  path: string;
  /** ISO date (YYYY-MM-DD) of the Monday the file is named for — the week's start. */
  week: string;
  modifiedAt: string | null;
}

/** Every weekly file under `dir`, newest week first. */
export function listActivityFiles(dir: string = activityDir()): ActivityFileEntry[] {
  if (!existsSync(dir)) return [];
  const out: ActivityFileEntry[] = [];
  for (const year of readdirSync(dir, { withFileTypes: true })) {
    if (!year.isDirectory() || !/^\d{4}$/.test(year.name)) continue;
    const yearDir = join(dir, year.name);
    for (const month of readdirSync(yearDir, { withFileTypes: true })) {
      if (!month.isDirectory() || !/^\d{2}\./.test(month.name)) continue;
      const mm = month.name.slice(0, 2);
      const monthDir = join(yearDir, month.name);
      for (const file of readdirSync(monthDir, { withFileTypes: true })) {
        if (!file.isFile() || !/^\d{1,2}$/.test(file.name)) continue;
        const path = join(monthDir, file.name);
        let modifiedAt: string | null = null;
        try {
          modifiedAt = statSync(path).mtime.toISOString();
        } catch {
          /* unreadable stat: still list the file */
        }
        out.push({
          path,
          week: `${year.name}-${mm}-${pad(Number(file.name))}`,
          modifiedAt,
        });
      }
    }
  }
  return out.sort((a, b) => b.week.localeCompare(a.week));
}
