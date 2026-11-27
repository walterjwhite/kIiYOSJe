import { duration } from "./format.js";
/**
 * Plain-language wording for the Learnings view. No vscode import, so it is
 * unit-tested. Everything here describes a proposal the rule-based loop already
 * produced; it never changes what is proposed.
 */

export interface ProposalView {
  kind: "narrow" | "widen" | "new" | "learning";
  directionId: string | null;
  field: string;
  currentValue: unknown;
  proposedValue: unknown;
  rationale: string;
  evidence: { total: number; discarded: number; sent: number; overrideRate: number };
  source?: "loop" | "charter" | undefined;
  /** For a drafted Direction: who wrote the wording. */
  draftedBy?: "model" | "rules" | undefined;
}

export interface ProposalText {
  /** One line saying what is suggested. */
  headline: string;
  /** The exact edit, in words. */
  change: string;
  /** Why, with the counts behind it. */
  why: string;
  /** What Accept does. */
  effect: string;
  /** For a drafted Direction or note: its fields, as label and value, in order. */
  draft?: Array<[string, string]>;
  /** Heading for `draft`. */
  draftTitle?: string;
}

interface DraftView {
  name: string;
  scope: { kind: string; value: string };
  posture: string;
  autonomy: string;
  standard: string;
  matchPrompt?: string | null;
  responsePrompt?: string | null;
}

interface NoteView {
  title: string;
  applies: string;
  /** The note's words, without the front matter. */
  text: string;
}

/** A drafted learning in a suggestion, or null when it is not one. */
function asNote(v: unknown): NoteView | null {
  if (typeof v !== "object" || v === null) return null;
  const d = v as Record<string, unknown>;
  if (typeof d["title"] !== "string" || typeof d["content"] !== "string") return null;
  const text = d["content"].replace(/^---\n[\s\S]*?\n---\n/, "").trim();
  return {
    title: d["title"],
    applies: typeof d["applies"] === "string" ? d["applies"] : "both",
    text,
  };
}

/** The drafted Direction in a suggestion, or null when it carries only a sender. */
function asDraft(v: unknown): DraftView | null {
  if (typeof v !== "object" || v === null) return null;
  const d = v as Record<string, unknown>;
  const scope = d["scope"] as Record<string, unknown> | undefined;
  if (
    typeof d["name"] !== "string" ||
    typeof d["posture"] !== "string" ||
    typeof d["autonomy"] !== "string" ||
    typeof d["standard"] !== "string" ||
    typeof scope?.["kind"] !== "string" ||
    typeof scope["value"] !== "string"
  ) {
    return null;
  }
  return {
    name: d["name"],
    scope: { kind: scope["kind"], value: scope["value"] },
    posture: d["posture"],
    autonomy: d["autonomy"],
    standard: d["standard"],
    matchPrompt: typeof d["matchPrompt"] === "string" ? d["matchPrompt"] : null,
    responsePrompt: typeof d["responsePrompt"] === "string" ? d["responsePrompt"] : null,
  };
}

const percent = (n: number): string => `${Math.round(n * 100)}%`;
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

function asPercent(v: unknown): string {
  return typeof v === "number" ? percent(v) : String(v);
}

const AUTONOMY_MEANING: Record<string, string> = {
  observe: "only records what it would do",
  draft: "writes a draft and waits for you",
  send: "may send after every send gate passes",
};

function autonomyLabel(v: unknown): string {
  const key = String(v);
  const meaning = AUTONOMY_MEANING[key];
  return meaning ? `${key} (${meaning})` : key;
}

export function describeProposal(p: ProposalView): ProposalText {
  const name = p.directionId ?? "";
  const e = p.evidence;
  const days = 7;

  const yamlEffect = p.directionId
    ? `Accept updates the saved Direction and shows the line to change in directions/${p.directionId}.yaml. The file is not edited for you, and until you edit it a restart will undo the change. Reject hides this suggestion for 30 days.`
    : "Accept shows what to add. Nothing is created for you. Reject hides this suggestion for 30 days.";

  if (p.kind === "learning") {
    const note = asNote(p.proposedValue);
    const who =
      p.draftedBy === "model"
        ? " Worded by your model from your corrections; you edit it before it is used."
        : "";
    return {
      headline: note ? `New note: ${note.title}` : "New learning note",
      change: note
        ? `Add the note "${note.title}" (${note.applies === "both" ? "classify and draft" : note.applies}) to ${
            p.directionId ? `the ${p.directionId} Direction` : "every Direction"
          }.`
        : "Add a learning note.",
      why: `${p.rationale}${who}`,
      effect:
        "Accept opens the note as an unsaved file in your learnings folder for you to edit, save, and commit. Nothing is written for you. Reject hides this suggestion for 30 days.",
      ...(note
        ? {
            draft: [["Note", note.text]] as Array<[string, string]>,
            draftTitle: "The drafted note",
          }
        : {}),
    };
  }

  const draft = p.kind === "new" ? asDraft(p.proposedValue) : null;
  if (draft) {
    const who =
      p.draftedBy === "model"
        ? " Worded by your model from how you handled them; you review it before it is used."
        : p.draftedBy === "rules"
          ? " Built from counts alone (no model was used); you review it before it is used."
          : "";
    const rows: Array<[string, string]> = [
      ["Name", draft.name],
      ["Matches", `${draft.scope.kind}: ${draft.scope.value}`],
      ["Posture", draft.posture],
      ["Autonomy", autonomyLabel(draft.autonomy)],
      ["Standard", draft.standard],
    ];
    if (draft.matchPrompt) rows.push(["Matches when", draft.matchPrompt]);
    if (draft.responsePrompt) rows.push(["Response guidance", draft.responsePrompt]);
    return {
      headline: draft.name,
      change: `New Direction for ${draft.scope.value}: posture ${draft.posture}, autonomy ${draft.autonomy}. ${draft.standard}`,
      why: `${p.rationale}${who}`,
      effect:
        p.source === "charter"
          ? "Accept opens the draft for you to save. Nothing is created for you. Reject hides this suggestion for 30 days."
          : "Accept opens the drafted Direction as a file for you to review and save under directions/. Nothing is created for you. Reject hides this suggestion for 30 days.",
      draft: rows,
    };
  }

  if (p.kind === "new") {
    const sender = String(p.proposedValue);
    return {
      headline: sender,
      change: `New Direction that matches messages from ${sender}.`,
      why: `${plural(e.total, "message")} from this sender matched no Direction in the last ${days} days, so each one landed in the catch-all and needed your attention.`,
      effect: yamlEffect,
    };
  }

  if (p.field === "confidenceMin" && p.kind === "narrow") {
    return {
      headline: `Be pickier about "${name}"`,
      change: `Minimum confidence ${asPercent(p.currentValue)} → ${asPercent(p.proposedValue)}. Below that, a message is shown to you instead of handled by this Direction.`,
      why: `You discarded ${e.discarded} of its ${plural(e.total, "decision")} in the last ${days} days (${percent(e.overrideRate)}). Above 20% suggests it is catching things it should not.`,
      effect: yamlEffect,
    };
  }

  if (p.field === "confidenceMin") {
    return {
      headline: `Be less picky about "${name}"`,
      change: `Minimum confidence ${asPercent(p.currentValue)} → ${asPercent(p.proposedValue)}. More messages are handled by this Direction without reaching you.`,
      why: `You approved ${plural(e.sent, "send")} and discarded ${percent(e.overrideRate)} of its ${plural(e.total, "decision")} in the last ${days} days. Under 10% suggests the bar can come down.`,
      effect: yamlEffect,
    };
  }

  if (p.field === "autonomy") {
    return {
      headline:
        p.proposedValue === "send"
          ? `Allow "${name}" to send`
          : `Start drafting replies for "${name}"`,
      change: `Autonomy ${autonomyLabel(p.currentValue)} → ${autonomyLabel(p.proposedValue)}.${p.proposedValue === "send" ? " Sending still needs MIND_SEND_ENABLED=true and no pause." : ""}`,
      why: `You approved ${plural(e.sent, "send")} and discarded ${percent(e.overrideRate)} of its ${plural(e.total, "decision")} in the last ${days} days. Under 10% with at least 3 sends suggests it can do more.`,
      effect: yamlEffect,
    };
  }

  return {
    headline: `Change ${p.field} for "${name}"`,
    change: `${p.field}: ${JSON.stringify(p.currentValue)} → ${JSON.stringify(p.proposedValue)}`,
    why: p.rationale,
    effect: yamlEffect,
  };
}

export interface ScheduleView {
  window: {
    windowStart: string;
    windowEnd: string;
    idleEnabled?: boolean;
    idleMinutes?: number;
    minNewDecisions?: number;
    minGapMinutes?: number;
  };
  lastRun: {
    at: string;
    trigger: "schedule" | "idle" | "manual";
    proposalCount: number;
    durationMs?: number;
  } | null;
  /** True while a run is in progress on the server. */
  running?: boolean;
}

export function describeSchedule(s: ScheduleView, format: (iso: string) => string): string {
  const window =
    s.window.windowStart === s.window.windowEnd
      ? "at any time of day"
      : `between ${s.window.windowStart} and ${s.window.windowEnd}`;
  const w = s.window;
  const idle = w.idleEnabled
    ? ` It also runs when you have been idle for ${w.idleMinutes} min and at least ${plural(w.minNewDecisions ?? 0, "new decision")} came in, at most once every ${duration((w.minGapMinutes ?? 0) * 60_000)}.`
    : "";
  const next = `Runs by itself once a night ${window}, in this computer's time.${idle} Change it in Settings.`;
  const now = s.running ? " Running now." : "";
  if (!s.lastRun) return `${next} It has not run yet.${now}`;
  const who =
    s.lastRun.trigger === "schedule"
      ? "overnight"
      : s.lastRun.trigger === "idle"
        ? "when idle"
        : "by you";
  const took = s.lastRun.durationMs === undefined ? "" : `took ${duration(s.lastRun.durationMs)}, `;
  return `${next} Last run: ${format(s.lastRun.at)}, ${who}, ${took}${plural(s.lastRun.proposalCount, "new suggestion")}.${now}`;
}

/** One suggestion as the details view gets it from `GET /proposals/:id`. */
export interface ProposalDetailView {
  eventId: string;
  at: string;
  status: "pending" | "accepted" | "rejected" | "superseded";
  source: "loop" | "charter";
  resolvedAt: string | null;
  yamlChange?: string | null;
  proposal: ProposalView;
  run: {
    at: string;
    trigger: "schedule" | "idle" | "manual";
    durationMs: number | null;
    insight?: string | null;
  } | null;
  direction: {
    id: string;
    name: string;
    autonomy: string;
    confidenceMin: number;
    enabled: boolean;
  } | null;
}

const STATUS_LABEL: Record<ProposalDetailView["status"], string> = {
  pending: "Waiting for your answer",
  accepted: "Accepted",
  rejected: "Rejected",
  superseded: "Replaced by a newer suggestion",
};

const TRIGGER_LABEL: Record<"schedule" | "idle" | "manual", string> = {
  schedule: "Overnight",
  idle: "When you were idle",
  manual: "Started by you",
};

/**
 * The facts on a suggestion's details view, as label and value, in order.
 * `stamp` formats a time (format.ts), passed in so tests do not depend on the
 * machine's locale. Counts are the ones the rule-based loop used.
 */
export function proposalDetailRows(
  d: ProposalDetailView,
  stamp: (iso: string) => string,
): Array<[string, string]> {
  const rows: Array<[string, string]> = [
    ["Status", STATUS_LABEL[d.status]],
    ["Suggested", stamp(d.at)],
  ];
  if (d.resolvedAt) rows.push(["Answered", stamp(d.resolvedAt)]);
  rows.push([
    "Learning run",
    d.run
      ? [
          TRIGGER_LABEL[d.run.trigger],
          stamp(d.run.at),
          ...(d.run.durationMs === null ? [] : [`took ${duration(d.run.durationMs)}`]),
        ].join(", ")
      : "Not linked to a recorded run",
  ]);
  rows.push([
    "Direction",
    d.proposal.directionId
      ? d.direction
        ? `${d.direction.name} (${d.direction.id})`
        : `${d.proposal.directionId} (no longer exists)`
      : "A new Direction",
  ]);
  if (d.direction) {
    rows.push([
      "Direction now",
      `${d.direction.autonomy}, minimum confidence ${percent(d.direction.confidenceMin)}, ${d.direction.enabled ? "on" : "off"}`,
    ]);
  }
  const e = d.proposal.evidence;
  rows.push([
    "Evidence",
    d.source === "charter"
      ? "From a goal charter you wrote, not from counting decisions"
      : d.proposal.kind === "learning"
        ? `${plural(e.total, "correction")} in the 30 days before it was suggested, ${e.discarded} of them discarded drafts`
        : `${plural(e.total, "decision")} in the 7 days before it was suggested: ${e.discarded} discarded, ${e.sent} sent (${percent(e.overrideRate)} discarded)`,
  ]);
  return rows;
}
