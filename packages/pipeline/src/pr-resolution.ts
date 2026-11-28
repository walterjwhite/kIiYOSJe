/**
 * Resolve signals when the GitHub pull request or issue they belong to closes
 * (pr-resolution spec). The adapter reports state, the Direction's `resolve`
 * rule says what to do, and `decideResolution` (resolve.ts) decides within the
 * Direction's autonomy and the Trash gates.
 *
 * Records: one `actions` row (kind `resolve` or `trash`) and one
 * `signal.resolved` event per signal, with ids, the key, the state, the rule,
 * and the outcome; never a subject, body, or address. The statuses are this
 * feature's own (`observed`, `held`, `resolved`, `trash_pending`, `trashed`,
 * `trash_blocked`, `trash_error`, `kept`, `restored`), so nothing that counts,
 * sends, or undoes replies ever picks these rows up.
 *
 * A move to Trash records its intent first, re-checks every gate just before
 * the provider call, and is safe to repeat (moving a message already in Trash
 * changes nothing).
 */

import {
  actions,
  type Db,
  type DirectionAutonomy,
  directions,
  events,
  isPaused,
  logger,
  mailboxWriteEnabled,
  newId,
  type ResolveRule,
  signals,
} from "@mind/core";
import { and, desc, eq, gte, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { acknowledgeSignal } from "./acknowledge.js";
import type { AdapterRegistry } from "./adapter-registry.js";
import { githubKey } from "./github-key.js";
import { describeModelError } from "./resilience.js";
import { absorbRuleFor, decideResolution, type GitHubState, ruleFor } from "./resolve.js";

const log = logger.child({ module: "pr-resolution" });

/** Signals older than this are not looked at. */
const WINDOW_DAYS = 30;
/** Keys asked of GitHub per pass (spec Requirement 2.4). */
export const MAX_KEYS_PER_PASS = 50;
/** Candidate signals read per pass, newest first. */
const MAX_CANDIDATES = 500;

const RESOLUTION_KINDS = ["resolve", "trash"];

export interface ResolutionPass {
  readonly checked: number;
  readonly resolved: number;
  readonly at: string;
  readonly error?: string;
}

let lastPass: ResolutionPass | null = null;

/** For `/health`: the last pass, or null before the first. */
export function lastResolutionPass(): ResolutionPass | null {
  return lastPass;
}

function held(db: Db, signalId: string): boolean {
  const waitingReply = db
    .select({ id: actions.id })
    .from(actions)
    .where(and(eq(actions.signalId, signalId), eq(actions.status, "proposed")))
    .get();
  if (waitingReply) return true;
  const processed = db
    .select({ payload: events.payload })
    .from(events)
    .where(
      and(
        eq(events.kind, "signal.processed"),
        sql`json_extract(${events.payload}, '$.signalId') = ${signalId}`,
      ),
    )
    .all()
    .map((e) => {
      try {
        return JSON.parse(e.payload) as { sensitive?: unknown; injection?: unknown };
      } catch {
        return {};
      }
    });
  return processed.some(
    (p) => (Array.isArray(p.sensitive) && p.sensitive.length > 0) || Boolean(p.injection),
  );
}

function record(
  db: Db,
  signal: typeof signals.$inferSelect,
  kind: "resolve" | "trash",
  status: string,
  detail: Record<string, unknown>,
): string {
  const id = newId();
  db.insert(actions)
    .values({
      id,
      signalId: signal.id,
      kind,
      payload: JSON.stringify(detail),
      status,
      adapter: signal.adapter,
      account: signal.account,
    })
    .run();
  db.insert(events)
    .values({
      id: newId(),
      actor: "system",
      kind: "signal.resolved",
      payload: JSON.stringify({ signalId: signal.id, actionId: id, ...detail }),
    })
    .run();
  return id;
}

/**
 * One pass: apply the `resolve` rules of every Direction. `rules` comes from the
 * Direction files (directions-loader.ts `loadResolveRules`). The GitHub rules
 * ask GitHub about each signal's pull request or issue; `on_absorb` rules need
 * no GitHub adapter and act on emails a Direction has already absorbed.
 */
export async function runResolution(
  db: Db,
  adapters: AdapterRegistry,
  rules: ReadonlyMap<string, readonly ResolveRule[]>,
  now: Date = new Date(),
): Promise<ResolutionPass> {
  const githubRules = new Map<string, readonly ResolveRule[]>();
  const absorbRules = new Map<string, ResolveRule>();
  for (const [id, list] of rules) {
    const forGitHub = list.filter((r) => r.when !== "on_absorb");
    if (forGitHub.length > 0) githubRules.set(id, forGitHub);
    const onAbsorb = absorbRuleFor(list);
    if (onAbsorb) absorbRules.set(id, onAbsorb);
  }
  const github = await runGitHubPass(db, adapters, githubRules, now);
  const absorbed = await runAbsorbPass(db, adapters, absorbRules, now);
  lastPass = { ...github, resolved: github.resolved + absorbed };
  return lastPass;
}

/**
 * Emails a Direction with an `on_absorb` rule has absorbed: acknowledge them
 * and, within the Direction's autonomy and the Trash gates, move them to Trash.
 * Only absorbed email qualifies. A signal that belongs to a Thought needs the
 * operator, and a calendar event is not mail, so neither is touched. The model
 * has no part in this: the Direction's own disposition was the decision.
 */
async function runAbsorbPass(
  db: Db,
  adapters: AdapterRegistry,
  rules: ReadonlyMap<string, ResolveRule>,
  now: Date,
): Promise<number> {
  if (rules.size === 0) return 0;
  const since = new Date(now.getTime() - WINDOW_DAYS * 86_400_000).toISOString();
  const candidates = db
    .select()
    .from(signals)
    .where(
      and(
        isNotNull(signals.directionId),
        inArray(signals.directionId, [...rules.keys()]),
        eq(signals.disposition, "absorbed"),
        ne(signals.kind, "event"),
        isNull(signals.thoughtId),
        gte(signals.receivedAt, since),
      ),
    )
    .orderBy(desc(signals.receivedAt))
    .limit(MAX_CANDIDATES)
    .all();
  if (candidates.length === 0) return 0;
  const done = new Set(
    db
      .select({ signalId: actions.signalId })
      .from(actions)
      .where(
        and(
          inArray(
            actions.signalId,
            candidates.map((s) => s.id),
          ),
          inArray(actions.kind, RESOLUTION_KINDS),
        ),
      )
      .all()
      .map((r) => r.signalId),
  );
  let resolved = 0;
  for (const signal of candidates) {
    const rule = signal.directionId ? rules.get(signal.directionId) : undefined;
    if (!rule || done.has(signal.id)) continue;
    await resolveOne(db, adapters, signal, null, null, rule);
    resolved++;
  }
  log.info({ resolved }, "pr-resolution: on_absorb pass");
  return resolved;
}

/** Signals whose GitHub pull request or issue has closed. */
async function runGitHubPass(
  db: Db,
  adapters: AdapterRegistry,
  rules: ReadonlyMap<string, readonly ResolveRule[]>,
  now: Date,
): Promise<ResolutionPass> {
  const at = now.toISOString();
  const githubs = adapters.all().filter((a) => typeof a.githubStates === "function");
  if (githubs.length === 0 || rules.size === 0) return { checked: 0, resolved: 0, at };

  const since = new Date(now.getTime() - WINDOW_DAYS * 86_400_000).toISOString();
  const candidates = db
    .select()
    .from(signals)
    .where(
      and(
        isNotNull(signals.directionId),
        inArray(signals.directionId, [...rules.keys()]),
        gte(signals.receivedAt, since),
      ),
    )
    .orderBy(desc(signals.receivedAt))
    .limit(MAX_CANDIDATES)
    .all();
  const done = new Set(
    candidates.length === 0
      ? []
      : db
          .select({ signalId: actions.signalId })
          .from(actions)
          .where(
            and(
              inArray(
                actions.signalId,
                candidates.map((s) => s.id),
              ),
              inArray(actions.kind, RESOLUTION_KINDS),
            ),
          )
          .all()
          .map((r) => r.signalId),
  );

  const byKey = new Map<
    string,
    { kind: "pr" | "issue"; signals: (typeof signals.$inferSelect)[] }
  >();
  for (const s of candidates) {
    if (done.has(s.id)) continue;
    const key = githubKey(s);
    if (!key) continue;
    const entry = byKey.get(key.key) ?? { kind: key.kind, signals: [] };
    entry.signals.push(s);
    byKey.set(key.key, entry);
  }
  const keys = [...byKey.keys()].slice(0, MAX_KEYS_PER_PASS);
  if (keys.length === 0) return { checked: 0, resolved: 0, at };

  // Each GitHub account in turn answers what the ones before could not read:
  // a work repository may be visible only to the work token.
  const states = new Map<string, GitHubState>();
  let failed = false;
  for (const github of githubs) {
    const ask = keys.filter((k) => (states.get(k) ?? "unknown") === "unknown");
    if (ask.length === 0 || !github.githubStates) break;
    try {
      for (const [k, v] of await github.githubStates(ask)) if (v !== "unknown") states.set(k, v);
    } catch (err) {
      failed = true;
      log.warn(
        { adapter: github.id, err: describeModelError(err) },
        "pr-resolution: state check failed",
      );
    }
  }

  let resolved = 0;
  for (const key of keys) {
    const state = states.get(key) ?? "unknown";
    const entry = byKey.get(key);
    if (!entry || state === "open" || state === "unknown") continue;
    for (const signal of entry.signals) {
      const rule = signal.directionId
        ? ruleFor(rules.get(signal.directionId) ?? [], entry.kind, state)
        : null;
      if (!rule) continue;
      await resolveOne(db, adapters, signal, key, state, rule);
      resolved++;
    }
  }
  log.info(
    { checked: keys.length, resolved, durationMs: Date.now() - now.getTime() },
    "pr-resolution: pass",
  );
  return {
    checked: keys.length,
    resolved,
    at,
    ...(failed ? { error: "state check failed" } : {}),
  };
}

async function resolveOne(
  db: Db,
  adapters: AdapterRegistry,
  signal: typeof signals.$inferSelect,
  key: string | null,
  state: GitHubState | null,
  rule: ResolveRule,
): Promise<void> {
  const dir = signal.directionId
    ? db.select().from(directions).where(eq(directions.id, signal.directionId)).get()
    : undefined;
  const autonomy = (dir?.autonomy ?? "observe") as DirectionAutonomy;
  const adapter = adapters.get(signal.adapter);
  const decision = decideResolution({
    autonomy,
    do: rule.do,
    adapterCanTrash: adapter?.capabilities.canTrash === true && typeof adapter.trash === "function",
    mailboxWriteEnabled: mailboxWriteEnabled(),
    paused: isPaused(),
    held: held(db, signal.id),
    approved: false,
  });
  const detail = {
    key,
    state,
    rule: rule.when,
    directionId: signal.directionId,
    outcome: decision.outcome,
    ...(decision.outcome === "observe" ? { would: rule.do } : {}),
    ...(decision.outcome === "blocked" ? { gate: decision.gate } : {}),
  };
  const kind = rule.do === "trash" ? "trash" : "resolve";

  switch (decision.outcome) {
    case "observe":
      record(db, signal, kind, "observed", detail);
      return;
    case "held":
      record(db, signal, kind, "held", detail);
      return;
    case "acknowledge":
      acknowledgeSignal(db, signal.id, "system", { resolvedBy: key ?? rule.when });
      record(db, signal, "resolve", "resolved", detail);
      return;
    case "propose-trash":
      acknowledgeSignal(db, signal.id, "system", { resolvedBy: key ?? rule.when });
      record(db, signal, "trash", "trash_pending", detail);
      return;
    case "blocked":
      acknowledgeSignal(db, signal.id, "system", { resolvedBy: key ?? rule.when });
      record(db, signal, "trash", "trash_blocked", detail);
      return;
    case "trash": {
      acknowledgeSignal(db, signal.id, "system", { resolvedBy: key ?? rule.when });
      // Intent first, then the call.
      const actionId = record(db, signal, "trash", "trash_pending", detail);
      await moveToTrash(db, adapters, actionId, false);
      return;
    }
  }
}

function setStatus(db: Db, actionId: string, status: string, sent = false): void {
  db.update(actions)
    .set({ status, ...(sent ? { sentAt: new Date().toISOString() } : {}) })
    .where(eq(actions.id, actionId))
    .run();
}

function event(db: Db, kind: string, payload: Record<string, unknown>): void {
  db.insert(events)
    .values({
      id: newId(),
      actor: payload["actor"] === "user" ? "user" : "system",
      kind,
      payload: JSON.stringify(payload),
    })
    .run();
}

export type TrashResult =
  | { ok: true; status: "trashed" | "restored" | "kept" }
  | { ok: false; status: number; error: string };

/**
 * Moves a pending signal's email to Trash after re-checking every gate.
 * `approved` is the operator's approval in the Queue (a `draft` Direction).
 */
async function moveToTrash(
  db: Db,
  adapters: AdapterRegistry,
  actionId: string,
  approved: boolean,
): Promise<TrashResult> {
  const action = db.select().from(actions).where(eq(actions.id, actionId)).get();
  if (!action || action.kind !== "trash" || action.status !== "trash_pending" || !action.signalId) {
    return { ok: false, status: 409, error: "Nothing to move to Trash" };
  }
  const signal = db.select().from(signals).where(eq(signals.id, action.signalId)).get();
  if (!signal) return { ok: false, status: 404, error: "Signal not found" };
  const dir = signal.directionId
    ? db.select().from(directions).where(eq(directions.id, signal.directionId)).get()
    : undefined;
  const adapter = adapters.get(signal.adapter);
  const decision = decideResolution({
    autonomy: (dir?.autonomy ?? "observe") as DirectionAutonomy,
    do: "trash",
    adapterCanTrash: adapter?.capabilities.canTrash === true && typeof adapter.trash === "function",
    mailboxWriteEnabled: mailboxWriteEnabled(),
    paused: isPaused(),
    held: held(db, signal.id),
    approved,
  });
  if (decision.outcome !== "trash" || !adapter?.trash) {
    const gate = decision.outcome === "blocked" ? decision.gate : decision.outcome;
    event(db, "signal.trash_blocked", {
      signalId: signal.id,
      actionId,
      gate,
      actor: approved ? "user" : "system",
    });
    return { ok: false, status: 409, error: `Not moved to Trash: ${gate}` };
  }
  try {
    await adapter.trash(signal.externalId);
    setStatus(db, actionId, "trashed", true);
    event(db, "signal.trashed", {
      signalId: signal.id,
      actionId,
      actor: approved ? "user" : "system",
    });
    return { ok: true, status: "trashed" };
  } catch (err) {
    setStatus(db, actionId, "trash_error");
    const reason = describeModelError(err);
    log.warn(
      { adapter: signal.adapter, actionId, err: reason },
      "pr-resolution: move to Trash failed",
    );
    event(db, "signal.trash_failed", { signalId: signal.id, actionId, error: reason });
    return { ok: false, status: 502, error: "The mail provider did not move it to Trash" };
  }
}

/**
 * The operator asked for this email to go to Trash by acknowledging it
 * (ux-improvements spec). The click is the approval, so the Direction's
 * autonomy does not apply; what still gates the write is the adapter's
 * capability, the pause flag, and the held check — the same protections a
 * rule-driven move gets, minus the autonomy bound and the automatic-move
 * switch. Intent is recorded first, exactly like `moveToTrash`, so the move
 * shows under Moved to Trash with Restore and a repeat call is harmless.
 */
export async function moveSignalToTrash(
  db: Db,
  adapters: AdapterRegistry,
  signalId: string,
): Promise<TrashResult> {
  const signal = db.select().from(signals).where(eq(signals.id, signalId)).get();
  if (!signal) return { ok: false, status: 404, error: "Signal not found" };
  const adapter = adapters.get(signal.adapter);
  const fail = (gate: string): TrashResult => {
    event(db, "signal.trash_blocked", { signalId: signal.id, gate, actor: "user" });
    return { ok: false, status: 409, error: `Not moved to Trash: ${gate}` };
  };
  if (adapter?.capabilities.canTrash !== true || typeof adapter.trash !== "function") {
    return fail("adapter_cannot_trash");
  }
  if (isPaused()) return fail("paused");
  if (held(db, signal.id)) return fail("held");

  const detail = { rule: "acknowledge", actor: "user" };
  const actionId = record(db, signal, "trash", "trash_pending", detail);
  try {
    await adapter.trash(signal.externalId);
    setStatus(db, actionId, "trashed", true);
    event(db, "signal.trashed", {
      signalId: signal.id,
      actionId,
      actor: "user",
      rule: "acknowledge",
    });
    return { ok: true, status: "trashed" };
  } catch (err) {
    setStatus(db, actionId, "trash_error");
    const reason = describeModelError(err);
    log.warn(
      { adapter: signal.adapter, actionId, err: reason },
      "pr-resolution: acknowledge-trash failed",
    );
    event(db, "signal.trash_failed", { signalId: signal.id, actionId, error: reason });
    return { ok: false, status: 502, error: "The mail provider did not move it to Trash" };
  }
}

/** The operator approved a pending move in the Queue. Every gate except autonomy still applies. */
export function approveTrash(
  db: Db,
  adapters: AdapterRegistry,
  actionId: string,
): Promise<TrashResult> {
  return moveToTrash(db, adapters, actionId, true);
}

/** The operator chose to keep the email. Nothing changes in the mailbox. */
export function keepMail(db: Db, actionId: string): TrashResult {
  const action = db.select().from(actions).where(eq(actions.id, actionId)).get();
  if (!action || action.kind !== "trash" || action.status !== "trash_pending") {
    return { ok: false, status: 409, error: "Nothing waiting to keep" };
  }
  setStatus(db, actionId, "kept");
  event(db, "signal.trash_kept", { signalId: action.signalId, actionId, actor: "user" });
  return { ok: true, status: "kept" };
}

/** Takes a message mind moved to Trash back out. Allowed while paused: it undoes a write. */
export async function restoreTrash(
  db: Db,
  adapters: AdapterRegistry,
  actionId: string,
): Promise<TrashResult> {
  const action = db.select().from(actions).where(eq(actions.id, actionId)).get();
  if (!action || action.kind !== "trash" || action.status !== "trashed" || !action.signalId) {
    return { ok: false, status: 409, error: "Nothing to restore" };
  }
  const signal = db.select().from(signals).where(eq(signals.id, action.signalId)).get();
  const adapter = signal ? adapters.get(signal.adapter) : undefined;
  if (!signal || !adapter?.untrash)
    return { ok: false, status: 409, error: "This source cannot restore" };
  try {
    await adapter.untrash(signal.externalId);
  } catch (err) {
    log.warn(
      { adapter: signal.adapter, actionId, err: describeModelError(err) },
      "pr-resolution: restore failed",
    );
    return { ok: false, status: 502, error: "The mail provider did not restore it" };
  }
  setStatus(db, actionId, "restored");
  event(db, "signal.trash_restored", { signalId: signal.id, actionId, actor: "user" });
  return { ok: true, status: "restored" };
}
