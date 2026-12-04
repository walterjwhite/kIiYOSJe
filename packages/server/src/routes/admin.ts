/**
 * Admin routes — pause/resume kill switch, status read, AI provider config,
 * notification quiet period, and display settings.
 *
 * POST /admin/pause       → activates the paused flag file
 * POST /admin/resume      → removes the paused flag file
 * GET  /admin/status      → returns the last-written status payload (503 if absent)
 * GET  /admin/ai-config   → returns the current effective AI config (key masked)
 * PUT  /admin/ai-config   → writes ~/.config/kIiYOSJe/mind/ai.yml; takes effect on the next signal,
 *                           no server restart required
 * POST /admin/shutdown    → stops the server process (SIGTERM shortly after replying);
 *                           how the extension's Stop/Restart reaches a server it did not start
 * GET  /admin/display     → which signal fields/attributes the extension shows by default
 * PUT  /admin/display     → writes ~/.config/kIiYOSJe/mind/display.yml
 */

import { zValidator } from "@hono/zod-validator";
import type { Db } from "@mind/core";
import {
  AudioSettingsSchema,
  AutolinkSettingsSchema,
  aiBaseUrl,
  aiProvider,
  audioSettings,
  autolinkSettings,
  ClarifySettingsSchema,
  clarifySettings,
  classifyModel,
  contextTokens,
  DecisionSettingsSchema,
  DigestPreferencesSchema,
  DisplaySettingsSchema,
  decisionSettings,
  digestPreferences,
  displaySettings,
  draftModel,
  events,
  FocusSettingsSchema,
  focusSettings,
  isWithinNotificationWindow,
  LearningSettingsSchema,
  learningSettings,
  loadApiKey,
  MeetingSettingsSchema,
  meetingSettings,
  newId,
  pause,
  QuietPeriodConfigSchema,
  quietPeriodConfig,
  ResilienceSettingsSchema,
  readStatus,
  resilienceSettings,
  resume,
  SensitiveSettingsSchema,
  sendingSettings,
  sendingState,
  sensitiveSettings,
  TimeSettingsSchema,
  TriageSettingsSchema,
  timeSettings,
  triageSettings,
  writeAiConfig,
  writeAudioSettings,
  writeAutolinkSettings,
  writeClarifySettings,
  writeDecisionSettings,
  writeDigestPreferences,
  writeDisplaySettings,
  writeFocusSettings,
  writeLearningSettings,
  writeMeetingSettings,
  writeQuietPeriodConfig,
  writeResilienceSettings,
  writeSendingSettings,
  writeSensitiveSettings,
  writeTimeSettings,
  writeTriageSettings,
} from "@mind/core";
import { Hono } from "hono";
import { z } from "zod";

const AiConfigRequestSchema = z.object({
  provider: z.enum([
    "ollama",
    "openai",
    "anthropic",
    "google",
    "openai-compatible",
    "copilot",
    "groq",
    "cerebras",
    "deepseek",
    "kiro",
    "copilot-cli",
  ]),
  classifyModel: z.string().min(1).optional(),
  draftModel: z.string().min(1).optional(),
  baseURL: z.string().url().optional(),
  apiKey: z.string().optional(),
  /** The model's context window; omit to leave the current value alone. */
  contextTokens: z.number().int().min(1024).max(2_000_000).optional(),
});

const SendingChangeSchema = z
  .object({
    sendEnabled: z.boolean().optional(),
    mailboxWriteEnabled: z.boolean().optional(),
    acknowledgeTrash: z.boolean().optional(),
  })
  .strict();

export function adminRouter(db: Db) {
  const app = new Hono();

  app.post("/pause", (c) => {
    pause();
    return c.json({ ok: true, paused: true });
  });

  app.post("/resume", (c) => {
    resume();
    return c.json({ ok: true, paused: false });
  });

  app.post("/shutdown", (c) => {
    // Reply first, then terminate; the delay lets the response flush.
    setTimeout(() => process.kill(process.pid, "SIGTERM"), 100).unref();
    return c.json({ ok: true, stopping: true });
  });

  app.get("/status", (c) => {
    const status = readStatus();
    if (!status) {
      return c.json({ error: "status not available" }, 503);
    }
    return c.json(status);
  });

  // GET /admin/ai-config — current effective config, key presence only (never the value)
  app.get("/ai-config", (c) => {
    return c.json({
      provider: aiProvider(),
      classifyModel: classifyModel(),
      draftModel: draftModel(),
      baseURL: aiBaseUrl(),
      apiKeyConfigured: loadApiKey() !== undefined,
      contextTokens: contextTokens(),
    });
  });

  // PUT /admin/ai-config — overwrite the config file
  app.put("/ai-config", zValidator("json", AiConfigRequestSchema), (c) => {
    const body = c.req.valid("json");
    writeAiConfig(body);
    return c.json({ ok: true });
  });

  // GET /admin/notifications — the current quiet-period window, plus
  // whether a notification sent right now would be allowed through.
  app.get("/notifications", (c) => {
    const config = quietPeriodConfig();
    return c.json({ ...config, allowedNow: isWithinNotificationWindow(new Date(), config) });
  });

  // PUT /admin/notifications — overwrite the quiet-period window.
  // This only gates proactive notifications (e.g. "your brief is ready");
  // it never affects asking for something right now, and never affects
  // ingestion, matching, or drafting.
  app.put("/notifications", zValidator("json", QuietPeriodConfigSchema), (c) => {
    const body = c.req.valid("json");
    writeQuietPeriodConfig(body);
    return c.json({ ok: true });
  });

  // GET /admin/display — which signal fields/attributes the extension shows
  // by default (subject, Cc, Bcc, preferring the HTML body when present).
  app.get("/display", (c) => {
    return c.json(displaySettings());
  });

  // PUT /admin/display — overwrite the display settings.
  app.put("/display", zValidator("json", DisplaySettingsSchema), (c) => {
    const body = c.req.valid("json");
    writeDisplaySettings(body);
    return c.json({ ok: true });
  });

  // GET/PUT /admin/autolink — whether new signals are linked to Goals
  // automatically, and how confident the model must be first.
  // GET/PUT /admin/audio — the voice, speed and tone of the spoken summary, and
  // how Piper is run. The voice name is validated against a strict pattern
  // because it decides which file is downloaded.
  app.get("/audio", (c) => c.json(audioSettings()));
  app.put("/audio", zValidator("json", AudioSettingsSchema), (c) => {
    writeAudioSettings(c.req.valid("json"));
    return c.json({ ok: true });
  });

  app.get("/autolink", (c) => c.json(autolinkSettings()));
  app.put("/autolink", zValidator("json", AutolinkSettingsSchema), (c) => {
    writeAutolinkSettings(c.req.valid("json"));
    return c.json({ ok: true });
  });

  // GET/PUT /admin/focus — how many Goals may be in focus (default 3), when a Goal
  // counts as stale, and how near a deadline brings a Later Goal back.
  app.get("/focus", (c) => c.json(focusSettings()));
  app.put("/focus", zValidator("json", FocusSettingsSchema), (c) => {
    writeFocusSettings(c.req.valid("json"));
    return c.json({ ok: true });
  });

  // GET/PUT /admin/time — the operator timezone wall-clock policy `schedule`
  // limits evaluate against; null means the system local zone.
  app.get("/time", (c) => c.json(timeSettings()));
  app.put("/time", zValidator("json", TimeSettingsSchema), (c) => {
    writeTimeSettings(c.req.valid("json"));
    return c.json({ ok: true });
  });

  // GET/PUT /admin/triage — whether adverts, news, and newsletters are filed to the
  // digest, and the least confidence at which they are.
  app.get("/triage", (c) => c.json(triageSettings()));
  app.put("/triage", zValidator("json", TriageSettingsSchema), (c) => {
    writeTriageSettings(c.req.valid("json"));
    return c.json({ ok: true });
  });

  // GET/PUT /admin/meetings — working hours and how early a meeting appears in the digest.
  app.get("/meetings", (c) => c.json(meetingSettings()));
  app.put("/meetings", zValidator("json", MeetingSettingsSchema), (c) => {
    const settings = c.req.valid("json");
    writeMeetingSettings(settings);
    return c.json({ ok: true });
  });

  // GET/PUT /admin/digest — the operator's interests and mute words for the digest.
  app.get("/digest", (c) => c.json(digestPreferences()));
  app.put("/digest", zValidator("json", DigestPreferencesSchema), (c) => {
    writeDigestPreferences(c.req.valid("json"));
    return c.json({ ok: true });
  });

  // GET/PUT /admin/resilience — timeout, retries, circuit breaker, and the cap on
  // simultaneous model calls. Applies to the next call; no restart.
  app.get("/resilience", (c) => c.json(resilienceSettings()));
  app.put("/resilience", zValidator("json", ResilienceSettingsSchema), (c) => {
    writeResilienceSettings(c.req.valid("json"));
    return c.json({ ok: true });
  });

  // GET/PUT /admin/sending — the two switches for writes that happen without
  // approval: automatic sends (`autonomy: send`) and moving mail to Trash. Off by
  // default. A switch set by its environment variable is locked (409). Paired
  // devices cannot PUT here (devices.ts). Every change writes an event.
  app.get("/sending", (c) => c.json(sendingState()));
  app.put("/sending", zValidator("json", SendingChangeSchema), (c) => {
    const change = c.req.valid("json");
    const state = sendingState();
    const locked = (key: "send" | "mailboxWrite" | "acknowledgeTrash") => state[key].locked;
    if (
      (change.sendEnabled !== undefined && locked("send")) ||
      (change.mailboxWriteEnabled !== undefined && locked("mailboxWrite")) ||
      (change.acknowledgeTrash !== undefined && locked("acknowledgeTrash"))
    ) {
      return c.json({ error: "This switch is set by an environment variable on the server" }, 409);
    }
    const current = sendingSettings();
    writeSendingSettings({
      sendEnabled: change.sendEnabled ?? current.sendEnabled,
      mailboxWriteEnabled: change.mailboxWriteEnabled ?? current.mailboxWriteEnabled,
      acknowledgeTrash: change.acknowledgeTrash ?? current.acknowledgeTrash,
    });
    for (const field of ["sendEnabled", "mailboxWriteEnabled", "acknowledgeTrash"] as const) {
      const value = change[field];
      if (value !== undefined && value !== current[field]) {
        db.insert(events)
          .values({
            id: newId(),
            actor: "user",
            kind: "sending.changed",
            payload: JSON.stringify({ field, enabled: value }),
          })
          .run();
      }
    }
    return c.json({ ok: true, ...sendingState() });
  });

  // GET/PUT /admin/decision — the confidence margin added to every Direction's
  // threshold before it acts without you. Applies to the next signal.
  app.get("/decision", (c) => c.json(decisionSettings()));
  app.put("/decision", zValidator("json", DecisionSettingsSchema), (c) => {
    writeDecisionSettings(c.req.valid("json"));
    return c.json({ ok: true });
  });

  // GET/PUT /admin/sensitive — the topics (legal, financial, health, your own)
  // whose messages are held for you instead of being absorbed or drafted.
  app.get("/sensitive", (c) => c.json(sensitiveSettings()));
  app.put("/sensitive", zValidator("json", SensitiveSettingsSchema), (c) => {
    writeSensitiveSettings(c.req.valid("json"));
    return c.json({ ok: true });
  });

  // GET/PUT /admin/clarify — open questions and conversations: review before send,
  // the trust threshold, and the limits (spec: conversations).
  app.get("/clarify", (c) => c.json(clarifySettings()));
  app.put("/clarify", zValidator("json", ClarifySettingsSchema), (c) => {
    writeClarifySettings(c.req.valid("json"));
    return c.json({ ok: true });
  });

  // GET/PUT /admin/learning — the nightly window in which the learning loop
  // runs on its own (local time, 24-hour HH:MM; default 00:00 to 04:00).
  app.get("/learning", (c) => c.json(learningSettings()));
  app.put("/learning", zValidator("json", LearningSettingsSchema), (c) => {
    writeLearningSettings(c.req.valid("json"));
    return c.json({ ok: true });
  });

  return app;
}
