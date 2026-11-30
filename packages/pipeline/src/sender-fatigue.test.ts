import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "@mind/core";
import { events, signals } from "@mind/core";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { beforeEach, describe, expect, it } from "vitest";
import { senderFatigue } from "./sender-fatigue.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = join(__dirname, "..", "..", "core", "migrations");

const NOW = new Date("2026-03-31T12:00:00.000Z");
const day = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

let db: ReturnType<typeof openDb>;
function openDb() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const d = drizzle(sqlite, { schema });
  migrate(d, { migrationsFolder: MIGRATIONS_DIR });
  return d;
}
beforeEach(() => {
  db = openDb();
});

let seq = 0;
function addSignal(sender: string, subject = "News", body = "body") {
  const id = `s${++seq}`;
  db.insert(signals)
    .values({
      id,
      adapter: "mail",
      externalId: `ext-${id}`,
      sender,
      recipients: "[]",
      kind: "email",
      subject,
      body,
      receivedAt: day(1),
      disposition: "escalated",
      dedupeKey: id,
    })
    .run();
  return id;
}

function unfile(signalId: string, at: string) {
  db.insert(events)
    .values({
      id: `e-${signalId}-${at}`,
      at,
      actor: "user",
      kind: "signal.unfiled",
      payload: JSON.stringify({ signalId, thoughtId: `t-${signalId}` }),
    })
    .run();
}

const prefs = (mute: string[] = [], interests: string[] = []) => ({ mute, interests });

describe("senderFatigue", () => {
  it("suggests a sender the operator pulled three times in the window", () => {
    for (let i = 0; i < 3; i++) {
      const id = addSignal("Deals <deals@shop.example>");
      unfile(id, day(i + 1));
    }
    const out = senderFatigue(db, prefs(), NOW);
    expect(out).toHaveLength(1);
    expect(out[0]?.sender).toBe("deals@shop.example");
    expect(out[0]?.count).toBe(3);
    expect(out[0]?.id).toBe("unsubscribe:deals@shop.example");
  });

  it("stays quiet below the threshold and outside the window", () => {
    for (let i = 0; i < 2; i++) unfile(addSignal("a@x.example"), day(i + 1));
    for (let i = 0; i < 3; i++) unfile(addSignal("b@x.example"), day(40 + i));
    expect(senderFatigue(db, prefs(), NOW)).toEqual([]);
  });

  it("respects muted digest interests: muted pulls do not count", () => {
    for (let i = 0; i < 2; i++) {
      const id = addSignal("news@x.example", "Weekly webinar roundup");
      unfile(id, day(i + 1));
    }
    const id = addSignal("news@x.example", "Product news");
    unfile(id, day(3));
    expect(senderFatigue(db, prefs(["webinar"]), NOW)).toEqual([]);
    // Without the mute, all three count.
    expect(senderFatigue(db, prefs(), NOW)).toHaveLength(1);
  });

  it("skips senders the operator already dismissed", () => {
    for (let i = 0; i < 3; i++) unfile(addSignal("deals@shop.example"), day(i + 1));
    db.insert(events)
      .values({
        id: "d1",
        at: day(0),
        actor: "user",
        kind: "digest.dismissed",
        payload: JSON.stringify({ itemId: "unsubscribe:deals@shop.example" }),
      })
      .run();
    expect(senderFatigue(db, prefs(), NOW)).toEqual([]);
  });

  it("finds an unsubscribe link in the most recent pulled message", () => {
    const id = addSignal(
      "news@x.example",
      "Sale",
      "Big sale!\nTo stop these emails visit https://shop.example/unsubscribe/abc123 now.",
    );
    unfile(id, day(1));
    for (let i = 0; i < 2; i++) unfile(addSignal("news@x.example"), day(i + 2));
    const out = senderFatigue(db, prefs(), NOW);
    expect(out[0]?.unsubscribeUrl).toBe("https://shop.example/unsubscribe/abc123");
  });

  it("returns no unsubscribe URL when the message has none", () => {
    for (let i = 0; i < 3; i++) unfile(addSignal("plain@x.example"), day(i + 1));
    expect(senderFatigue(db, prefs(), NOW)[0]?.unsubscribeUrl).toBeNull();
  });
});
