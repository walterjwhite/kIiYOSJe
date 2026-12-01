/**
 * The phases of ingest(), in the order ingest.ts runs them. Each takes the
 * shared IngestContext and leaves its outputs on it; the audit event and the
 * return value stay with the orchestrator. The code here is the pipeline's
 * decision path moved verbatim — the phase boundaries are the numbered
 * sections the single function used to carry.
 */

import {
  actions,
  autolinkSettings,
  type DirectionPosture,
  decisionSettings,
  describeError,
  effectiveConfidenceMin,
  events,
  newCommitment,
  newId,
  type OutboundDraft,
  sameCommitmentText,
  sensitiveSettings,
  serializeCommitment,
  signals,
  supersedeCommitment,
  thoughts,
  triageSettings,
  verifyCommitment,
} from "@mind/core";
import { eq } from "drizzle-orm";
import { unclassified } from "./classifier-stub.js";
import type { ClassifierOutput } from "./classify.js";
import { classify } from "./classify.js";
import { groundDeadline, isPlausibleDate } from "./deadlines.js";
import { decide } from "./decide.js";
import { deferSignal, MAX_DEFER_ATTEMPTS } from "./deferral.js";
import { draft } from "./draft.js";
import { computeEscalateBy } from "./escalation.js";
import type { IngestContext, IngestResult } from "./ingest-context.js";
import {
  draftModelId,
  evaluateGuards,
  findOpenCommitmentInThread,
  markThreadAwaitingReply,
} from "./ingest-helpers.js";
import {
  INJECTION_HOLD,
  type InjectionFinding,
  MODEL_INJECTION_FINDING,
  scanForInjection,
} from "./injection.js";
import { learningsForPrompt } from "./learnings.js";
import { chooseLink, LINK_PROMPT_VERSION, proposeLink } from "./link.js";
import { rankGoals } from "./link-candidates.js";
import { loadLinkContext } from "./link-context.js";
import { CLASSIFY_PROMPT_VERSION, DRAFT_PROMPT_VERSION } from "./prompt-versions.js";
import { ModelDeferral } from "./resilience.js";
import { hasAbsorbRule } from "./resolve.js";
import { autoSendGates, recordSendBlocked } from "./send-gates.js";
import { claimSend, markSendFailed, markSent } from "./send-intent.js";
import { findSensitiveTopics } from "./sensitive.js";
import { transform } from "./transform.js";
import { shouldFile } from "./triage.js";
import { linkWorkSignal } from "./work-link.js";

/**
 * Sections 4–4e: the classifier call (or its stand-ins), the grounded
 * deadline, the optional transform, the sensitive-topic scan. Returns the
 * deferral result when the provider is down and tries remain, else null.
 */
export async function classifySignal(ctx: IngestContext): Promise<IngestResult | null> {
  const {
    db,
    signal,
    overrides,
    key,
    signalId,
    normalizedBody,
    match,
    charterText,
    aiOn,
    aiCalls,
    aiSkipped,
    learningIds,
    log,
  } = ctx;

  const classifyLearnings = learningsForPrompt("classify", match?.direction.id ?? null);
  learningIds.classify = classifyLearnings.ids;
  // Known injection phrasing is held for the operator before any model sees it.
  // No model call, no draft, no send: the signal becomes a Thought.
  let injection: InjectionFinding | null = scanForInjection(signal.subject, normalizedBody);
  const checkInjection = decisionSettings().injectionModelCheck;
  if (injection) {
    aiSkipped["classify"] = "possible prompt injection, held for review";
    log.warn(
      { patterns: injection.patterns, categories: injection.categories },
      "possible prompt injection, held for review",
    );
  } else if (overrides?.classifierOutput) aiSkipped["classify"] = "override supplied";
  else if (!aiOn) aiSkipped["classify"] = "no AI provider configured";
  let modelOut: ClassifierOutput;
  try {
    modelOut =
      (injection ? INJECTION_HOLD : undefined) ??
      overrides?.classifierOutput ??
      (await classify({
        signalBody: normalizedBody,
        sender: signal.sender,
        standard: match?.direction.standard ?? null,
        receivedAt: signal.receivedAt,
        matchPrompt: match?.direction.matchPrompt ?? null,
        learnings: classifyLearnings.text,
        sensitiveTopicNames: sensitiveSettings()
          .topics.filter((t) => t.enabled)
          .map((t) => t.name),
        charter: charterText,
        checkInjection,
        onTrace: (t) => aiCalls.push(t),
      }));
    // The model, asked in the same call, suspects the text is instructing the assistant. Held
    // like a phrase match: confidence 0 means decide() escalates it, and no draft is made.
    if (!injection && checkInjection && modelOut.injectionSuspected === true) {
      injection = MODEL_INJECTION_FINDING;
      modelOut = INJECTION_HOLD;
      aiSkipped["draft"] = "possible prompt injection, held for review";
      log.warn(
        { patterns: injection.patterns, categories: injection.categories },
        "possible prompt injection (model), held for review",
      );
    }
  } catch (err) {
    if (!(err instanceof ModelDeferral)) throw err;
    const attempt = overrides?.resume?.attempt ?? 0;
    if (attempt < MAX_DEFER_ATTEMPTS) {
      // The provider is down or slow. That says nothing about the message, so it
      // is stored and tried again later, never absorbed and never lost.
      return deferSignal(db, {
        signal,
        normalizedBody,
        dedupeKey: key,
        directionId: match?.direction.id ?? null,
        reason: err.reason,
        attempt: attempt + 1,
        ...(overrides?.resume ? { existingSignalId: overrides.resume.signalId } : {}),
        signalId,
      });
    }
    // Out of tries: it must not wait for ever. Zero confidence never absorbs, so
    // the operator sees it, and the event says why.
    aiSkipped["classify"] = `model unavailable after ${attempt} tries (${err.reason})`;
    modelOut = unclassified();
  }

  ctx.injection = injection;

  // ── 4a. Ground the dates ─────────────────────────────────────────────────
  // A date read from the message ("by Friday", resolved against when it arrived)
  // wins over the model's. A model date that is in the past or years away is
  // dropped, not trusted (deadlines.ts).
  const deadline = injection
    ? { value: modelOut.escalateBy, source: null, droppedModelDate: false }
    : groundDeadline(
        `${signal.subject ?? ""}\n${normalizedBody}`,
        signal.receivedAt,
        modelOut.escalateBy,
      );
  ctx.deadline = deadline;
  ctx.classifierOut = {
    ...modelOut,
    escalateBy: deadline.value,
    commitmentDueDate:
      modelOut.commitmentDueDate &&
      isPlausibleDate(new Date(modelOut.commitmentDueDate), signal.receivedAt)
        ? modelOut.commitmentDueDate
        : null,
  };

  // ── 4b. Compute escalation deadline ──────────────────────────────────────
  ctx.escalateBy = computeEscalateBy(ctx.classifierOut, signal.receivedAt);

  // ── 4d. Transform (optional display rewrite, never changes routing) ──────
  if (injection) aiSkipped["transform"] = "possible prompt injection, held for review";
  else if (overrides?.transformedSummary !== undefined)
    aiSkipped["transform"] = "override supplied";
  else if (!match?.direction.transformPrompt)
    aiSkipped["transform"] = "direction has no transformPrompt";
  else if (!aiOn) aiSkipped["transform"] = "no AI provider configured";
  ctx.transformedSummary = injection
    ? null
    : overrides?.transformedSummary !== undefined
      ? overrides.transformedSummary
      : match?.direction.transformPrompt
        ? await transform({
            signalBody: normalizedBody,
            subject: signal.subject ?? null,
            sender: signal.sender,
            transformPrompt: match.direction.transformPrompt,
            recipients: signal.recipients,
            onTrace: (t) => aiCalls.push(t),
          })
        : null;

  // ── 4e. Sensitive topics ─────────────────────────────────────────────────
  // The operator's own list (legal, financial, health, anything they add). A
  // topic in the message, or a classifier tag naming one, keeps it out of
  // absorption. Names only are recorded, never text.
  ctx.sensitive = injection
    ? []
    : findSensitiveTopics(
        `${signal.subject ?? ""}\n${normalizedBody}`,
        ctx.classifierOut.sensitiveTopics,
        sensitiveSettings(),
      );

  return null;
}

/**
 * Section 4c: commitment reconciliation. One open commitment per thread. A
 * later message either verifies it, or replaces it — and the replacement
 * keeps the old state in previousStates. The failure this prevents: two
 * competing dates, two reminders, no way to tell which promise is dead.
 */
export function reconcileCommitment(ctx: IngestContext): void {
  const { db, signal, now, signalId, classifierOut, escalateBy } = ctx;
  const open = signal.threadId ? findOpenCommitmentInThread(db, signal.threadId) : null;

  ctx.commitment = null;
  ctx.commitmentThoughtId = null;
  ctx.commitmentEvent = null;
  if (!classifierOut.commitment) return;

  const incoming = newCommitment({
    text: classifierOut.commitment,
    dueDate: classifierOut.commitmentDueDate ?? escalateBy,
    confidence: classifierOut.confidence,
    sourceSignalId: signalId,
    at: now,
  });

  if (!open) {
    ctx.commitment = incoming;
  } else if (
    sameCommitmentText(open.commitment.text, incoming.text) &&
    (incoming.dueDate === null || incoming.dueDate === open.commitment.dueDate)
  ) {
    ctx.commitment = verifyCommitment(open.commitment, now);
    ctx.commitmentThoughtId = open.thoughtId;
    ctx.commitmentEvent = {
      kind: "commitment.verified",
      payload: {
        thoughtId: open.thoughtId,
        signalId,
        text: ctx.commitment.text,
        dueDate: ctx.commitment.dueDate,
      },
    };
  } else {
    ctx.commitment = supersedeCommitment(open.commitment, incoming, now);
    ctx.commitmentThoughtId = open.thoughtId;
    ctx.commitmentEvent = {
      kind: "commitment.superseded",
      payload: {
        thoughtId: open.thoughtId,
        signalId,
        previousText: open.commitment.text,
        previousDueDate: open.commitment.dueDate,
        text: ctx.commitment.text,
        dueDate: ctx.commitment.dueDate,
      },
    };
  }
}

/**
 * Section 5: decide. Runs the Direction's guards and decide(), then applies
 * the post-decide overrides in the same order as before — injection hold,
 * sensitive-topic hold, digest filing.
 */
export function decideSignal(ctx: IngestContext): void {
  const { db, signal, match, classifierOut, injection, sensitive, deadline } = ctx;

  let disposition: IngestContext["disposition"];
  let disputed = false;
  let shouldSend = false;
  let reason = match ? "matched" : "no specific direction";

  if (!match) {
    // No direction and no fallback — this shouldn't happen once ensureFallbackDirection
    // has run, but be safe: escalate so nothing is silently dropped.
    disposition = "escalated";
  } else {
    const dir = match.direction;
    const adapter = ctx.adapters.get(signal.adapter);
    const guards = evaluateGuards(dir, signal, db);
    if (guards.triggered) reason = "guard triggered";

    // The Direction's threshold plus the operator's margin (decision-settings.ts),
    // so an answer that only just clears the threshold does not act alone.
    // Applied to decide()'s input, so the send gates themselves are untouched.
    const confidenceMin = effectiveConfidenceMin(dir.confidenceMin);
    const withinMargin =
      classifierOut.confidence >= dir.confidenceMin && classifierOut.confidence < confidenceMin;

    const outcome = decide({
      posture: dir.posture as DirectionPosture,
      autonomy: dir.autonomy,
      adapterCanSend: adapter?.capabilities.canSend ?? false,
      confidence: classifierOut.confidence,
      confidenceMin,
      classifierOutput: classifierOut,
      guards,
    });

    disposition = outcome.disposition;
    shouldSend = "shouldSend" in outcome ? outcome.shouldSend : false;
    if (outcome.disposition === "escalated" && outcome.disputed) {
      disputed = true;
      reason = classifierOut.answerBlocker ?? "needs my judgement";
    }
    if (withinMargin && dir.posture !== "escalate" && disposition === "escalated" && !disputed) {
      reason = `confidence ${classifierOut.confidence} is within ${
        Math.round((confidenceMin - dir.confidenceMin) * 100) / 100
      } of the ${dir.confidenceMin} threshold`;
    }
    if (injection) {
      // Held whatever the Direction says. The zero confidence of INJECTION_HOLD escalates it in
      // decide() only while the threshold is above 0; a Direction at confidenceMin 0 must not
      // turn a hostile message into a draft or a send.
      disposition = "escalated";
      shouldSend = false;
      reason = "possible prompt injection";
    } else if (sensitive.length > 0 && disposition === "absorbed") {
      // A sensitive topic is never absorbed, drafted, or sent. Applied after
      // decide() so the send gates themselves are untouched.
      disposition = "escalated";
      shouldSend = false;
      reason = `sensitive topic: ${sensitive.join(", ")}`;
    }

    // An advert, news item, or newsletter that needs nothing waits for the digest
    // instead of becoming a Thought. Only a signal that was going to be absorbed
    // can be filed, and an authored Direction's own rules come first (triage.ts).
    if (disposition === "absorbed") {
      const filing = shouldFile({
        category: classifierOut.category ?? "other",
        confidence: classifierOut.confidence,
        signalKind: classifierOut.signalKind,
        hasCommitment: classifierOut.commitment !== null,
        hasDeadline: deadline.value !== null,
        // A `digest`-posture Direction opted in to the digest: its absorbed
        // signals may file like the catch-all's would.
        matchedAuthoredDirection: !match.isFallback && match.direction.posture !== "digest",
        isCalendarEvent: signal.kind === "event",
        held: injection !== null || sensitive.length > 0,
        settings: triageSettings(),
      });
      if (filing.file) {
        disposition = "filed";
        shouldSend = false;
        reason = `filed to the digest: ${filing.category}`;
      }
    }
  }

  ctx.disposition = disposition;
  ctx.disputed = disputed;
  ctx.shouldSend = shouldSend;
  ctx.reason = reason;
}

/**
 * Section 6: record. The Thought is written first: signals.thought_id is a
 * real foreign key. Both are written in one transaction, so a signal that
 * cannot be stored leaves no Thought behind. Returns the duplicate result
 * when a parallel delivery stored the same dedupe key first.
 */
export function recordSignal(ctx: IngestContext): IngestResult | null {
  const {
    db,
    signal,
    key,
    signalId,
    normalizedBody,
    transformedSummary,
    classifierOut,
    match,
    commitment,
    commitmentThoughtId,
    commitmentEvent,
    disputed,
    escalateBy,
    replyAnsweredThread,
    log,
    now,
  } = ctx;

  let thoughtId: string | null = null;
  // Another copy of the same message (a second mailbox polled in parallel) may have been stored
  // while this one was classified. Then this copy is a duplicate, and nothing it wrote is kept.
  let storedElsewhere = false;
  try {
    db.transaction((tx) => {
      if (commitmentThoughtId) {
        const existing = db
          .select()
          .from(thoughts)
          .where(eq(thoughts.id, commitmentThoughtId))
          .get();

        if (existing) {
          thoughtId = existing.id;
          db.update(thoughts)
            .set({
              ...(commitment
                ? {
                    commitment: serializeCommitment(commitment),
                    nextAction: commitment.text,
                    reviewAt: commitment.dueDate,
                    escalateBy: commitment.dueDate,
                  }
                : {}),
              ...(disputed
                ? { state: "disputed", disputedReason: classifierOut.answerBlocker }
                : {}),
              updatedAt: now,
            })
            .where(eq(thoughts.id, thoughtId))
            .run();
        }
      }

      if (
        !thoughtId &&
        (ctx.disposition === "promoted" || ctx.disposition === "escalated" || commitment !== null)
      ) {
        thoughtId = newId();
        db.insert(thoughts)
          .values({
            id: thoughtId,
            title: buildThoughtTitle(classifierOut, signal.sender),
            body: normalizedBody,
            state: disputed ? "disputed" : ctx.disposition === "escalated" ? "active" : "seedling",
            directionId: match?.direction.id ?? null,
            nextAction: commitment?.text ?? classifierOut.commitment,
            reviewAt: commitment?.dueDate ?? null,
            escalateBy: commitment?.dueDate ?? escalateBy,
            commitment: commitment ? serializeCommitment(commitment) : null,
            disputedReason: disputed ? classifierOut.answerBlocker : null,
          })
          .run();
      }

      const row = {
        adapter: signal.adapter,
        account: signal.account ?? null,
        externalId: signal.externalId,
        threadId: signal.threadId,
        sender: signal.sender,
        recipients: JSON.stringify(signal.recipients),
        cc: signal.cc && signal.cc.length > 0 ? JSON.stringify(signal.cc) : null,
        bcc: signal.bcc && signal.bcc.length > 0 ? JSON.stringify(signal.bcc) : null,
        kind: signal.kind,
        subject: signal.subject ?? null,
        body: normalizedBody,
        htmlBody: signal.htmlBody ?? null,
        transformedSummary,
        receivedAt: signal.receivedAt.toISOString(),
        urgencyHint: signal.urgencyHint,
        disposition: ctx.disposition,
        directionId: match?.direction.id ?? null,
        thoughtId,
        signalKind: classifierOut.signalKind,
        category: classifierOut.category ?? "other",
        escalateBy,
        dedupeKey: key,
      };
      if (ctx.overrides?.resume) {
        // The row was stored when the signal was deferred; fill it in. Its dedupe key stays as it
        // was stored: a retried signal is rebuilt from the row and has lost the provider-independent
        // id (Message-ID) the key may have come from, so recomputing it could collide with another row.
        const { dedupeKey: _recomputed, ...update } = row;
        db.update(signals).set(update).where(eq(signals.id, signalId)).run();
      } else {
        const inserted = db
          .insert(signals)
          .values({ id: signalId, ...row })
          .onConflictDoNothing({ target: signals.dedupeKey })
          .run();
        if (inserted.changes === 0) {
          storedElsewhere = true;
          tx.rollback();
        }
      }
    });
  } catch (err) {
    if (!storedElsewhere) throw err;
  }
  if (storedElsewhere) {
    log.debug("duplicate signal stored by a parallel delivery, dropping");
    return {
      disposition: "duplicate",
      signalId: null,
      thoughtId: null,
      actionId: null,
      reason: "already ingested",
    };
  }

  if (commitmentEvent) {
    db.insert(events)
      .values({
        id: newId(),
        actor: "system",
        kind: commitmentEvent.kind,
        payload: JSON.stringify(commitmentEvent.payload),
      })
      .run();
  }

  if (replyAnsweredThread) {
    db.insert(events)
      .values({
        id: newId(),
        actor: "system",
        kind: "reply.received",
        payload: JSON.stringify({
          threadId: replyAnsweredThread,
          signalId,
          sender: signal.sender,
        }),
      })
      .run();
  }

  ctx.thoughtId = thoughtId;
  return null;
}

/**
 * The reply half of the pipeline: draft the answer to an absorbed signal and
 * run the autonomous-send gates. A calendar event or an `on_absorb` rule
 * never reaches this.
 */
export async function draftReply(ctx: IngestContext): Promise<void> {
  const { db, signal, overrides, signalId, normalizedBody, match, classifierOut, charterText } =
    ctx;
  const { aiOn, aiCalls, aiSkipped, learningIds } = ctx;

  // A calendar event is not a message: there is no one to reply to, and the
  // operator has usually already answered the invitation in another client.
  // Absorbing one records it and stops: no draft, no Queue entry.
  // A Direction with an `on_absorb` rule answers with that rule (the resolution
  // pass), not with a reply: no draft, no model call, and nothing sent to an
  // advert's sender.
  if (
    !match ||
    ctx.disposition !== "absorbed" ||
    signal.kind === "event" ||
    hasAbsorbRule(match.direction.resolveRules)
  ) {
    return;
  }

  const dir = match.direction;
  const draftLearnings = learningsForPrompt("draft", dir.id);
  learningIds.draft = draftLearnings.ids;
  const draftBody =
    overrides?.draftBody !== undefined
      ? overrides.draftBody
      : await draft({
          senderBody: normalizedBody,
          sender: signal.sender,
          standard: dir.standard,
          classifierOutput: classifierOut,
          responsePrompt: dir.responsePrompt,
          learnings: draftLearnings.text,
          charter: charterText,
          onTrace: (t) => aiCalls.push(t),
        });
  if (overrides?.draftBody !== undefined) aiSkipped["draft"] = "override supplied";
  else if (!aiOn) aiSkipped["draft"] = "no AI provider configured";

  // A null draft means the drafter is not configured: file the signal
  // instead of proposing an empty message (same rule as the monorepo).
  if (draftBody === null || draftBody.trim() === "") {
    ctx.disposition = "filed";
    ctx.reason = "drafter not configured";
    db.update(signals).set({ disposition: ctx.disposition }).where(eq(signals.id, signalId)).run();
    return;
  }

  ctx.actionId = newId();
  const actionId = ctx.actionId;
  const outbound: OutboundDraft = {
    to: [signal.sender],
    body: draftBody,
    threadId: signal.threadId,
    replyToExternalId: signal.externalId,
  };

  db.insert(actions)
    .values({
      id: actionId,
      thoughtId: ctx.thoughtId ?? null,
      signalId,
      kind: "reply",
      payload: JSON.stringify(outbound),
      status: "proposed",
      adapter: signal.adapter,
      account: signal.account ?? null,
      promptVersions: JSON.stringify({
        classify: CLASSIFY_PROMPT_VERSION,
        draft: DRAFT_PROMPT_VERSION,
      }),
      modelId: draftModelId(aiCalls),
    })
    .run();

  // Autonomous send (PLAN §7). The gates were evaluated in decide(); the
  // kill switch is re-checked here so `mind pause` takes effect even if it
  // was engaged while the draft was being generated. An empty draft is
  // never sent: it stays proposed for the operator.
  const sender = ctx.adapters.get(signal.adapter);
  // Every gate is read again now, after the draft was written: a pause, a switched-off
  // Sending switch, or a Direction moved off `send` in the meantime stops it (send-gates.ts).
  const gates = autoSendGates({
    db,
    directionId: dir.id,
    adapterCanSend: sender?.send !== undefined && sender.capabilities.canSend,
    body: outbound.body,
  });
  ctx.sendGates = { gates: gates.gates, blockedBy: gates.blockedBy };
  const claimed =
    ctx.shouldSend &&
    gates.allowed &&
    sender?.send !== undefined &&
    claimSend(db, actionId, "system", {
      autonomous: true,
      directionId: dir.id,
      gates: gates.gates,
    }) !== null;
  if (!claimed && dir.autonomy === "send") {
    // The Direction would send on its own, and something stopped it: say what.
    recordSendBlocked(db, actionId, gates, {
      directionId: dir.id,
      decidedToSend: ctx.shouldSend,
    });
  }
  if (claimed && sender?.send) {
    // Only the provider call is in the try: a failure after it must not mark a sent reply failed.
    let result: Awaited<ReturnType<NonNullable<typeof sender.send>>> | null = null;
    try {
      result = await sender.send(outbound);
    } catch (err) {
      markSendFailed(db, actionId);
      const error = describeError(err);
      db.insert(events)
        .values({
          id: newId(),
          actor: "system",
          kind: "action.failed",
          payload: JSON.stringify({ actionId, autonomous: true, error }),
        })
        .run();
      ctx.log.error({ actionId, ...error }, "autonomous send failed");
    }
    if (result !== null) {
      markSent(db, actionId, ctx.now);
      // A send is not absorption until the other side answers: start the
      // clock the two-sided metric is computed from.
      markThreadAwaitingReply(db, signal.threadId, ctx.now, ctx.thoughtId);
      db.insert(events)
        .values({
          id: newId(),
          actor: "system",
          kind: "action.sent",
          payload: JSON.stringify({
            actionId,
            externalId: result.externalId,
            autonomous: true,
            directionId: dir.id,
            awaitingReply: signal.threadId !== null,
          }),
        })
        .run();
    }
  }
}

/**
 * Section 6b: auto-link to a Goal. A signal that will show up in the Queue
 * may belong to something the operator is already focused on. Only a
 * confident match is linked; the link is an event, so it is explainable and
 * can be undone.
 */
export async function linkGoal(ctx: IngestContext): Promise<void> {
  const { db, signal, overrides, signalId, normalizedBody } = ctx;
  const { aiOn, aiCalls, aiSkipped } = ctx;
  const autolink = autolinkSettings();
  const queued =
    ctx.disposition === "promoted" || ctx.disposition === "escalated" || ctx.actionId !== null;
  if (ctx.injection) aiSkipped["link"] = "possible prompt injection, held for review";
  if (queued && autolink.enabled && !ctx.injection) {
    // Shortlist the best few goals first, so the model sees three choices and
    // the operator's earlier manual links, not every goal. A message that
    // resembles no goal never reaches the model.
    const context = loadLinkContext(db, { id: signalId, threadId: signal.threadId ?? null });
    const goals = context.goals;
    const candidates = rankGoals(
      {
        sender: signal.sender,
        subject: signal.subject ?? null,
        body: normalizedBody,
        threadGoalIds: context.threadGoalIds,
      },
      goals,
      context.exemplars,
    );
    const overridden = overrides?.linkOutput !== undefined;
    if (goals.length === 0) aiSkipped["link"] = "no goals to link to";
    else if (!overridden && !aiOn) aiSkipped["link"] = "no AI provider configured";
    else if (!overridden && candidates.length === 0)
      aiSkipped["link"] = "no goal resembles the message";
    const proposed = overridden
      ? (overrides?.linkOutput ?? null)
      : await proposeLink({
          signalBody: normalizedBody,
          sender: signal.sender,
          subject: signal.subject ?? null,
          candidates,
          onTrace: (t) => aiCalls.push(t),
        });
    // The model may only pick from what it was shown.
    const link = chooseLink(
      proposed,
      overridden ? goals : candidates.map((c) => c.goal),
      autolink.threshold,
    );
    if (link) {
      db.update(signals).set({ thoughtId: link.thoughtId }).where(eq(signals.id, signalId)).run();
      db.insert(events)
        .values({
          id: newId(),
          actor: "system",
          kind: "signal.thought_linked",
          payload: JSON.stringify({
            signalId,
            thoughtId: link.thoughtId,
            previousThoughtId: ctx.thoughtId ?? null,
            auto: true,
            confidence: link.confidence,
            threshold: autolink.threshold,
            promptVersion: LINK_PROMPT_VERSION,
            candidateIds: candidates.map((c) => c.goal.id),
          }),
        })
        .run();
    }
  } else if (queued) {
    aiSkipped["link"] = "auto-link is turned off";
  }
}

/**
 * Section 6c: work-context linking (ci-failure-linking spec). After the
 * model link step, a deterministic pass extracts repo/branch/workflow/PR
 * context from the stored signal and ties it to the Goal or PR it belongs
 * to — an exact `pr:`/`issue:` key auto-links (under the same autolink
 * switch), anything weaker becomes a `signal.link_suggested` event for the
 * operator to confirm or dismiss. No model call, no stored columns.
 */
export function linkWorkContext(ctx: IngestContext): void {
  const { db, signal, signalId, normalizedBody } = ctx;
  const queued =
    ctx.disposition === "promoted" || ctx.disposition === "escalated" || ctx.actionId !== null;
  if (!queued || ctx.injection) return;

  const stored = db
    .select({ thoughtId: signals.thoughtId })
    .from(signals)
    .where(eq(signals.id, signalId))
    .get();
  linkWorkSignal(db, {
    id: signalId,
    adapter: signal.adapter,
    threadId: signal.threadId ?? null,
    dedupeKey: ctx.key,
    subject: signal.subject ?? null,
    body: normalizedBody,
    thoughtId: stored?.thoughtId ?? null,
  });
}

function buildThoughtTitle(classifierOut: ClassifierOutput, sender: string): string {
  if (classifierOut.intent && classifierOut.intent !== "unclassified — no API key or LLM error") {
    return `${classifierOut.intent} — ${sender}`;
  }
  return `Signal from ${sender}`;
}
