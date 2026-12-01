import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getRawDb, openDb } from "@mind/core";
import { describe, expect, it } from "vitest";
import { findDemoSignals, removeDemoSignals } from "./signal-remove.js";

function setup() {
  const db = openDb(join(mkdtempSync(join(tmpdir(), "mind-demo-remove-")), "demo.db"));
  const sqlite = getRawDb();
  sqlite.exec(`INSERT INTO directions (id, name, scope_kind, scope_value, posture, standard, autonomy, confidence_min, enabled, version)
    VALUES ('d', 'd', 'topic', 'x', 'surface', 's', 'observe', 0.5, 1, 1)`);
  sqlite.exec(`INSERT INTO thoughts (id, title, body, state, created_at)
    VALUES ('g1', 'A goal', '', 'goal', '2026-11-30T10:00:00.000Z')`);
  return { db, sqlite };
}

function signal(
  sqlite: ReturnType<typeof setup>["sqlite"],
  id: string,
  over: { sender?: string; disposition?: string; thought?: string | null; dedupeKey?: string } = {},
) {
  sqlite
    .prepare(
      `INSERT INTO signals (id, adapter, external_id, sender, recipients, kind, subject, body,
        received_at, disposition, dedupe_key, thought_id)
       VALUES (?, 'gmail', ?, ?, '[]', 'email', 'a subject', 'the body',
        '2026-11-30T10:00:00.000Z', ?, ?, ?)`,
    )
    .run(
      id,
      `ext-${id}`,
      over.sender ?? "keep@example.test",
      over.disposition ?? "new",
      over.dedupeKey ?? `key-${id}`,
      over.thought ?? null,
    );
}

describe("removeDemoSignals", () => {
  it("deletes the signal, its actions, its events, and its Queue entries", () => {
    const { db, sqlite } = setup();
    signal(sqlite, "bad", { sender: "live-check@example.test", thought: "g1" });
    signal(sqlite, "good");
    sqlite.exec(`INSERT INTO actions (id, signal_id, kind, payload, status, adapter)
      VALUES ('a1', 'bad', 'reply', '{}', 'proposed', 'gmail'),
             ('a2', 'good', 'reply', '{}', 'proposed', 'gmail')`);
    sqlite.exec(`INSERT INTO events (id, actor, kind, payload) VALUES
      ('e1', 'system', 'signal.deferred', '{"signalId":"bad","reason":"x"}'),
      ('e2', 'system', 'signal.deferred', '{"signalId":"good"}')`);
    sqlite.exec(`INSERT INTO queue_order (item_id, position) VALUES ('signal:bad', 0)`);
    sqlite.exec(
      `INSERT INTO queue_plan (item_id, planned_date) VALUES ('signal:bad', '2026-12-01')`,
    );
    sqlite.exec(`INSERT INTO charters (id, thought_id, signal_id) VALUES ('c1', 'g1', 'bad')`);

    const removed = removeDemoSignals(db, { ref: "bad" });

    expect(removed).toEqual([
      {
        id: "bad",
        sender: "live-check@example.test",
        subject: "a subject",
        disposition: "new",
        actions: 1,
        events: 1,
        thoughtId: "g1",
      },
    ]);
    expect(sqlite.prepare("SELECT id FROM signals").all()).toEqual([{ id: "good" }]);
    expect(sqlite.prepare("SELECT id FROM actions").all()).toEqual([{ id: "a2" }]);
    expect(sqlite.prepare("SELECT id FROM events").all()).toEqual([{ id: "e2" }]);
    expect(sqlite.prepare("SELECT item_id FROM queue_order").all()).toEqual([]);
    expect(sqlite.prepare("SELECT item_id FROM queue_plan").all()).toEqual([]);
    // The goal keeps its charter; only the link to the deleted signal goes.
    expect(sqlite.prepare("SELECT id, signal_id FROM charters").all()).toEqual([
      { id: "c1", signal_id: null },
    ]);
    expect(sqlite.prepare("SELECT id FROM thoughts").all()).toEqual([{ id: "g1" }]);
  });

  it("also matches a dedupe key, and removes every signal from one sender", () => {
    const { db, sqlite } = setup();
    signal(sqlite, "one", { sender: "Live-Check@example.test" });
    signal(sqlite, "two", { sender: "live-check@example.test" });
    signal(sqlite, "three", { sender: "someone@example.test" });

    expect(findDemoSignals(db, { ref: "key-one" })).toEqual(["one"]);
    expect(removeDemoSignals(db, { ref: "key-one" })).toHaveLength(1);

    // Case-insensitive, and it does not stop at the first match.
    expect(findDemoSignals(db, { sender: " live-check@EXAMPLE.test " })).toEqual(["two"]);
    expect(removeDemoSignals(db, { sender: "live-check@example.test" })).toHaveLength(1);
    expect(sqlite.prepare("SELECT id FROM signals").all()).toEqual([{ id: "three" }]);
  });

  it("removes nothing when no signal matches", () => {
    const { db, sqlite } = setup();
    signal(sqlite, "good");
    expect(removeDemoSignals(db, { ref: "missing" })).toEqual([]);
    expect(removeDemoSignals(db, { sender: "nobody@example.test" })).toEqual([]);
    expect(findDemoSignals(db, { ref: "good" })).toEqual(["good"]);
  });
});
