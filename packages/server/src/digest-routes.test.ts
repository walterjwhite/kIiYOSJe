import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "@mind/core";
import { AdapterRegistry } from "@mind/pipeline";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { Hono } from "hono";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "./app.js";
import * as auth from "./auth.js";
import { digestRouter } from "./routes/digest.js";

process.env["MIND_TEST_TOKEN"] = "test-token";

let configured = true;
vi.mock("@mind/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mind/core")>();
  return { ...actual, aiConfigured: () => configured };
});

const MIGRATIONS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "core",
  "migrations",
);

beforeEach(() => {
  configured = true;
  process.env["MIND_CONFIG_DIR"] = mkdtempSync(join(tmpdir(), "mind-digest-config-"));
  process.env["MIND_DATA_DIR"] = mkdtempSync(join(tmpdir(), "mind-digest-data-"));
});

function setup(
  summarize: ReturnType<typeof vi.fn<() => Promise<string | null>>> = vi.fn(
    async () => "A summary.",
  ),
) {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  const app = new Hono();
  app.route("/digest", digestRouter(db, { summarize }));
  return { db, app, summarize };
}
type S = ReturnType<typeof setup>;

function filed(db: S["db"], id: string, over: Partial<typeof schema.signals.$inferInsert> = {}) {
  db.insert(schema.signals)
    .values({
      id,
      adapter: "t",
      externalId: id,
      sender: "news@example.test",
      recipients: "[]",
      kind: "email",
      subject: `Subject ${id}`,
      body: "A newsletter body.",
      receivedAt: "2026-03-10T09:00:00.000Z",
      disposition: "filed",
      category: "newsletter",
      dedupeKey: id,
      ...over,
    })
    .run();
}
const call = (app: S["app"], path: string, body?: unknown) =>
  app.request(`/digest${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
type Digest = {
  forYou: { id: string }[];
  news: { id: string }[];
  adverts: { id: string }[];
  total: number;
  /** Unread filed signals in the requested window, before the list cap. */
  filedTotal?: number;
  suggestions: { id: string; sender: string; count: number; unsubscribeUrl: string | null }[];
  newSignals: {
    id: string;
    goalId: string;
    goalTitle: string;
    sender: string;
    subject: string | null;
  }[];
  timeSensitive: { id: string }[];
};
const read = async (app: S["app"], query = "") =>
  (await (await app.request(`/digest${query}`)).json()) as Digest;

describe("/digest", () => {
  it("requires the token when mounted in the app", async () => {
    const sqlite = new Database(":memory:");
    const db = drizzle(sqlite, { schema });
    migrate(db, { migrationsFolder: MIGRATIONS_DIR });
    const app = buildApp(db, new AdapterRegistry());
    expect((await app.request("/digest")).status).toBe(401);
    const ok = await app.request("/digest", {
      headers: { Authorization: `Bearer ${auth.getToken()}` },
    });
    expect(ok.status).toBe(200);
  });

  it("lists unread filed signals, grouped, and nothing else", async () => {
    const { db, app } = setup();
    filed(db, "nl");
    filed(db, "ad", { category: "advert" });
    filed(db, "seen", { reviewedAt: "2026-03-10T10:00:00.000Z" });
    filed(db, "queued", { disposition: "escalated" });
    const d = await read(app);
    expect(d.news.map((i) => i.id)).toEqual(["nl"]);
    expect(d.adverts.map((i) => i.id)).toEqual(["ad"]);
    expect(d.total).toBe(2);
  });

  it("puts items that match the operator's interests under For you", async () => {
    const { db, app } = setup();
    schema.writeDigestPreferences({ interests: ["kubernetes"], mute: [] });
    filed(db, "k", { body: "Kubernetes 1.40 is out." });
    filed(db, "o");
    const d = await read(app);
    expect(d.forYou.map((i) => i.id)).toEqual(["k"]);
    expect(d.news.map((i) => i.id)).toEqual(["o"]);
  });

  it("does not send the message body to the client", async () => {
    const { db, app } = setup();
    filed(db, "nl", { body: "PRIVATE BODY TEXT" });
    const raw = await (await app.request("/digest")).text();
    expect(raw).not.toContain("PRIVATE BODY TEXT");
  });
});

describe("/digest suggestions", () => {
  function unfile(db: S["db"], signalId: string) {
    filed(db, signalId, { disposition: "escalated", sender: "deals@shop.example" });
    db.insert(schema.events)
      .values({
        id: `u-${signalId}`,
        actor: "user",
        kind: "signal.unfiled",
        payload: JSON.stringify({ signalId, thoughtId: `t-${signalId}` }),
      })
      .run();
  }

  it("suggests a sender the operator keeps pulling out, until dismissed", async () => {
    const { db, app } = setup();
    for (const id of ["a", "b", "c"]) unfile(db, id);
    filed(db, "other");

    const d = await read(app);
    expect(d.suggestions).toEqual([
      expect.objectContaining({
        id: "unsubscribe:deals@shop.example",
        sender: "deals@shop.example",
        count: 3,
      }),
    ]);

    const res = await call(app, "/dismiss", { ids: ["unsubscribe:deals@shop.example"] });
    expect(res.status).toBe(200);
    expect((await read(app)).suggestions).toEqual([]);
  });
});

describe("/digest newSignals", () => {
  const old = () => new Date(Date.now() - 5 * 86_400_000).toISOString();
  const now = () => new Date().toISOString();
  function goal(db: S["db"], id: string, over: Partial<typeof schema.thoughts.$inferInsert> = {}) {
    db.insert(schema.thoughts)
      .values({ id, title: `Goal ${id}`, body: "", state: "goal", updatedAt: old(), ...over })
      .run();
  }
  function linked(
    db: S["db"],
    id: string,
    goalId: string,
    over: Partial<typeof schema.signals.$inferInsert> = {},
  ) {
    db.insert(schema.signals)
      .values({
        id,
        adapter: "t",
        externalId: id,
        sender: "pat@example.test",
        recipients: "[]",
        kind: "email",
        subject: `Subject ${id}`,
        body: "PRIVATE GOAL BODY",
        receivedAt: now(),
        disposition: "escalated",
        thoughtId: goalId,
        dedupeKey: id,
        ...over,
      })
      .run();
  }

  it("lists signals that arrived for a Later goal, with the goal's name", async () => {
    const { db, app } = setup();
    goal(db, "g1");
    linked(db, "s1", "g1", { subject: "The invoice" });
    const d = await read(app);
    expect(d.newSignals).toEqual([
      expect.objectContaining({
        id: "s1",
        goalId: "g1",
        goalTitle: "Goal g1",
        sender: "pat@example.test",
        subject: "The invoice",
      }),
    ]);
    // The body stays on the signal; the digest never carries it.
    expect(JSON.stringify(d)).not.toContain("PRIVATE GOAL BODY");
  });

  it("leaves out signals for goals in focus, and signals from before the last touch", async () => {
    const { db, app } = setup();
    goal(db, "focused", { focusedAt: now() });
    linked(db, "s1", "focused");
    goal(db, "touched", { updatedAt: now() });
    linked(db, "s2", "touched", { receivedAt: old() });
    expect((await read(app)).newSignals).toEqual([]);
  });
});

describe("/digest range", () => {
  const HOUR = 3_600_000;
  const DAY = 86_400_000;
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

  function meetingSignal(db: S["db"], id: string) {
    // 90 minutes out: inside the default 120-minute imminent window with half an
    // hour to spare, so the fixture is not sitting on the boundary and the test
    // does not flake when a millisecond of setup time crosses it.
    const start = new Date(Date.now() + HOUR + HOUR / 2);
    db.insert(schema.signals)
      .values({
        id,
        adapter: "calendar",
        externalId: id,
        sender: "cal",
        recipients: "[]",
        kind: "event",
        subject: `Meeting ${id}`,
        body: `Event: Meeting ${id}\nStarts: ${start.toISOString()}\nEnds: ${new Date(start.getTime() + HOUR).toISOString()}`,
        receivedAt: ago(DAY),
        disposition: "absorbed",
        dedupeKey: id,
      })
      .run();
  }

  it("with no range behaves exactly as before: every unread filed signal, however old", async () => {
    const { db, app } = setup();
    filed(db, "old", { receivedAt: ago(40 * DAY) });
    filed(db, "new", { receivedAt: ago(HOUR) });
    const d = await read(app);
    expect(d.news.map((i) => i.id).sort()).toEqual(["new", "old"]);
    expect(d.filedTotal).toBe(2);
  });

  it("range=7d keeps only filed signals received in the window, across every group", async () => {
    const { db, app } = setup();
    filed(db, "recent", { receivedAt: ago(2 * DAY) });
    filed(db, "ancient", { receivedAt: ago(20 * DAY) });
    filed(db, "ad", { category: "advert", receivedAt: ago(DAY) });
    const d = await read(app, "?range=7d");
    expect(d.news.map((i) => i.id)).toEqual(["recent"]);
    expect(d.adverts.map((i) => i.id)).toEqual(["ad"]);
    expect(d.filedTotal).toBe(2);
  });

  it("applies the same window to newSignals", async () => {
    const { db, app } = setup();
    db.insert(schema.thoughts)
      .values({ id: "g1", title: "Goal g1", body: "", state: "goal", updatedAt: ago(10 * DAY) })
      .run();
    for (const [id, at] of [
      ["s-recent", ago(DAY)],
      ["s-old", ago(20 * DAY)],
    ] as const) {
      db.insert(schema.signals)
        .values({
          id,
          adapter: "t",
          externalId: id,
          sender: "pat@example.test",
          recipients: "[]",
          kind: "email",
          subject: `Subject ${id}`,
          body: "b",
          receivedAt: at,
          disposition: "escalated",
          thoughtId: "g1",
          dedupeKey: id,
        })
        .run();
    }
    const d = await read(app, "?range=7d");
    expect(d.newSignals.map((s) => s.id)).toEqual(["s-recent"]);
  });

  it("since/until override range and can page past the newest-300 cap", async () => {
    const { db, app } = setup();
    // 305 unread filed signals, oldest first: the unwindowed list shows only
    // the newest 300. An explicit window reaches the five oldest.
    for (let i = 0; i < 305; i++) {
      filed(db, `f${String(i).padStart(3, "0")}`, {
        receivedAt: new Date(Date.now() - (305 - i) * DAY).toISOString(),
      });
    }
    const all = await read(app);
    expect(all.total).toBe(300);
    expect(all.filedTotal).toBe(305);

    // f004 arrived 301 days ago, f005 exactly 300 — until is inclusive, so cut
    // an hour inside f005's slot to keep the boundary strictly between them.
    const boundary = new Date(Date.now() - 300 * DAY - HOUR).toISOString();
    const older = await read(
      app,
      `?since=${encodeURIComponent(ago(310 * DAY))}&until=${encodeURIComponent(boundary)}`,
    );
    expect(older.total).toBe(5);
    expect(older.news.map((i) => i.id).sort()).toEqual(["f000", "f001", "f002", "f003", "f004"]);
  });

  it("leaves time-sensitive items alone: the window does not hide them", async () => {
    const { db, app } = setup();
    meetingSignal(db, "m1");
    filed(db, "old", { receivedAt: ago(40 * DAY) });
    const d = await read(app, "?range=1h");
    expect(d.news).toEqual([]);
    expect(d.timeSensitive.map((i) => i.id)).toContain("meeting:m1");
  });
});

describe("/digest/read", () => {
  it("marks everything unread as read, and the digest is then empty", async () => {
    const { db, app } = setup();
    filed(db, "a");
    filed(db, "b");
    const res = await call(app, "/read");
    expect(((await res.json()) as { count: number }).count).toBe(2);
    expect((await read(app)).total).toBe(0);
    // Nothing is deleted.
    expect(db.select().from(schema.signals).all()).toHaveLength(2);
  });

  it("marks only the ids given", async () => {
    const { db, app } = setup();
    filed(db, "a");
    filed(db, "b");
    await call(app, "/read", { ids: ["a"] });
    expect((await read(app)).news.map((i) => i.id)).toEqual(["b"]);
  });

  it("records a count, not content", async () => {
    const { db, app } = setup();
    filed(db, "a", { subject: "Secret subject" });
    await call(app, "/read");
    const e = db
      .select()
      .from(schema.events)
      .all()
      .find((x) => x.kind === "digest.read");
    expect(JSON.parse(e?.payload ?? "{}")).toEqual({ count: 1 });
  });
});

describe("/digest/:id/unfile", () => {
  it("moves a filed signal into the Queue as a Thought and records it", async () => {
    const { db, app } = setup();
    filed(db, "a", { subject: "Please look at this" });
    const res = await call(app, "/a/unfile");
    expect(res.status).toBe(200);
    const row = db.select().from(schema.signals).where(eq(schema.signals.id, "a")).get();
    expect(row?.disposition).toBe("escalated");
    expect(row?.thoughtId).not.toBeNull();
    const thought = db.select().from(schema.thoughts).all()[0];
    expect(thought?.title).toBe("Please look at this");
    expect(thought?.state).toBe("active");
    expect((await read(app)).total).toBe(0);
    expect(
      db
        .select()
        .from(schema.events)
        .all()
        .some((e) => e.kind === "signal.unfiled"),
    ).toBe(true);
  });

  it("404s for a signal that is not filed", async () => {
    const { db, app } = setup();
    filed(db, "q", { disposition: "escalated" });
    expect((await call(app, "/q/unfile")).status).toBe(404);
    expect((await call(app, "/nope/unfile")).status).toBe(404);
  });
});

describe("/digest/summarize", () => {
  it("summarizes the items under For you and stores the summary, keeping the original", async () => {
    const { db, app, summarize } = setup();
    schema.writeDigestPreferences({ interests: ["kubernetes"], mute: [] });
    filed(db, "k", { body: "Kubernetes 1.40 is out." });
    filed(db, "o");
    const res = await call(app, "/summarize");
    expect(await res.json()).toEqual({ summarized: 1, requested: 1 });
    expect(summarize).toHaveBeenCalledTimes(1);
    const row = db.select().from(schema.signals).where(eq(schema.signals.id, "k")).get();
    expect(row?.transformedSummary).toBe("A summary.");
    expect(row?.body).toBe("Kubernetes 1.40 is out.");
    expect(
      db.select().from(schema.signals).where(eq(schema.signals.id, "o")).get()?.transformedSummary,
    ).toBeNull();
  });

  it("does not summarize an item that already has a summary", async () => {
    const { db, app, summarize } = setup();
    schema.writeDigestPreferences({ interests: ["kubernetes"], mute: [] });
    filed(db, "k", { body: "Kubernetes 1.40", transformedSummary: "Already." });
    await call(app, "/summarize");
    expect(summarize).not.toHaveBeenCalled();
  });

  it("caps one request at 10 items", async () => {
    const { db, app, summarize } = setup();
    schema.writeDigestPreferences({ interests: ["kubernetes"], mute: [] });
    for (let i = 0; i < 14; i++) filed(db, `k${i}`, { body: "Kubernetes news." });
    await call(app, "/summarize");
    expect(summarize).toHaveBeenCalledTimes(10);
  });

  it("summarizes the ids asked for, even an advert", async () => {
    const { db, app, summarize } = setup();
    filed(db, "ad", { category: "advert" });
    await call(app, "/summarize", { ids: ["ad"] });
    expect(summarize).toHaveBeenCalledTimes(1);
  });

  it("leaves an item without a summary when the model fails, and still answers", async () => {
    const { db, app } = setup(vi.fn(async () => null));
    filed(db, "a");
    const res = await call(app, "/summarize", { ids: ["a"] });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { summarized: number }).summarized).toBe(0);
  });

  it("says so when no model is configured, without calling one", async () => {
    configured = false;
    const { db, app, summarize } = setup();
    filed(db, "a");
    const res = await call(app, "/summarize", { ids: ["a"] });
    expect(((await res.json()) as { reason: string }).reason).toContain("No model");
    expect(summarize).not.toHaveBeenCalled();
  });
});
