/**
 * Builds and returns the Hono application.
 * Separated from the HTTP listener so it can be tested without binding a port.
 */

import type { PackManager } from "@mind/adapters";
import type { Db } from "@mind/core";
import type { AdapterRegistry } from "@mind/pipeline";
import { summarizeForDigest } from "@mind/pipeline";
import { Hono } from "hono";
import { bearerAuth } from "./auth.js";
import { bodyLimit, errorResponse } from "./errors.js";
import { hostGuard } from "./host-guard.js";
import { createPackManager } from "./packs.js";
import { operatorPriority } from "./priority.js";
import { actionsRouter } from "./routes/actions.js";
import { activityRouter } from "./routes/activity.js";
import { adaptersRouter } from "./routes/adapters.js";
import { adminRouter } from "./routes/admin.js";
import { briefRouter } from "./routes/brief.js";
import { calendarRouter } from "./routes/calendar.js";
import { chartersRouter } from "./routes/charters.js";
import { devicesRouter } from "./routes/devices.js";
import { digestRouter } from "./routes/digest.js";
import { directionsRouter } from "./routes/directions.js";
import { eventsRouter } from "./routes/events.js";
import { goalsRouter } from "./routes/goals.js";
import { healthRouter } from "./routes/health.js";
import { learningsRouter } from "./routes/learnings.js";
import { metricsRouter } from "./routes/metrics.js";
import { effectorsRouter, policiesRouter } from "./routes/policy-stores.js";
import { proposalsRouter } from "./routes/proposals.js";
import { questionsRouter } from "./routes/questions.js";
import { queueRouter } from "./routes/queue.js";
import { resolutionsRouter } from "./routes/resolutions.js";
import { searchRouter } from "./routes/search.js";
import { signalsRouter } from "./routes/signals-ingress.js";
import { streamRouter } from "./routes/stream.js";
import { summaryRouter } from "./routes/summary.js";
import { thoughtsRouter } from "./routes/thoughts.js";

export function buildApp(
  db: Db,
  adapters: AdapterRegistry,
  options: { packs?: PackManager; liveAllowed?: () => boolean } = {},
) {
  const app = new Hono();

  // All routes require a valid bearer token: the operator's master token, or a
  // paired device's token checked against its scopes. POST /devices/pair is the
  // single exception and authenticates with a one-time code instead.
  // First, before the token: refuse a Host or Origin that did not come from a program the
  // operator runs (DNS rebinding, a web page calling localhost). See host-guard.ts.
  app.use("/*", hostGuard());
  app.use("/*", bearerAuth(db));
  app.use("/*", bodyLimit);
  // Model calls made for the operator go before background signals.
  app.use("/*", operatorPriority);
  app.onError(errorResponse);

  app.route("/health", healthRouter(adapters, db));
  // Built-in sources and installed adapter packs (spec: adapter-packs).
  app.route(
    "/adapters",
    adaptersRouter(
      db,
      adapters,
      options.packs ?? createPackManager(db, adapters),
      options.liveAllowed ?? (() => true),
    ),
  );
  app.route("/goals", goalsRouter(db));
  // The calendar adapter's last poll lets the Digest and the summary leave out moved and cancelled meetings.
  const calendar = () => adapters.get("calendar")?.calendarSnapshot?.() ?? null;
  app.route("/digest", digestRouter(db, { summarize: summarizeForDigest, calendar }));
  app.route("/brief", briefRouter(db));
  // The upcoming schedule from the ledger's event signals; the snapshot dep
  // reports how fresh the calendar poll behind it is.
  app.route("/calendar", calendarRouter(db, calendar));
  app.route("/thoughts", thoughtsRouter(db));
  // Same base path as thoughts: /thoughts/:id/charters. A charter is a child
  // of one Thought, so its routes live under it rather than at /charters.
  app.route("/thoughts", chartersRouter(db));
  // Open questions on a goal: /thoughts/:id/questions (spec: clarifications).
  app.route("/thoughts", questionsRouter(db, adapters));
  app.route("/directions", directionsRouter(db));
  app.route("/actions", actionsRouter(db, adapters));
  app.route("/signals", signalsRouter(db, adapters));
  app.route("/metrics", metricsRouter(db));
  app.route("/admin", adminRouter(db));
  app.route("/proposals", proposalsRouter(db));
  app.route("/learnings", learningsRouter());
  app.route("/policies", policiesRouter());
  app.route("/effectors", effectorsRouter());
  app.route("/activity", activityRouter());
  app.route("/events", eventsRouter(db));
  app.route("/queue", queueRouter(db));
  app.route("/resolutions", resolutionsRouter(db, adapters));
  // Global recall across signals, goals, directions, questions, actions, notes.
  app.route("/search", searchRouter(db));
  app.route("/summary", summaryRouter(db, undefined, undefined, calendar));
  // Long-lived SSE responses, read-only. GET, so a paired device only needs
  // its `read` scope; the routes themselves are streamed, not JSON.
  app.route("/stream", streamRouter(db));
  app.route("/devices", devicesRouter(db));

  return app;
}
