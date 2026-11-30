#!/usr/bin/env node
/**
 * Sets the scene in the sample database for the demo video. It never touches
 * your own database: it refuses unless MIND_DB_PATH names a file called
 * demo.db. Every row it writes has an id starting with "stage-", and `prepare`
 * removes the previous ones first, so it can be run before every take.
 *
 *   MIND_DB_PATH=~/.data/kIiYOSJe/mind/demo/demo.db node stage-demo.mjs prepare
 *   ... stage-demo.mjs urgent      an urgent signal arrives (Focus mode shot)
 *   ... stage-demo.mjs call        a model call starts (Model Trace "Running now")
 *   ... stage-demo.mjs call-done   that call ends
 *
 * `prepare` adds three goals (one in focus, with a description), two recent
 * signals in the goal in focus, files three newsletters and adverts to
 * the Digest, and adds a waiting suggestion from a learning run with its AI
 * explanation. All names and text are synthetic (.test domains).
 */

import { randomUUID } from "node:crypto";
import path from "node:path";
import { eq, like } from "drizzle-orm";
import { actions, events, openDb, signals, thoughts } from "../../../packages/core/dist/index.js";

const what = process.argv[2];
const dbFile = process.env.MIND_DB_PATH ?? "";
if (path.basename(dbFile) !== "demo.db") {
  console.error("refusing: set MIND_DB_PATH to the sample database (a file named demo.db).");
  process.exit(2);
}
const db = openDb(dbFile);
const now = Date.now();
const iso = (msFromNow) => new Date(now + msFromNow).toISOString();
const MIN = 60_000;
const DAY = 86_400_000;

function event(kind, payload, at = iso(0)) {
  db.insert(events)
    .values({
      id: `stage-ev-${randomUUID()}`,
      actor: "system",
      kind,
      at,
      payload: JSON.stringify(payload),
    })
    .run();
}

function signal(id, over) {
  db.insert(signals)
    .values({
      id,
      adapter: "gmail",
      externalId: id,
      sender: "someone@example.test",
      recipients: JSON.stringify(["you@example.test"]),
      kind: "email",
      body: "Synthetic message for the demo.",
      receivedAt: iso(-30 * MIN),
      disposition: "promoted",
      dedupeKey: id,
      ...over,
    })
    .run();
  event("signal.processed", { signalId: id, disposition: over.disposition ?? "promoted" });
}

function clear() {
  db.delete(actions).where(like(actions.signalId, "stage-%")).run();
  db.update(signals).set({ thoughtId: null }).where(like(signals.thoughtId, "stage-%")).run();
  db.delete(events).where(like(events.id, "stage-%")).run();
  db.delete(signals).where(like(signals.id, "stage-%")).run();
  db.delete(thoughts).where(like(thoughts.id, "stage-%")).run();
  // Only the staged goal is in focus.
  db.update(thoughts).set({ focusedAt: null }).where(eq(thoughts.state, "goal")).run();
}

function prepare() {
  clear();
  db.insert(thoughts)
    .values([
      {
        id: "stage-goal-release",
        title: "Ship the 2.4 release",
        state: "goal",
        focusedAt: iso(0),
        body: "## Done when\n\nThe release notes are out and the rollout reaches every region.\n\nWaiting on: the load-test sign-off.",
        escalateBy: iso(3 * DAY),
      },
      {
        id: "stage-goal-hire",
        title: "Hire a platform engineer",
        state: "goal",
        reviewAt: iso(7 * DAY),
        body: "## Done when\n\nThe offer is signed and the start date is on the team calendar.\n\nWaiting on: the panel debriefs and the comp-band approval.",
      },
      {
        id: "stage-goal-vendor",
        title: "Q4 vendor review",
        state: "goal",
        reviewAt: iso(-1 * DAY),
      },
    ])
    .run();

  // Two recent signals in the goal in focus, each one to acknowledge in the
  // Focus mode shot. Recent, because the Queue lists signals from the last days.
  signal("stage-release-1", {
    sender: "qa@example.test",
    subject: "Load-test results for 2.4",
    disposition: "escalated",
    receivedAt: iso(-40 * MIN),
    thoughtId: "stage-goal-release",
  });
  signal("stage-release-2", {
    sender: "docs@example.test",
    subject: "Release notes ready for review",
    disposition: "escalated",
    receivedAt: iso(-25 * MIN),
    thoughtId: "stage-goal-release",
  });

  // Signals waiting in Map: unlinked, so they land in "Signals to map" with a
  // spread of timing buckets (deadline → now/today/this-week/can-wait).
  signal("stage-map-1", {
    sender: "dana@example.test",
    subject: "Can you review the launch checklist?",
    disposition: "escalated",
    escalateBy: iso(2 * 3_600_000),
  });
  signal("stage-map-2", {
    sender: "tom@example.test",
    subject: "Invoice 4471 is nine days overdue",
    disposition: "escalated",
    escalateBy: iso(20 * 3_600_000),
  });
  signal("stage-map-3", {
    sender: "priya@example.test",
    subject: "Q4 roadmap draft — comments by Friday?",
    disposition: "escalated",
    escalateBy: iso(3 * DAY),
  });
  signal("stage-map-4", {
    sender: "sam@example.test",
    subject: "Are we still on for lunch Thursday?",
    disposition: "escalated",
  });

  // A drafted reply waiting for approval: a proposed action on an unlinked
  // signal, so it shows in Map with its draft preview and Approve/Discard.
  const replyBody =
    "Hi Marcus,\n\nThe migration is on track for the 14th. I will send the " +
    "cutover checklist tomorrow morning, and we can walk the rollback plan on " +
    "Thursday if you want a second pair of eyes.\n\nDana";
  signal("stage-reply-1", {
    sender: "marcus@example.test",
    subject: "Re: Platform migration timeline",
    disposition: "escalated",
    body: "Dana — where did we land on the migration date? Ops wants the change freeze window.",
  });
  db.insert(actions)
    .values({
      id: "stage-action-reply",
      signalId: "stage-reply-1",
      kind: "reply",
      payload: JSON.stringify({ body: replyBody }),
      status: "proposed",
      adapter: "gmail",
      createdAt: iso(-10 * MIN),
    })
    .run();

  // The Digest: noise the model was confident about, filed for later.
  signal("stage-digest-1", {
    sender: "weekly@newsletter.example.test",
    subject: "This week in platform engineering",
    disposition: "filed",
    category: "newsletter",
  });
  signal("stage-digest-2", {
    sender: "offers@shop.example.test",
    subject: "48 hours only: 30% off standing desks",
    disposition: "filed",
    category: "advert",
  });
  signal("stage-digest-3", {
    sender: "news@industry.example.test",
    subject: "Industry roundup: three outages and what they taught",
    disposition: "filed",
    category: "news",
  });

  // A waiting suggestion from a learning run, with the run's AI explanation.
  const runAt = iso(-2 * 3_600_000);
  event(
    "learning.insight",
    {
      at: runAt,
      insight: "Most drafts to vendor-rep were discarded; the bar is too low for that sender.",
      proposalCount: 1,
    },
    iso(-2 * 3_600_000 + 400),
  );
  db.insert(events)
    .values({
      id: "stage-proposal",
      actor: "system",
      kind: "direction.proposal",
      at: iso(-2 * 3_600_000 + 100),
      payload: JSON.stringify({
        kind: "narrow",
        directionId: "demo/pm/vendor-noise",
        field: "confidenceMin",
        currentValue: 0.7,
        proposedValue: 0.75,
        rationale: "synthetic",
        evidence: { total: 10, discarded: 4, sent: 2, overrideRate: 0.4 },
      }),
    })
    .run();
  event(
    "learning.run",
    { at: runAt, trigger: "schedule", proposalCount: 1, insight: true, durationMs: 420 },
    iso(-2 * 3_600_000 + 500),
  );
  console.log(
    "staged: 3 goals (1 in focus), 2 linked signals, 4 to map, 1 drafted reply, 3 filed, 1 suggestion",
  );
}

function urgent() {
  signal("stage-urgent", {
    sender: "oncall@ops.example.test",
    subject: "Checkout errors above 2% in eu-west",
    disposition: "escalated",
    receivedAt: iso(0),
    escalateBy: iso(2 * 3_600_000),
  });
  console.log("staged: an urgent signal");
}

function call(done) {
  const payload = {
    callId: "stage-call",
    operation: "draft",
    provider: "ollama",
    model: "qwen3:4b-instruct",
    transport: "http",
    priority: "interactive",
  };
  if (done) event("ai.call.finished", { ...payload, durationMs: 4200, ok: true });
  else event("ai.call.started", payload);
  console.log(done ? "staged: the model call ended" : "staged: a model call started");
}

if (what === "prepare") prepare();
else if (what === "urgent") urgent();
else if (what === "call") call(false);
else if (what === "call-done") call(true);
else {
  console.error("usage: stage-demo.mjs prepare | urgent | call | call-done");
  process.exit(2);
}
