/**
 * A tiny in-process VS Code host for the goal panel.
 *
 * There is no extension-host dependency in this repo and adding one is not
 * approved, so this file fakes only the surface the panels touch: one webview
 * panel whose HTML is captured, the message channel, the warning/input dialogs,
 * and the open-text-document call. `fetch` is routed into the real Hono app, so
 * the flow is panel → apiFetch → route → SQLite, with only the model mocked.
 */

import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "@mind/core";
import { actions, charters, directions, events, signals, thoughts } from "@mind/core";
import { AdapterRegistry } from "@mind/pipeline";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildApp } from "../../packages/server/src/app.js";
import { GoalDetailPanel } from "../src/goal-detail-panel.js";
import { steerAction } from "../src/queue-actions.js";

const modelMocks = vi.hoisted(() => ({
  askCharter: vi.fn(),
  draft: vi.fn(),
}));

const host = vi.hoisted(() => {
  const state = {
    html: "",
    onMessage: undefined as ((msg: unknown) => void) | undefined,
    nextWarning: undefined as string | undefined,
    nextInput: undefined as string | undefined,
    warnings: [] as Array<{ message: string; items: string[] }>,
    errors: [] as string[],
    opened: [] as string[],
    tokenPath: "",
  };

  class ThemeColor {
    constructor(readonly id: string) {}
  }

  return {
    state,
    vscode: {
      ThemeColor,
      StatusBarAlignment: { Left: 1, Right: 2 },
      ViewColumn: { One: 1, Two: 2 },
      window: {
        createStatusBarItem: () => ({
          text: "",
          tooltip: "",
          color: undefined,
          show() {},
          hide() {},
          dispose() {},
        }),
        createWebviewPanel: (_type: string, title: string) => {
          const webview: Record<string, unknown> = {
            onDidReceiveMessage: (cb: (msg: unknown) => void) => {
              state.onMessage = cb;
            },
          };
          Object.defineProperty(webview, "html", {
            get: () => state.html,
            set: (value: string) => {
              state.html = value;
            },
          });
          return {
            title,
            webview,
            onDidDispose: () => {},
            reveal() {},
            dispose() {},
          };
        },
        showWarningMessage: async (message: string, ...rest: unknown[]) => {
          state.warnings.push({
            message,
            items: rest.filter((r): r is string => typeof r === "string"),
          });
          const choice = state.nextWarning;
          state.nextWarning = undefined;
          return choice;
        },
        showInputBox: async () => {
          const value = state.nextInput;
          state.nextInput = undefined;
          return value;
        },
        showErrorMessage: (message: string) => {
          state.errors.push(message);
        },
        showTextDocument: async () => {},
        createOutputChannel: () => ({ appendLine() {}, show() {}, dispose() {} }),
      },
      workspace: {
        getConfiguration: () => ({
          get: (key: string, fallback?: unknown) => {
            if (key === "serverUrl") return "http://mind.test";
            if (key === "tokenPath") return state.tokenPath;
            return fallback;
          },
        }),
        openTextDocument: async (options: { content: string }) => {
          state.opened.push(options.content);
          return { fileName: "untitled" };
        },
      },
      commands: { executeCommand: async () => {} },
      env: { openExternal: async () => true },
      Uri: { parse: (value: string) => value },
    },
  };
});

vi.mock("vscode", () => host.vscode);

vi.mock("@mind/pipeline", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mind/pipeline")>();
  return { ...actual, askCharter: modelMocks.askCharter, draft: modelMocks.draft };
});

process.env["MIND_TEST_TOKEN"] = "test-token";
const CONFIG_DIR = mkdtempSync(join(tmpdir(), "mind-host-config-"));
process.env["MIND_CONFIG_DIR"] = CONFIG_DIR;
writeFileSync(join(CONFIG_DIR, "token"), "test-token");
host.state.tokenPath = join(CONFIG_DIR, "token");

const MIGRATIONS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "packages",
  "core",
  "migrations",
);

function setup() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  // The registry has no adapters, so a send is impossible in this test.
  return { db, app: buildApp(db, new AdapterRegistry()) };
}

let app: ReturnType<typeof setup>["app"];
let db: ReturnType<typeof setup>["db"];

const DRAFT = {
  name: "Vendor renewals",
  scope: { kind: "topic", value: "vendors" },
  posture: "draft",
  autonomy: "observe",
  standard: "Be brief and confirm the renewal date.",
};

async function waitFor(check: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`timed out waiting for ${what}\n--- html ---\n${host.state.html}`);
}

function send(message: unknown): void {
  const handler = host.state.onMessage;
  if (!handler) throw new Error("no webview message channel");
  handler(message);
}

function seedGoal(id: string): void {
  db.insert(thoughts)
    .values({ id, title: `Goal ${id}`, state: "goal" })
    .run();
}

beforeAll(() => {
  const started = setup();
  db = started.db;
  app = started.app;
  // The extension's apiFetch talks HTTP; the real app is the server.
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    return app.request(`${url.pathname}${url.search}`, init);
  });
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe("goal charter tab in the VS Code host", () => {
  it("asks, drafts, previews and accepts without writing a Direction", async () => {
    seedGoal("goal-charter");
    modelMocks.askCharter.mockResolvedValue({
      action: "question",
      question: "Who reads these replies?",
    });

    GoalDetailPanel.show("goal-charter", { tab: "charter" });
    await waitFor(() => host.state.html.includes("Start a charter"), "empty charter tab");

    send({ command: "newCharter" });
    await waitFor(() => host.state.html.includes("Ask the first question"), "a new charter");

    send({ command: "askCharter" });
    await waitFor(() => host.state.html.includes("Who reads these replies?"), "the first question");
    expect(host.state.html).toContain("1 of 3 questions asked");

    modelMocks.askCharter.mockResolvedValue({ action: "proposal", draft: DRAFT });
    send({ command: "answerCharter", text: "Platform engineers." });
    await waitFor(() => host.state.html.includes("Draft Direction"), "the drafted Direction");

    const lastAsk = modelMocks.askCharter.mock.calls.at(-1)?.[0] as {
      turns?: Array<{ text: string }>;
    };
    expect(lastAsk.turns?.map((t) => t.text)).toContain("Platform engineers.");
    expect(host.state.html).toContain("observe");

    send({ command: "previewCharter" });
    await waitFor(() => host.state.html.includes("Preview: would match"), "a preview result");
    expect(host.state.html).toContain("Nothing was written.");

    host.state.nextInput = "work/vendors";
    send({ command: "acceptCharter" });
    await waitFor(
      () => host.state.html.includes("This charter is accepted"),
      "an accepted charter",
    );

    // Accepting opens the draft for the operator; it never writes directions/.
    expect(host.state.opened.at(-1)).toContain('"autonomy": "observe"');
    expect(host.state.opened.at(-1)).toContain('"value": "vendors"');
    expect(host.state.errors).toEqual([]);
  });

  it("asks before starting over an unaccepted draft", async () => {
    seedGoal("goal-confirm");
    db.insert(charters)
      .values({
        id: "charter-confirm",
        thoughtId: "goal-confirm",
        status: "proposed",
        turns: JSON.stringify([]),
        draft: JSON.stringify(DRAFT),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })
      .run();

    GoalDetailPanel.show("goal-confirm", { tab: "charter" });
    await waitFor(() => host.state.html.includes("Draft Direction"), "the stored draft");
    const count = () =>
      db
        .select()
        .from(charters)
        .all()
        .filter((c) => c.thoughtId === "goal-confirm").length;

    // Cancel: nothing changes.
    host.state.nextWarning = undefined;
    send({ command: "newCharter" });
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(count()).toBe(1);
    expect(host.state.warnings.at(-1)?.items).toEqual(["Keep for later", "Discard draft"]);

    // Keep for later: a second charter, the draft untouched.
    host.state.nextWarning = "Keep for later";
    send({ command: "newCharter" });
    await waitFor(() => count() === 2, "a second charter");
    const first = db
      .select()
      .from(charters)
      .all()
      .find((c) => c.id === "charter-confirm");
    expect(first?.status).toBe("proposed");
  });
});

describe("steering from the Queue", () => {
  function seedSteerable() {
    const thoughtId = "goal-steer";
    seedGoal(thoughtId);
    db.insert(directions)
      .values({
        id: "dir-steer",
        name: "Vendors",
        scopeKind: "topic",
        scopeValue: "vendors",
        posture: "draft",
        standard: "Be brief.",
        autonomy: "observe",
        confidenceMin: 0.5,
        enabled: true,
        version: 1,
      })
      .run();
    db.insert(signals)
      .values({
        id: "sig-steer",
        adapter: "test",
        externalId: "sig-steer",
        sender: "vendor@example.com",
        recipients: "[]",
        kind: "email",
        body: "Can you confirm the renewal?",
        receivedAt: new Date().toISOString(),
        disposition: "promoted",
        directionId: "dir-steer",
        thoughtId,
        signalKind: "question",
        dedupeKey: "sig-steer",
      })
      .run();
    db.insert(actions)
      .values({
        id: "act-steer",
        thoughtId,
        signalId: "sig-steer",
        kind: "reply",
        payload: JSON.stringify({
          to: ["vendor@example.com"],
          body: "On it.",
          threadId: null,
          replyToExternalId: "sig-steer",
        }),
        status: "proposed",
        adapter: "test",
      })
      .run();
    return thoughtId;
  }

  const item = {
    id: "action:act-steer",
    actionId: "act-steer",
    goalId: "goal-steer",
    signalId: "sig-steer",
    thoughtId: "goal-steer",
    type: "reply",
  } as unknown as Parameters<typeof steerAction>[0];

  it("regenerates once, then offers the repeated note as charter material", async () => {
    const thoughtId = seedSteerable();
    modelMocks.draft.mockResolvedValue("Happy to — invoice INV-42 is on the renewal.");

    host.state.nextInput = "quote the invoice number";
    expect(await steerAction(item)).toBe(true);

    const row = db
      .select()
      .from(actions)
      .all()
      .find((a) => a.id === "act-steer");
    expect(row?.status).toBe("proposed");
    expect(JSON.parse(row?.payload ?? "{}").body).toContain("INV-42");
    const steerEvents = () =>
      db
        .select()
        .from(events)
        .all()
        .filter((e) => e.kind === "action.steer");
    expect(steerEvents()).toHaveLength(1);
    expect(steerEvents()[0]?.payload).not.toContain("quote the invoice number");

    // The second identical note is the one that offers promotion.
    modelMocks.askCharter.mockResolvedValue({
      action: "question",
      question: "Anything else the charter should know?",
    });
    host.state.nextInput = "quote the invoice number";
    host.state.nextWarning = "Open goal";
    expect(await steerAction(item)).toBe(true);
    expect(host.state.warnings.at(-1)?.message).toContain("same note");

    await waitFor(() => host.state.html.includes("Start a charter"), "the goal charter tab");

    // Starting the charter carries the note in as its first answer.
    send({ command: "newCharter" });
    await waitFor(
      () => host.state.html.includes("quote the invoice number"),
      "the note as a charter answer",
    );
    expect(host.state.html).toContain("Anything else the charter should know?");
    expect(
      db
        .select()
        .from(charters)
        .all()
        .filter((c) => c.thoughtId === thoughtId),
    ).toHaveLength(1);
    expect(host.state.errors).toEqual([]);
  });
});
