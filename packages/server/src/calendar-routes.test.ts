import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { CalendarSnapshot } from "@mind/core";
import * as schema from "@mind/core";
import { AdapterRegistry } from "@mind/pipeline";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import * as auth from "./auth.js";

process.env["MIND_TEST_TOKEN"] = "test-token";

const MIGRATIONS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "core",
  "migrations",
);

beforeEach(() => {
  process.env["MIND_CONFIG_DIR"] = mkdtempSync(join(tmpdir(), "mind-cal-config-"));
  process.env["MIND_DATA_DIR"] = mkdtempSync(join(tmpdir(), "mind-cal-data-"));
});

function setup(snapshot: CalendarSnapshot | null = null) {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  const registry = new AdapterRegistry();
  if (snapshot !== null) {
    registry.register({
      id: "calendar",
      capabilities: {
        canSend: false,
        canStream: false,
        canReadCalendar: true,
        canWriteCalendar: false,
      },
      start: async () => {},
      stop: async () => {},
      calendarSnapshot: () => snapshot,
    });
  }
  return { db, app: buildApp(db, registry) };
}
const headers = () => ({ Authorization: `Bearer ${auth.getToken()}` });
type Setup = ReturnType<typeof setup>;

function addSignal(
  db: Setup["db"],
  id: string,
  over: Partial<typeof schema.signals.$inferInsert> = {},
) {
  db.insert(schema.signals)
    .values({
      id,
      adapter: "calendar",
      externalId: `calendar:default:primary:${id}`,
      threadId: "default:primary",
      sender: "organizer@example.com",
      recipients: "[]",
      kind: "event",
      subject: "Team sync",
      body: [
        "Event: Team sync",
        "Account: default",
        "Calendar: primary",
        "Starts: 2026-12-02T15:00:00.000Z",
        "Ends: 2026-12-02T16:00:00.000Z",
        "Location: Room 4",
      ].join("\n"),
      receivedAt: "2026-12-01T07:00:00.000Z",
      dedupeKey: `k-${id}`,
      ...over,
    })
    .run();
}

interface AgendaEvent {
  id: string;
  startsAt: string;
  endsAt: string;
  title: string;
  location: string | null;
  organizer: string | null;
  attendees: string[];
  sources: string[];
  needsPrep: boolean;
  prep: { signals: { id: string; sender: string; receivedAt: string }[] };
}

async function getCalendar(app: Setup["app"], query = "") {
  const res = await app.request(`/calendar${query}`, { headers: headers() });
  expect(res.status).toBe(200);
  return (await res.json()) as {
    snapshot: { at: string } | null;
    events: AgendaEvent[];
  };
}

describe("GET /calendar", () => {
  it("returns an empty agenda and null snapshot when no calendar adapter is configured", async () => {
    const { app } = setup();
    const body = await getCalendar(app);
    expect(body.snapshot).toBeNull();
    expect(body.events).toEqual([]);
  });

  it("reports the snapshot time when the adapter has polled", async () => {
    const { app } = setup({
      at: "2026-12-01T07:30:00.000Z",
      from: "2026-12-01T00:00:00.000Z",
      to: "2026-12-02T00:00:00.000Z",
      sources: ["default:primary"],
      eventKeys: [],
    });
    const body = await getCalendar(app);
    expect(body.snapshot?.at).toBe("2026-12-01T07:30:00.000Z");
  });

  it("returns deduped events with sources, location, and organizer inside the window", async () => {
    const { db, app } = setup();
    addSignal(db, "e1");
    // Same meeting on a second calendar: same start and title.
    addSignal(db, "e2", {
      externalId: "calendar:default:team:evt1:2026-12-02T15:00:00.000Z",
      threadId: "default:team",
    });
    // Outside the window.
    addSignal(db, "e3", {
      body: "Event: Far\nStarts: 2027-01-10T15:00:00.000Z\nEnds: 2027-01-10T16:00:00.000Z",
    });
    const body = await getCalendar(
      app,
      "?from=2026-12-01T00:00:00.000Z&to=2026-12-10T00:00:00.000Z",
    );
    expect(body.events).toHaveLength(1);
    const ev = body.events[0];
    expect(ev?.title).toBe("Team sync");
    expect(ev?.location).toBe("Room 4");
    expect(ev?.organizer).toBe("organizer@example.com");
    expect(ev?.sources.sort()).toEqual(["default:primary", "default:team"]);
    expect(["e1", "e2"]).toContain(ev?.id);
  });

  it("attaches prep signals matched by exact sender only", async () => {
    const { db, app } = setup();
    addSignal(db, "e1", { recipients: JSON.stringify(["vendor@example.com"]) });
    const mail = (
      id: string,
      sender: string,
      disposition = "new",
      receivedAt = "2026-11-28T00:00:00.000Z",
    ) =>
      db
        .insert(schema.signals)
        .values({
          id,
          adapter: "gmail",
          externalId: id,
          sender,
          recipients: "[]",
          kind: "email",
          subject: `sub-${id}`,
          body: "hello",
          receivedAt,
          dedupeKey: `k-${id}`,
          disposition,
        })
        .run();
    mail("hit", "vendor@example.com");
    mail("organizer-hit", "organizer@example.com");
    mail("near-miss", "Vendor@example.com");
    mail("old", "vendor@example.com", "new", "2026-09-01T00:00:00.000Z");
    mail("handled", "vendor@example.com", "absorbed");

    const body = await getCalendar(
      app,
      "?from=2026-12-01T00:00:00.000Z&to=2026-12-10T00:00:00.000Z",
    );
    const prep = body.events[0]?.prep.signals.map((s) => s.id).sort();
    expect(prep).toEqual(["hit", "organizer-hit"]);
  });

  it("excludes events the snapshot shows as moved or cancelled", async () => {
    const snapshot: CalendarSnapshot = {
      at: "2026-12-01T07:30:00.000Z",
      from: "2026-11-30T00:00:00.000Z",
      to: "2026-12-03T00:00:00.000Z",
      sources: ["default:primary"],
      eventKeys: [],
    };
    const { db, app } = setup(snapshot);
    addSignal(db, "e1");
    const body = await getCalendar(
      app,
      "?from=2026-12-01T00:00:00.000Z&to=2026-12-10T00:00:00.000Z",
    );
    expect(body.events).toHaveLength(0);
  });

  it("rejects malformed from/to parameters", async () => {
    const { app } = setup();
    for (const q of [
      "?from=nope",
      "?to=2026-13-99",
      "?from=2026-12-10T00:00:00.000Z&to=2026-12-01T00:00:00.000Z",
    ]) {
      const res = await app.request(`/calendar${q}`, { headers: headers() });
      expect(res.status).toBe(400);
    }
  });
});
