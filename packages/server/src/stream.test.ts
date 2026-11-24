/**
 * /stream — live tail for local clients.
 *
 * The stream is a long-lived response, so each test reads only until the
 * frame it needs, then cancels the reader. Every case uses its own in-memory
 * database; nothing here touches a real provider or the real config dir.
 */

import { describe, it, expect } from "vitest";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "@mind/core";
import { AdapterRegistry } from "@mind/pipeline";
import * as auth from "./auth.js";
import { buildApp } from "./app.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = join(__dirname, "..", "..", "core", "migrations");

process.env["MIND_TEST_TOKEN"] = "test-token";
process.env["MIND_CONFIG_DIR"] = mkdtempSync(join(tmpdir(), "mind-stream-config-"));
process.env["MIND_DATA_DIR"] = mkdtempSync(join(tmpdir(), "mind-stream-data-"));

function openTestDb() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  return db;
}

function newApp() {
  const db = openTestDb();
  return { db, app: buildApp(db, new AdapterRegistry()) };
}

function insertSignal(
  db: ReturnType<typeof openTestDb>,
  id: string,
  receivedAt: string,
  body = "hello",
) {
  db.insert(schema.signals)
    .values({
      id,
      adapter: "test",
      externalId: `external-${id}`,
      threadId: null,
      sender: "a@example.com",
      recipients: JSON.stringify(["me@example.com"]),
      kind: "message",
      subject: `subject ${id}`,
      body,
      receivedAt,
      urgencyHint: null,
      dedupeKey: `test:${id}`,
    })
    .run();
}

const headers = () => ({ Authorization: `Bearer ${auth.getToken()}` });

/** Reads frames until `done(buffer)` is true, then leaves the reader open. */
async function readUntil(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  done: (buffer: string) => boolean,
  timeoutMs = 3_000,
): Promise<string> {
  const decoder = new TextDecoder();
  let buffer = "";
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const result = await Promise.race([
      reader.read(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`timed out waiting for stream frame; saw:\n${buffer}`)),
          Math.max(10, deadline - Date.now()),
        );
      }),
    ]).finally(() => {
      if (timer) clearTimeout(timer);
    });

    if (result.done) break;
    buffer += decoder.decode(result.value, { stream: true });
    if (done(buffer)) return buffer;
  }

  throw new Error(`stream ended before the expected frame; saw:\n${buffer}`);
}

describe("/stream/signals", () => {
  it("rejects a request without a token", async () => {
    const { app } = newApp();
    const res = await app.request("/stream/signals");
    expect(res.status).toBe(401);
  });

  it("opens an event stream and announces the starting cursor", async () => {
    const { app } = newApp();
    const res = await app.request("/stream/signals?since=1970-01-01T00:00:00.000Z", {
      headers: headers(),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");

    const reader = res.body!.getReader();
    try {
      const text = await readUntil(reader, (buf) => buf.includes("event: ready"));
      expect(text).toContain("mind.stream/1");
    } finally {
      await reader.cancel();
    }
  });

  it("replays signals after the given since cursor, oldest first", async () => {
    const { db, app } = newApp();
    const old = new Date(Date.now() - 2 * 3_600_000).toISOString();
    const newer = new Date(Date.now() - 3_600_000).toISOString();
    insertSignal(db, "sig-old", old);
    insertSignal(db, "sig-new", newer);

    const res = await app.request(`/stream/signals?since=${encodeURIComponent(old)}&interval=250`, {
      headers: headers(),
    });
    const reader = res.body!.getReader();
    try {
      const text = await readUntil(
        reader,
        (buf) => buf.includes("sig-old") && buf.includes("sig-new"),
      );
      expect(text.indexOf("sig-old")).toBeLessThan(text.indexOf("sig-new"));
    } finally {
      await reader.cancel();
    }
  });

  it("pushes a signal that arrives after the stream is open", async () => {
    const { db, app } = newApp();
    const res = await app.request("/stream/signals?interval=250", { headers: headers() });
    const reader = res.body!.getReader();

    try {
      await readUntil(reader, (buf) => buf.includes("event: ready"));
      insertSignal(db, "sig-live", new Date().toISOString());

      const text = await readUntil(reader, (buf) => buf.includes("sig-live"), 5_000);
      expect(text).toContain("event: signal");
    } finally {
      await reader.cancel();
    }
  });

  it("resumes after Last-Event-ID without repeating the cursor row", async () => {
    const { db, app } = newApp();
    const first = new Date(Date.now() - 2 * 3_600_000).toISOString();
    const second = new Date(Date.now() - 3_600_000).toISOString();
    insertSignal(db, "sig-first", first);
    insertSignal(db, "sig-second", second);

    // Connect once, capture the id of the first signal's frame, then reconnect
    // with it exactly as a client would after a dropped connection.
    const initial = await app.request(
      `/stream/signals?since=${encodeURIComponent(first)}&interval=250`,
      { headers: headers() },
    );
    const firstReader = initial.body!.getReader();
    let frameId: string;
    try {
      const text = await readUntil(firstReader, (buf) => buf.includes('"id":"sig-first"'));
      const match = /^id: (.+)$/m.exec(text);
      if (!match?.[1]) throw new Error(`no id line in first frame:\n${text}`);
      frameId = match[1];
    } finally {
      await firstReader.cancel();
    }

    const resumed = await app.request("/stream/signals?interval=250", {
      headers: { ...headers(), "Last-Event-ID": frameId },
    });
    const reader = resumed.body!.getReader();
    try {
      const text = await readUntil(reader, (buf) => buf.includes('"id":"sig-second"'));
      expect(text).not.toContain('"id":"sig-first"');
      expect(text).toContain('"id":"sig-second"');
    } finally {
      await reader.cancel();
    }
  });

  it("emits every signal when several share one receivedAt", async () => {
    const { db, app } = newApp();
    const same = new Date(Date.now() - 60_000).toISOString();
    insertSignal(db, "sig-a", same);
    insertSignal(db, "sig-b", same);
    insertSignal(db, "sig-c", same);

    const res = await app.request(
      `/stream/signals?since=${encodeURIComponent(same)}&interval=250`,
      { headers: headers() },
    );
    const reader = res.body!.getReader();
    try {
      const text = await readUntil(reader, (buf) =>
        ["sig-a", "sig-b", "sig-c"].every((id) => buf.includes(`"id":"${id}"`)),
      );
      expect(text).toContain('"id":"sig-a"');
      expect(text).toContain('"id":"sig-c"');
    } finally {
      await reader.cancel();
    }
  });

  it("omits message content when omitBody=1", async () => {
    const { db, app } = newApp();
    insertSignal(db, "sig-private", new Date(Date.now() - 60_000).toISOString(), "SECRET-BODY");

    const res = await app.request("/stream/signals?since=1970-01-01T00:00:00.000Z&omitBody=1", {
      headers: headers(),
    });
    const reader = res.body!.getReader();
    try {
      const text = await readUntil(reader, (buf) => buf.includes("sig-private"));
      expect(text).not.toContain("SECRET-BODY");
    } finally {
      await reader.cancel();
    }
  });
});

describe("/stream/events", () => {
  it("pushes an audit event appended after the stream is open", async () => {
    const { db, app } = newApp();
    const res = await app.request("/stream/events?interval=250", { headers: headers() });
    const reader = res.body!.getReader();

    try {
      await readUntil(reader, (buf) => buf.includes("event: ready"));
      db.insert(schema.events)
        .values({
          id: "ev-live",
          actor: "system",
          kind: "signal.processed",
          payload: JSON.stringify({ signalId: "sig-1" }),
        })
        .run();

      const text = await readUntil(reader, (buf) => buf.includes("ev-live"), 5_000);
      expect(text).toContain("event: audit");
    } finally {
      await reader.cancel();
    }
  });

  it("sends only the kind, id, and time with kindsOnly=1, never the payload", async () => {
    const { db, app } = newApp();
    const res = await app.request("/stream/events?interval=250&kindsOnly=1", {
      headers: headers(),
    });
    const reader = res.body!.getReader();
    try {
      await readUntil(reader, (buf) => buf.includes("event: ready"));
      db.insert(schema.events)
        .values({
          id: "ev-kind",
          actor: "system",
          kind: "signal.processed",
          payload: JSON.stringify({ signalId: "sig-1", intent: "secret plan" }),
        })
        .run();
      const text = await readUntil(reader, (buf) => buf.includes("ev-kind"), 5_000);
      const frame =
        text.split("\n").find((l) => l.startsWith("data:") && l.includes("ev-kind")) ?? "";
      const data = JSON.parse(frame.slice(5)) as Record<string, unknown>;
      expect(Object.keys(data).sort()).toEqual(["at", "id", "kind"]);
      expect(data["kind"]).toBe("signal.processed");
      expect(text).not.toContain("secret plan");
    } finally {
      await reader.cancel();
    }
  });
});
