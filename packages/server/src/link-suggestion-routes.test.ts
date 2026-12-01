import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "@mind/core";
import { signals, thoughts } from "@mind/core";
import { AdapterRegistry, linkWorkSignal } from "@mind/pipeline";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import * as auth from "./auth.js";

process.env["MIND_TEST_TOKEN"] = "test-token";
process.env["MIND_CONFIG_DIR"] = mkdtempSync(join(tmpdir(), "mind-linkcfg-"));
process.env["MIND_DATA_DIR"] = mkdtempSync(join(tmpdir(), "mind-linkdata-"));

const MIGRATIONS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "core",
  "migrations",
);

const AUTOLINK = { enabled: true, threshold: 0.8 };

function setup() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  const app = buildApp(db, new AdapterRegistry());
  const call = (path: string, init?: RequestInit) =>
    app.request(path, {
      ...init,
      headers: { Authorization: `Bearer ${auth.getToken()}`, ...init?.headers },
    });
  return { db, call };
}

/** A stored CI-failure signal plus the Goal a repo-only match suggests. */
function seed(db: ReturnType<typeof setup>["db"]) {
  db.insert(thoughts)
    .values({ id: "g1", title: "Fix acme/widgets deploys", body: "", state: "goal" })
    .run();
  db.insert(signals)
    .values({
      id: "s1",
      adapter: "gmail",
      externalId: "s1",
      sender: "ci@example.com",
      recipients: "[]",
      kind: "email",
      subject: "[acme/widgets] Build failed",
      body: "build failed for acme/widgets on branch fix/deploy-1 — no PR link",
      receivedAt: new Date().toISOString(),
      disposition: "escalated",
      dedupeKey: "s1",
    })
    .run();
  linkWorkSignal(
    db,
    {
      id: "s1",
      adapter: "gmail",
      threadId: null,
      dedupeKey: "s1",
      subject: "[acme/widgets] Build failed",
      body: "build failed for acme/widgets on branch fix/deploy-1 — no PR link",
      thoughtId: null,
    },
    AUTOLINK,
  );
  return "s1";
}

describe("GET /signals/:id", () => {
  it("returns the signal with workContext and pending linkSuggestion", async () => {
    const { db, call } = setup();
    const id = seed(db);

    const res = await call(`/signals/${id}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      workContext: { repo: string; branch: string | null } | null;
      linkSuggestion: Array<{ thoughtId: string; title: string | null; state: string | null }>;
    };
    expect(body.workContext?.repo).toBe("acme/widgets");
    expect(body.workContext?.branch).toBe("fix/deploy-1");
    expect(body.linkSuggestion).toHaveLength(1);
    expect(body.linkSuggestion[0]).toMatchObject({
      thoughtId: "g1",
      title: "Fix acme/widgets deploys",
      state: "goal",
    });
  });

  it("404s for an unknown signal", async () => {
    const { call } = setup();
    expect((await call("/signals/nope")).status).toBe(404);
  });
});

describe("POST /signals/:id/link-suggestion", () => {
  it("confirms a suggestion: links the signal and writes a user event", async () => {
    const { db, call } = setup();
    const id = seed(db);

    const res = await call(`/signals/${id}/link-suggestion`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ thoughtId: "g1" }),
    });
    expect(res.status).toBe(200);

    const row = db
      .select()
      .from(signals)
      .all()
      .find((s) => s.id === id)!;
    expect(row.thoughtId).toBe("g1");
    const detail = (await (await call(`/signals/${id}`)).json()) as {
      linkSuggestion: unknown[];
    };
    expect(detail.linkSuggestion).toHaveLength(0);
  });

  it("409s when the suggested Goal has closed since", async () => {
    const { db, call } = setup();
    const id = seed(db);
    db.update(thoughts).set({ state: "closed" }).where(eq(thoughts.id, "g1")).run();

    const res = await call(`/signals/${id}/link-suggestion`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ thoughtId: "g1" }),
    });
    expect(res.status).toBe(409);
    const row = db
      .select()
      .from(signals)
      .all()
      .find((s) => s.id === id)!;
    expect(row.thoughtId).toBeNull();
  });

  it("404s when no pending suggestion names that Goal", async () => {
    const { db, call } = setup();
    const id = seed(db);
    db.insert(thoughts).values({ id: "g2", title: "Other", body: "", state: "goal" }).run();

    const res = await call(`/signals/${id}/link-suggestion`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ thoughtId: "g2" }),
    });
    expect(res.status).toBe(404);
  });
});

describe("POST /signals/:id/link-preview", () => {
  it("reports the suggestion without writing anything", async () => {
    const { db, call } = setup();
    const id = seed(db);

    const res = await call(`/signals/${id}/link-preview`, { method: "POST" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      kind: string;
      workContext: { repo: string } | null;
      suggestions: Array<{ thoughtId: string; title: string | null; reason: string }>;
    };
    expect(body.kind).toBe("suggested");
    expect(body.workContext?.repo).toBe("acme/widgets");
    expect(body.suggestions).toHaveLength(1);
    expect(body.suggestions[0]).toMatchObject({
      thoughtId: "g1",
      title: "Fix acme/widgets deploys",
      reason: "repo",
    });

    // Dry run wrote nothing: the signal is still unlinked and the only
    // pending suggestion is the one seed() already recorded — the preview
    // added none.
    const row = db
      .select()
      .from(signals)
      .all()
      .find((s) => s.id === id)!;
    expect(row.thoughtId).toBeNull();
    const detail = (await (await call(`/signals/${id}`)).json()) as {
      linkSuggestion: Array<{ thoughtId: string }>;
    };
    expect(detail.linkSuggestion).toHaveLength(1);
    expect(detail.linkSuggestion[0]?.thoughtId).toBe("g1");
  });

  it("reports the auto-link for an exact key match without writing", async () => {
    const { db, call } = setup();
    db.insert(thoughts)
      .values({ id: "g1", title: "Ship acme/widgets", body: "", state: "goal" })
      .run();
    db.insert(signals)
      .values({
        id: "owner",
        adapter: "github",
        externalId: "owner",
        threadId: "acme/widgets#7",
        sender: "github",
        recipients: "[]",
        kind: "pr",
        body: "",
        receivedAt: new Date().toISOString(),
        disposition: "filed",
        dedupeKey: "owner",
        thoughtId: "g1",
      })
      .run();
    db.insert(signals)
      .values({
        id: "ci",
        adapter: "gmail",
        externalId: "ci",
        sender: "ci@example.com",
        recipients: "[]",
        kind: "email",
        subject: "[acme/widgets] Build failed",
        body: "CI failed for acme/widgets pull request #7 on branch fix/x",
        receivedAt: new Date().toISOString(),
        disposition: "escalated",
        dedupeKey: "ci",
      })
      .run();

    const res = await call("/signals/ci/link-preview", { method: "POST" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      kind: string;
      thoughtId?: string;
      key?: string;
    };
    expect(body).toMatchObject({ kind: "linked", thoughtId: "g1", key: "pr:acme/widgets#7" });

    const row = db
      .select()
      .from(signals)
      .all()
      .find((s) => s.id === "ci")!;
    expect(row.thoughtId).toBeNull();
  });

  it("404s for an unknown signal", async () => {
    const { call } = setup();
    expect((await call("/signals/nope/link-preview", { method: "POST" })).status).toBe(404);
  });
});

describe("DELETE /signals/:id/link-suggestion", () => {
  it("dismisses all pending suggestions", async () => {
    const { db, call } = setup();
    const id = seed(db);

    const res = await call(`/signals/${id}/link-suggestion`, { method: "DELETE" });
    expect(res.status).toBe(200);

    const detail = (await (await call(`/signals/${id}`)).json()) as {
      linkSuggestion: unknown[];
    };
    expect(detail.linkSuggestion).toHaveLength(0);
  });

  it("404s for an unknown signal", async () => {
    const { call } = setup();
    expect((await call("/signals/nope/link-suggestion", { method: "DELETE" })).status).toBe(404);
  });
});
