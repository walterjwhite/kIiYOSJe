/**
 * Work linking — tie a signal to the Goal or PR it belongs to, from the
 * extracted work context alone (ci-failure-linking spec, Requirement 2).
 *
 * Deterministic and conservative:
 *   - an exact `pr:`/`issue:` key owned by exactly one open Goal auto-links,
 *     gated by `autolinkSettings().enabled` exactly like the model link;
 *   - repo-only, branch-only, key-collision, and autolink-disabled matches
 *     become `signal.link_suggested` events for one-click confirm/dismiss;
 *   - a signal already linked to a Goal (or linked by hand) is never
 *     re-linked automatically.
 *
 * Links and suggestions are events only — nothing is stored on the signal
 * row, no migration, and no model is consulted.
 */

import type { AutolinkSettings, Db } from "@mind/core";
import { autolinkSettings, charters, events, newId, signals, thoughts } from "@mind/core";
import { and, asc, eq, inArray, like, or, sql } from "drizzle-orm";
import { githubKey } from "./github-key.js";
import { extractWorkContext, type WorkContext, workContextKeys } from "./work-context.js";

export interface WorkLinkResult {
  readonly kind: "linked" | "suggested" | "none" | "skipped";
  readonly thoughtId?: string;
  readonly key?: string;
  readonly candidates?: readonly string[];
  readonly reason?: "no-context";
}

/** The signal fields linking needs — a stored row or the ingest-time shape. */
export interface LinkableSignal {
  readonly id: string;
  readonly adapter: string;
  readonly threadId: string | null;
  readonly dedupeKey: string;
  readonly subject: string | null;
  readonly body: string;
  /** signals.thought_id as currently stored (the signal's own thought or a link). */
  readonly thoughtId: string | null;
}

/** Branch names too common to be evidence of anything. */
const GENERIC_BRANCHES = new Set([
  "main",
  "master",
  "dev",
  "develop",
  "trunk",
  "head",
  "release",
  "stable",
  "production",
  "prod",
  "staging",
  "test",
  "ci",
]);

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whole-token, case-insensitive match: `name` not inside a longer slug. */
function mentions(text: string, needle: string): boolean {
  return new RegExp(`(?<![A-Za-z0-9_.-])${escapeRe(needle)}(?![A-Za-z0-9_.-])`, "i").test(text);
}

/**
 * githubKey → the open Goals already owning signals that carry it. Only
 * signals that can produce a key are scanned (github adapter threads and
 * message-id dedupe keys), and only links to `goal`-state thoughts count, so
 * closed and parked Goals are ignored by construction.
 */
function goalsByKey(db: Db): Map<string, Set<string>> {
  const rows = db
    .select({
      thoughtId: signals.thoughtId,
      adapter: signals.adapter,
      threadId: signals.threadId,
      dedupeKey: signals.dedupeKey,
    })
    .from(signals)
    .innerJoin(thoughts, eq(signals.thoughtId, thoughts.id))
    .where(
      and(
        eq(thoughts.state, "goal"),
        or(like(signals.adapter, "github%"), like(signals.dedupeKey, "message-id:%")),
      ),
    )
    .all();

  const byKey = new Map<string, Set<string>>();
  for (const row of rows) {
    if (!row.thoughtId) continue;
    const key = githubKey({
      adapter: row.adapter,
      threadId: row.threadId,
      dedupeKey: row.dedupeKey,
    });
    if (!key) continue;
    const owners = byKey.get(key.key) ?? new Set<string>();
    owners.add(row.thoughtId);
    byKey.set(key.key, owners);
  }
  return byKey;
}

/** Open Goals whose title, notes, or charter draft mention the repo or branch. */
function goalsMentioning(db: Db, context: WorkContext): Map<string, "repo" | "branch"> {
  const goals = db
    .select({ id: thoughts.id, title: thoughts.title, body: thoughts.body })
    .from(thoughts)
    .where(eq(thoughts.state, "goal"))
    .all();
  if (goals.length === 0) return new Map();

  const drafts = db
    .select({ thoughtId: charters.thoughtId, draft: charters.draft })
    .from(charters)
    .where(
      inArray(
        charters.thoughtId,
        goals.map((g) => g.id),
      ),
    )
    .all();
  const draftText = new Map<string, string>();
  for (const d of drafts) {
    if (!d.draft) continue;
    draftText.set(d.thoughtId, `${draftText.get(d.thoughtId) ?? ""}\n${d.draft}`);
  }

  const repoName = context.repo.split("/")[1] ?? context.repo;
  const branch =
    context.branch &&
    context.branch.length >= 4 &&
    !GENERIC_BRANCHES.has(context.branch.toLowerCase())
      ? context.branch
      : null;

  const matches = new Map<string, "repo" | "branch">();
  for (const g of goals) {
    const text = `${g.title}\n${g.body}\n${draftText.get(g.id) ?? ""}`;
    if (text.toLowerCase().includes(context.repo) || mentions(text, repoName)) {
      matches.set(g.id, "repo");
    } else if (branch && mentions(text, branch)) {
      matches.set(g.id, "branch");
    }
  }
  return matches;
}

function insertSuggestion(
  db: Db,
  signalId: string,
  candidate: { thoughtId: string; reason: string; key?: string },
  context: WorkContext,
): void {
  db.insert(events)
    .values({
      id: newId(),
      actor: "system",
      kind: "signal.link_suggested",
      payload: JSON.stringify({
        signalId,
        thoughtId: candidate.thoughtId,
        reason: candidate.reason,
        ...(candidate.key ? { key: candidate.key } : {}),
        workContext: context,
      }),
    })
    .run();
}

/**
 * True when the signal is already linked to a Goal or was linked by hand —
 * either way automatic linking must not move it. A signal's own generated
 * thought (seedling/active/disputed) does not count: the model link step has
 * the same overwrite semantics.
 */
function alreadyLinked(db: Db, signal: LinkableSignal): boolean {
  if (signal.thoughtId) {
    const state = db
      .select({ state: thoughts.state })
      .from(thoughts)
      .where(eq(thoughts.id, signal.thoughtId))
      .get()?.state;
    if (state === "goal") return true;
  }
  return (
    db
      .select({ id: events.id })
      .from(events)
      .where(
        and(
          eq(events.kind, "signal.thought_linked"),
          eq(events.actor, "user"),
          sql`json_extract(${events.payload}, '$.signalId') = ${signal.id}`,
        ),
      )
      .limit(1)
      .get() !== undefined
  );
}

/** What linking would do — computed without writing for dry-run previews. */
export type WorkLinkPlan =
  | {
      readonly kind: "linked";
      readonly thoughtId: string;
      readonly key: string;
      readonly context: WorkContext;
    }
  | {
      readonly kind: "suggested";
      readonly candidates: readonly {
        thoughtId: string;
        reason: string;
        key?: string;
      }[];
      readonly context: WorkContext;
    }
  | { readonly kind: "none"; readonly context: WorkContext }
  | { readonly kind: "skipped"; readonly reason: "no-context" };

/**
 * Decide what `linkWorkSignal` would do — reads only, writes nothing. A
 * `linked` plan is the auto-link the caller may apply; `suggested` plans
 * carry the candidates the caller would turn into `signal.link_suggested`
 * events. Shared by the ingest path and the preview endpoint.
 */
export function planWorkLink(
  db: Db,
  signal: LinkableSignal,
  settings: AutolinkSettings = autolinkSettings(),
): WorkLinkPlan {
  const context = extractWorkContext(signal.subject, signal.body);
  if (!context) return { kind: "skipped", reason: "no-context" };

  const linked = alreadyLinked(db, signal);
  const keys = workContextKeys(context);
  const suggestions: { thoughtId: string; reason: string; key?: string }[] = [];
  const seen = new Set<string>();
  const suggest = (thoughtId: string, reason: string, key?: string) => {
    // Never suggest what the signal is already linked to.
    if (thoughtId === signal.thoughtId || seen.has(thoughtId)) return;
    seen.add(thoughtId);
    suggestions.push({ thoughtId, reason, ...(key ? { key } : {}) });
  };

  // ── exact key match ──────────────────────────────────────────────────────
  if (keys.length > 0) {
    const owners = goalsByKey(db);
    let matched = false;
    for (const key of keys) {
      const goals = owners.get(key);
      if (!goals || goals.size === 0) continue;
      matched = true;
      if (goals.size === 1 && !linked && settings.enabled) {
        return { kind: "linked", thoughtId: [...goals][0]!, key, context };
      }
      // Disabled autolink, an existing link, or a two-Goal collision all
      // degrade to suggestions — never a silent second link.
      for (const thoughtId of goals) suggest(thoughtId, "key", key);
    }
    if (matched) {
      return suggestions.length > 0
        ? { kind: "suggested", candidates: suggestions, context }
        : { kind: "none", context };
    }
  }

  // ── repo / branch fallback ───────────────────────────────────────────────
  for (const [thoughtId, reason] of goalsMentioning(db, context)) {
    suggest(thoughtId, reason);
  }
  return suggestions.length > 0
    ? { kind: "suggested", candidates: suggestions, context }
    : { kind: "none", context };
}

/**
 * Dry-run: report what `linkWorkSignal` would do — what would link, or the
 * suggestions it would record — without writing anything. In the spirit of
 * `POST /directions/preview`.
 */
export function previewWorkLink(
  db: Db,
  signal: LinkableSignal,
  settings: AutolinkSettings = autolinkSettings(),
): WorkLinkPlan {
  return planWorkLink(db, signal, settings);
}

/**
 * Link `signal` to the work its extracted context names, or record
 * suggestions. Writes events only; returns what it did for tests and logs.
 */
export function linkWorkSignal(
  db: Db,
  signal: LinkableSignal,
  settings: AutolinkSettings = autolinkSettings(),
): WorkLinkResult {
  const plan = planWorkLink(db, signal, settings);
  if (plan.kind === "skipped") return { kind: "skipped", reason: plan.reason };
  if (plan.kind === "none") return { kind: "none" };

  if (plan.kind === "linked") {
    db.update(signals).set({ thoughtId: plan.thoughtId }).where(eq(signals.id, signal.id)).run();
    db.insert(events)
      .values({
        id: newId(),
        actor: "system",
        kind: "signal.thought_linked",
        payload: JSON.stringify({
          signalId: signal.id,
          thoughtId: plan.thoughtId,
          previousThoughtId: signal.thoughtId,
          auto: true,
          via: "work-context",
          key: plan.key,
          workContext: plan.context,
        }),
      })
      .run();
    return { kind: "linked", thoughtId: plan.thoughtId, key: plan.key };
  }

  for (const s of plan.candidates) insertSuggestion(db, signal.id, s, plan.context);
  return { kind: "suggested", candidates: plan.candidates.map((s) => s.thoughtId) };
}

// ── suggestions on read ──────────────────────────────────────────────────────

export interface PendingLinkSuggestion {
  readonly thoughtId: string;
  readonly title: string | null;
  readonly state: string | null;
  readonly reason: string | null;
  readonly key: string | null;
  readonly workContext: WorkContext | null;
  readonly suggestedAt: string;
}

interface SuggestionEvent {
  readonly at: string;
  readonly kind: string;
  readonly payload: Record<string, unknown>;
}

function signalEvents(db: Db, signalId: string): SuggestionEvent[] {
  return (
    db
      .select({ at: events.at, kind: events.kind, payload: events.payload })
      .from(events)
      .where(
        and(
          sql`${events.kind} in ('signal.link_suggested', 'signal.thought_linked', 'signal.link_dismissed')`,
          sql`json_extract(${events.payload}, '$.signalId') = ${signalId}`,
        ),
      )
      // `at` has millisecond precision; rowid keeps same-instant events in
      // write order so a suggestion can never sort after its own resolution.
      .orderBy(asc(events.at), sql`rowid`)
      .all()
      .flatMap((e) => {
        try {
          const p = JSON.parse(e.payload) as Record<string, unknown>;
          return [{ at: e.at, kind: e.kind, payload: p }];
        } catch {
          return [];
        }
      })
  );
}

/**
 * The link suggestions still awaiting an operator decision, replayed from the
 * event log: a `signal.thought_linked` resolves all of them, a
 * `signal.link_dismissed` resolves the named candidate (or all when it names
 * none). Latest suggestion per Goal wins.
 */
export function pendingLinkSuggestions(db: Db, signalId: string): PendingLinkSuggestion[] {
  const pending = new Map<string, PendingLinkSuggestion>();
  for (const e of signalEvents(db, signalId)) {
    if (e.kind === "signal.thought_linked") {
      pending.clear();
      continue;
    }
    if (e.kind === "signal.link_dismissed") {
      const id = typeof e.payload["thoughtId"] === "string" ? e.payload["thoughtId"] : null;
      if (id === null) pending.clear();
      else pending.delete(id);
      continue;
    }
    const thoughtId = e.payload["thoughtId"];
    if (typeof thoughtId !== "string") continue;
    pending.set(thoughtId, {
      thoughtId,
      title: null,
      state: null,
      reason: typeof e.payload["reason"] === "string" ? e.payload["reason"] : null,
      key: typeof e.payload["key"] === "string" ? e.payload["key"] : null,
      workContext: (e.payload["workContext"] as WorkContext | undefined) ?? null,
      suggestedAt: e.at,
    });
  }
  if (pending.size === 0) return [];

  const goals = new Map<string, { title: string; state: string } | undefined>(
    db
      .select({ id: thoughts.id, title: thoughts.title, state: thoughts.state })
      .from(thoughts)
      .where(inArray(thoughts.id, [...pending.keys()]))
      .all()
      .map((t) => [t.id, t]),
  );
  return [...pending.values()].map((s) => ({
    ...s,
    title: goals.get(s.thoughtId)?.title ?? null,
    state: goals.get(s.thoughtId)?.state ?? null,
  }));
}

export type ConfirmResult =
  | { readonly ok: true; readonly thoughtId: string }
  | { readonly ok: false; readonly status: 404 | 409; readonly error: string };

/**
 * Confirm a pending suggestion: re-validates that the Goal is still open
 * (a Goal closed after the suggestion cannot be linked), then writes the
 * same `signal.thought_linked` event a manual link writes, with
 * `actor: "user"`.
 */
export function confirmLinkSuggestion(db: Db, signalId: string, thoughtId: string): ConfirmResult {
  const pending = pendingLinkSuggestions(db, signalId);
  const suggestion = pending.find((s) => s.thoughtId === thoughtId);
  if (!suggestion) {
    return { ok: false, status: 404, error: "No pending link suggestion for that goal" };
  }
  const goal = db
    .select({ id: thoughts.id, state: thoughts.state })
    .from(thoughts)
    .where(eq(thoughts.id, thoughtId))
    .get();
  if (!goal || goal.state !== "goal") {
    return { ok: false, status: 409, error: "That goal is no longer open" };
  }
  const signal = db
    .select({ thoughtId: signals.thoughtId })
    .from(signals)
    .where(eq(signals.id, signalId))
    .get();
  if (!signal) return { ok: false, status: 404, error: "Not found" };

  db.update(signals).set({ thoughtId }).where(eq(signals.id, signalId)).run();
  db.insert(events)
    .values({
      id: newId(),
      actor: "user",
      kind: "signal.thought_linked",
      payload: JSON.stringify({
        signalId,
        thoughtId,
        previousThoughtId: signal.thoughtId,
        via: "link-suggestion",
        ...(suggestion.key ? { key: suggestion.key } : {}),
        ...(suggestion.workContext ? { workContext: suggestion.workContext } : {}),
      }),
    })
    .run();
  return { ok: true, thoughtId };
}

/**
 * Dismiss pending suggestions — one named Goal, or all of them when
 * `thoughtId` is omitted. Writes `signal.link_dismissed` so Learnings can
 * see the operator declined the match.
 */
export function dismissLinkSuggestions(db: Db, signalId: string, thoughtId?: string): void {
  db.insert(events)
    .values({
      id: newId(),
      actor: "user",
      kind: "signal.link_dismissed",
      payload: JSON.stringify({ signalId, ...(thoughtId ? { thoughtId } : {}) }),
    })
    .run();
}
