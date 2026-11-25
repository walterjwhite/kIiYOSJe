import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "@mind/core";
import { AdapterRegistry } from "@mind/pipeline";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import * as auth from "./auth.js";

process.env["MIND_TEST_TOKEN"] = "test-token";
process.env["MIND_CONFIG_DIR"] = mkdtempSync(join(tmpdir(), "mind-sens-config-"));
process.env["MIND_DATA_DIR"] = mkdtempSync(join(tmpdir(), "mind-sens-data-"));

const MIGRATIONS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "core",
  "migrations",
);

function appWithDb() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  return buildApp(db, new AdapterRegistry());
}

const headers = () => ({
  Authorization: `Bearer ${auth.getToken()}`,
  "Content-Type": "application/json",
});

describe("/admin/sensitive", () => {
  it("requires the token", async () => {
    expect((await appWithDb().request("/admin/sensitive")).status).toBe(401);
  });

  it("returns the default topics, then the saved list", async () => {
    const app = appWithDb();
    const first = (await (
      await app.request("/admin/sensitive", { headers: headers() })
    ).json()) as {
      topics: { name: string }[];
    };
    expect(first.topics.map((t) => t.name)).toEqual(["legal", "financial", "health"]);

    const put = await app.request("/admin/sensitive", {
      method: "PUT",
      headers: headers(),
      body: JSON.stringify({
        topics: [{ name: "immigration", keywords: ["visa", "green card"], enabled: true }],
      }),
    });
    expect(put.status).toBe(200);
    const again = (await (
      await app.request("/admin/sensitive", { headers: headers() })
    ).json()) as {
      topics: { name: string }[];
    };
    expect(again.topics.map((t) => t.name)).toEqual(["immigration"]);
  });

  it("rejects a topic with no keywords", async () => {
    const res = await appWithDb().request("/admin/sensitive", {
      method: "PUT",
      headers: headers(),
      body: JSON.stringify({ topics: [{ name: "x", keywords: [], enabled: true }] }),
    });
    expect(res.status).toBe(400);
  });
});

describe("/admin/resilience", () => {
  it("requires the token", async () => {
    expect((await appWithDb().request("/admin/resilience")).status).toBe(401);
  });

  it("returns the defaults, saves a change, and rejects an out-of-range value", async () => {
    const app = appWithDb();
    const first = (await (
      await app.request("/admin/resilience", { headers: headers() })
    ).json()) as { retries: number; maxConcurrent: number; maxPerMinute: number };
    expect(first.retries).toBe(2);
    expect(first.maxConcurrent).toBe(1);
    expect(first.maxPerMinute).toBe(20);

    const put = (body: unknown) =>
      app.request("/admin/resilience", {
        method: "PUT",
        headers: headers(),
        body: JSON.stringify(body),
      });
    expect((await put({ retries: 4, maxConcurrent: 3, maxPerMinute: 5 })).status).toBe(200);
    const again = (await (
      await app.request("/admin/resilience", { headers: headers() })
    ).json()) as {
      retries: number;
      maxConcurrent: number;
      maxPerMinute: number;
      timeoutSeconds: number;
    };
    expect(again.retries).toBe(4);
    expect(again.maxConcurrent).toBe(3);
    expect(again.maxPerMinute).toBe(5);
    expect(again.timeoutSeconds).toBe(120);

    expect((await put({ maxConcurrent: 50 })).status).toBe(400);
    expect((await put({ maxPerMinute: -1 })).status).toBe(400);
  });
});

describe("/admin/focus, /admin/triage, /admin/digest", () => {
  const put = (app: ReturnType<typeof appWithDb>, path: string, body: unknown) =>
    app.request(path, { method: "PUT", headers: headers(), body: JSON.stringify(body) });
  const get = async (app: ReturnType<typeof appWithDb>, path: string) =>
    (await (await app.request(path, { headers: headers() })).json()) as Record<string, unknown>;

  it("focus: default limit 3, can be changed, rejects 0", async () => {
    const app = appWithDb();
    expect((await get(app, "/admin/focus"))["limit"]).toBe(3);
    expect((await put(app, "/admin/focus", { limit: 5 })).status).toBe(200);
    expect((await get(app, "/admin/focus"))["limit"]).toBe(5);
    expect((await put(app, "/admin/focus", { limit: 0 })).status).toBe(400);
  });

  it("triage: filing on at 0.85 by default, rejects a confidence below 0.5", async () => {
    const app = appWithDb();
    expect(await get(app, "/admin/triage")).toMatchObject({
      filingEnabled: true,
      filingConfidence: 0.85,
    });
    expect((await put(app, "/admin/triage", { filingConfidence: 0.3 })).status).toBe(400);
  });

  it("digest: saves interests and mute words", async () => {
    const app = appWithDb();
    expect(
      (await put(app, "/admin/digest", { interests: ["kubernetes"], mute: ["webinar"] })).status,
    ).toBe(200);
    expect(await get(app, "/admin/digest")).toEqual({
      interests: ["kubernetes"],
      mute: ["webinar"],
    });
  });

  it("meetings: working hours 09:00 to 17:00, prepared early meetings the day before", async () => {
    const app = appWithDb();
    expect(await get(app, "/admin/meetings")).toEqual({
      enabled: true,
      startTime: "09:00",
      endTime: "17:00",
      earlyMinutes: 60,
      imminentMinutes: 120,
    });
    expect(
      (await put(app, "/admin/meetings", { startTime: "08:30", endTime: "16:00" })).status,
    ).toBe(200);
    expect(await get(app, "/admin/meetings")).toMatchObject({
      startTime: "08:30",
      endTime: "16:00",
    });
    expect((await put(app, "/admin/meetings", { startTime: "8am" })).status).toBe(400);
    expect((await put(app, "/admin/meetings", { imminentMinutes: 1 })).status).toBe(400);
  });

  it("all four require the token", async () => {
    const app = appWithDb();
    for (const path of ["/admin/focus", "/admin/triage", "/admin/digest", "/admin/meetings"]) {
      expect((await app.request(path)).status).toBe(401);
    }
  });
});

describe("/admin/decision", () => {
  it("returns the 0.05 default margin, saves a change, and rejects one above 0.2", async () => {
    const app = appWithDb();
    const get = async () =>
      (await (await app.request("/admin/decision", { headers: headers() })).json()) as {
        confidenceMargin: number;
      };
    expect((await get()).confidenceMargin).toBe(0.05);

    const put = (body: unknown) =>
      app.request("/admin/decision", {
        method: "PUT",
        headers: headers(),
        body: JSON.stringify(body),
      });
    expect((await put({ confidenceMargin: 0.1 })).status).toBe(200);
    expect((await get()).confidenceMargin).toBe(0.1);
    expect((await put({ confidenceMargin: 0.5 })).status).toBe(400);

    // The model injection check is on unless the operator turns it off.
    const check = async () =>
      (
        (await (await app.request("/admin/decision", { headers: headers() })).json()) as {
          injectionModelCheck: boolean;
        }
      ).injectionModelCheck;
    expect(await check()).toBe(true);
    expect((await put({ confidenceMargin: 0.1, injectionModelCheck: false })).status).toBe(200);
    expect(await check()).toBe(false);
    expect((await app.request("/admin/decision")).status).toBe(401);
  });
});
