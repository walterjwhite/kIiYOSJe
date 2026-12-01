/**
 * Top-level pipeline entry point.
 * Runs all steps for a single NewSignal and persists the result.
 * Returns the full result: disposition plus the ids written, so callers can
 * act on more than "what happened" without re-querying the database.
 *
 * Three behaviours beyond PLAN §8 live here, all of them borrowed concepts
 * listed in references.md:
 *   - reply tracking (two-sided, so a send is not silently "absorbed")
 *   - commitment reconciliation (a later message replaces an earlier promise
 *     instead of competing with it)
 *   - disputed thoughts (confident but unanswerable becomes a Thought with the
 *     blocker attached, not a plausible wrong draft)
 *
 * The phases themselves live in ingest-phases.ts; the shared per-run state is
 * IngestContext (ingest-context.ts); the helpers other modules reuse are in
 * ingest-helpers.ts. This file owns the order and the audit event.
 */

import type { Db, NewSignal } from "@mind/core";
import { aiConfigured, events, logger, newId } from "@mind/core";
import type { AdapterRegistry } from "./adapter-registry.js";
import { enterSignal } from "./call-queue.js";
import { charterTextForThread } from "./charter-context.js";
import { unclassified } from "./classifier-stub.js";
import { handleConversationReply } from "./conversation.js";
import { dedupeKey, isDuplicate } from "./dedupe.js";
import type { IngestContext, IngestOverrides, IngestResult } from "./ingest-context.js";
import { markReplyReceived } from "./ingest-helpers.js";
import {
  classifySignal,
  decideSignal,
  draftReply,
  linkGoal,
  linkWorkContext,
  reconcileCommitment,
  recordSignal,
} from "./ingest-phases.js";
import { matchSignal } from "./match.js";
import type { ModelTrace } from "./model.js";
import { normalize } from "./normalize.js";
import { CLASSIFY_PROMPT_VERSION, DRAFT_PROMPT_VERSION } from "./prompt-versions.js";

export type { IngestContext, IngestOverrides, IngestResult } from "./ingest-context.js";
export {
  draftModelId,
  evaluateGuards,
  findOpenCommitmentInThread,
  markThreadAwaitingReply,
} from "./ingest-helpers.js";

export async function ingest(
  db: Db,
  signal: NewSignal,
  adapters: AdapterRegistry,
  overrides?: IngestOverrides,
): Promise<IngestResult> {
  const key = dedupeKey(signal);
  const startedAt = performance.now();
  // Debug record of every model call this signal caused, and why any step
  // did not call one. Stored on the signal.processed event; no message text.
  const aiCalls: ModelTrace[] = [];
  const aiSkipped: Record<string, string> = {};
  const aiOn = aiConfigured();
  const log = logger.child({ component: "pipeline", dedupeKey: key });

  // ── 1. Dedupe ────────────────────────────────────────────────────────────
  if (!overrides?.resume && isDuplicate(db, key)) {
    log.debug("duplicate signal, dropping");
    return {
      disposition: "duplicate",
      signalId: null,
      thoughtId: null,
      actionId: null,
      reason: "already ingested",
    };
  }

  // ── 2. Normalize ─────────────────────────────────────────────────────────
  const {
    body: normalizedBody,
    forwarded: wasForwarded,
    disclaimer: hadDisclaimer,
  } = signal.kind === "event" // it has no quotes, forwards, or footers to strip. // A calendar event's body is mind's own `Event:` / `Starts:` lines, read later by the Digest;
    ? { body: signal.body.trim(), forwarded: false, disclaimer: false }
    : normalize(signal.body, signal.subject ?? null);

  const now = new Date().toISOString();

  // ── 2a. Conversations ────────────────────────────────────────────────────
  // A reply from the person an open-questions Ask went to belongs to that
  // conversation, which decides what it is and what, if anything, is said back
  // (conversation.ts). An unexpected reply is not handled there and continues
  // below, so it reaches the operator like any other signal.
  if (!overrides?.resume) {
    const conversation = await handleConversationReply(db, adapters, signal, normalizedBody);
    if (conversation.handled && conversation.signalId) {
      db.insert(events)
        .values({
          id: newId(),
          actor: "system",
          kind: "signal.conversation",
          payload: JSON.stringify({ signalId: conversation.signalId, reason: conversation.reason }),
        })
        .run();
      return {
        disposition: conversation.disposition ?? "escalated",
        signalId: conversation.signalId,
        thoughtId: null,
        actionId: conversation.actionId ?? null,
        reason: `conversation: ${conversation.reason}`,
      };
    }
  }
  // ── 2c. Signal id for the trace ──────────────────────────────────────────
  // Every model call below is attributed to this signal in the ai.call.*
  // events, so a live view can show which message a call is working on.
  // enterWith scopes to this async context; the next ingest re-sets it, and
  // the id is a label for the trace only — it never reaches a decision.
  const signalId = overrides?.resume?.signalId ?? newId();
  enterSignal(signalId);

  // ── 2b. Reply tracking ───────────────────────────────────────────────────
  // Before anything else: if this signal is an inbound reply in a thread we
  // were waiting on, the wait is over. Recorded whether or not a Direction
  // matches, because it is a fact about the thread, not a decision.
  const replyAnsweredThread = markReplyReceived(db, signal, now);

  // ── 3. Match ─────────────────────────────────────────────────────────────
  const match = matchSignal(db, signal);

  // The goal charter for this thread, if an earlier message already linked it
  // to a goal. A new thread has none yet: the link is made after the draft, so
  // there is nothing to read at this point. Delimited text, never a rule.
  const charterText = charterTextForThread(db, signal.threadId);

  const ctx: IngestContext = {
    db,
    adapters,
    signal,
    overrides,
    key,
    signalId,
    normalizedBody,
    wasForwarded,
    hadDisclaimer,
    now,
    startedAt,
    log,
    aiOn,
    aiCalls,
    aiSkipped,
    learningIds: { classify: [], draft: [] },
    match,
    charterText,
    replyAnsweredThread,
    // Placeholders: classifySignal fills the first group, decideSignal the
    // decision fields. Nothing reads them before their phase runs.
    classifierOut: unclassified(),
    injection: null,
    deadline: { value: null, source: null, droppedModelDate: false },
    escalateBy: null,
    transformedSummary: null,
    sensitive: [],
    commitment: null,
    commitmentThoughtId: null,
    commitmentEvent: null,
    disposition: "escalated",
    disputed: false,
    shouldSend: false,
    sendGates: null,
    reason: "",
    thoughtId: null,
    actionId: null,
  };

  // ── 4. Classify → ground → transform → sensitive ─────────────────────────
  const deferred = await classifySignal(ctx);
  if (deferred) return deferred;

  // ── 4c. Commitment reconciliation ────────────────────────────────────────
  reconcileCommitment(ctx);

  // ── 5. Decide ─────────────────────────────────────────────────────────────
  decideSignal(ctx);

  // ── 6. Record ─────────────────────────────────────────────────────────────
  const duplicate = recordSignal(ctx);
  if (duplicate) return duplicate;

  // ── 6a. Draft and maybe send ─────────────────────────────────────────────
  await draftReply(ctx);

  // ── 6b. Auto-link to a Goal ──────────────────────────────────────────────
  await linkGoal(ctx);

  // ── 6c. Work-context link (CI/build signals → the Goal or PR they belong to)
  linkWorkContext(ctx);

  const {
    classifierOut,
    commitment,
    commitmentEvent,
    deadline,
    disputed,
    escalateBy,
    injection,
    sensitive,
    learningIds,
  } = ctx;

  // Audit event — carries the reasoning, not just the outcome, so the Journal
  // can answer "why did it do that" without a second lookup.
  db.insert(events)
    .values({
      id: newId(),
      actor: "system",
      kind: "signal.processed",
      payload: JSON.stringify({
        signalId,
        adapter: signal.adapter,
        account: signal.account ?? null,
        disposition: ctx.disposition,
        reason: ctx.reason,
        directionId: match?.direction.id ?? null,
        matchedBy: match
          ? match.isFallback
            ? "fallback"
            : `scope:${match.direction.scopeKind}`
          : null,
        confidence: classifierOut.confidence,
        intent: classifierOut.intent,
        signalKind: classifierOut.signalKind,
        urgency: classifierOut.urgency,
        answerable: classifierOut.answerable,
        answerBlocker: classifierOut.answerBlocker,
        sensitiveTopics: classifierOut.sensitiveTopics,
        disputed,
        commitment: commitment?.text ?? classifierOut.commitment,
        commitmentDueDate: commitment?.dueDate ?? null,
        commitmentStatus: commitment?.status ?? null,
        commitmentSuperseded: commitmentEvent?.kind === "commitment.superseded",
        escalateBy,
        category: classifierOut.category ?? "other",
        promptVersions: { classify: CLASSIFY_PROMPT_VERSION, draft: DRAFT_PROMPT_VERSION },
        // What normalize cut or marked. Booleans only: nothing from the text or the forwarded sender.
        forwarded: wasForwarded,
        disclaimer: hadDisclaimer,
        sendGates: ctx.sendGates,
        deadlineSource: deadline.source,
        deadlineDropped: deadline.droppedModelDate,
        sensitive,
        injection: injection
          ? { risk: injection.risk, patterns: injection.patterns, categories: injection.categories }
          : null,
        thoughtId: ctx.thoughtId,
        actionId: ctx.actionId,
        replyReceivedFrom: replyAnsweredThread ? signal.sender : null,
        learnings: learningIds,
        ai: {
          configured: aiOn,
          calls: aiCalls,
          skipped: aiSkipped,
          modelMs: aiCalls.reduce((sum, c) => sum + c.durationMs, 0),
          totalMs: Math.round(performance.now() - startedAt),
        },
      }),
    })
    .run();

  log.info(
    {
      disposition: ctx.disposition,
      directionId: match?.direction.id ?? null,
      signalKind: classifierOut.signalKind,
      answerable: classifierOut.answerable,
      disputed,
      escalateBy,
    },
    "signal processed",
  );
  return {
    disposition: ctx.disposition,
    signalId,
    thoughtId: ctx.thoughtId ?? null,
    actionId: ctx.actionId,
    reason: ctx.reason,
  };
}
