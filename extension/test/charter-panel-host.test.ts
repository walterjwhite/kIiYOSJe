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
import { apiFetch } from "../src/api-client.js";
import { QueuePanel } from "../src/queue-panel.js";
import { directorFile, startDirector, stopDirector } from "../src/demo-director.js";
import { writeFileSync as writeFile } from "node:fs";
import { LearningsPanel } from "../src/learnings-panel.js";
import { SettingsPanel } from "../src/settings-panel.js";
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
    quickPicks: [] as string[][],
    posts: [] as unknown[],
    commands: [] as string[],
    fileTabs: [] as Array<{ fsPath: string; toString(): string }>,
    saveHandlers: [] as Array<(doc: unknown) => unknown>,
    infos: [] as string[],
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
          // Each panel keeps its own message handler; messages go to the panel
          // that drew the page last, as clicks go to the panel you can see.
          let own: ((msg: unknown) => void) | undefined;
          const webview: Record<string, unknown> = {
            onDidReceiveMessage: (cb: (msg: unknown) => void) => {
              own = cb;
              state.onMessage = cb;
            },
          };
          Object.defineProperty(webview, "html", {
            get: () => state.html,
            set: (value: string) => {
              state.html = value;
              if (own) state.onMessage = own;
            },
          });
          // The page's live-refresh answer: an idle page asks for the reload at once.
          webview["postMessage"] = async (msg: { type?: string }) => {
            state.posts.push(msg);
            if (msg?.type === "mind.changed" && own) own({ command: "mind.liveRefresh" });
            return true;
          };
          return {
            title,
            webview,
            visible: true,
            onDidDispose: () => {},
            onDidChangeViewState: () => ({ dispose() {} }),
            reveal() {},
            dispose() {},
          };
        },
        // Accepts what the picker offers as ticked, as pressing Enter would.
        showQuickPick: async (
          items: Array<{ label: string; picked?: boolean }>,
          options?: { canPickMany?: boolean },
        ) => {
          state.quickPicks.push(items.map((i) => i.label));
          return options?.canPickMany ? items.filter((i) => i.picked === true) : items[0];
        },
        showInformationMessage: async (message: string) => {
          state.infos.push(message);
          return undefined;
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
        setStatusBarMessage: () => ({ dispose() {} }),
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
        openTextDocument: async (options: { content?: string; fsPath?: string }) => {
          if (options && typeof options.fsPath === "string") {
            // A real file tab (editAsMarkdown): remember it so a test can "save" it.
            const uri = { fsPath: options.fsPath, toString: () => `file://${options.fsPath}` };
            state.fileTabs.push(uri);
            return { uri, fileName: options.fsPath };
          }
          state.opened.push(options.content ?? "");
          return { fileName: "untitled" };
        },
        onDidSaveTextDocument: (cb: (doc: unknown) => unknown) => {
          state.saveHandlers.push(cb);
          return { dispose() {} };
        },
        onDidCloseTextDocument: () => ({ dispose() {} }),
      },
      commands: {
        executeCommand: async (id: string) => {
          state.commands.push(id);
        },
      },
      env: { openExternal: async () => true },
      Uri: {
        parse: (value: string) => value,
        file: (fsPath: string) => ({ fsPath, toString: () => `file://${fsPath}` }),
      },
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

async function waitFor(check: () => boolean, what: string, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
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

describe("goal detail header", () => {
  it("shows the goal title once, as the editable field, with no plain heading above it", async () => {
    db.insert(thoughts)
      .values({ id: "goal-title", title: "Renew the <lease>", state: "goal" })
      .run();
    GoalDetailPanel.show("goal-title");
    await waitFor(() => host.state.html.includes("Renew the &lt;lease&gt;"), "the goal details");
    expect(host.state.html).not.toMatch(/<h1>/);
    expect(host.state.html.split("Renew the &lt;lease&gt;").length - 1).toBe(1);
    expect(host.state.html).not.toContain("Renew the <lease>");
  });
});

describe("Queue focus mode", () => {
  it("shows only the goals in focus, and says when everything in them is handled", async () => {
    db.insert(thoughts)
      .values({
        id: "goal-in-focus",
        title: "Ship the release",
        state: "goal",
        focusedAt: new Date().toISOString(),
      })
      .run();
    db.insert(thoughts)
      .values({ id: "goal-later", title: "Plan the offsite", state: "goal" })
      .run();
    QueuePanel.show();
    await waitFor(() => host.state.html.includes("Not linked to a goal"), "the Queue");
    expect(host.state.html).toContain("Plan the offsite");

    // Goal buttons are icons: no words, but a name for screen readers and a tooltip.
    const goalButton = (action: string) =>
      new RegExp(`<button[^>]*data-action="${action}"[^>]*>([\\s\\S]*?)</button>`).exec(
        host.state.html,
      );
    for (const [action, name] of [
      ["laterGoal", "Later"],
      ["goalDates", "Dates"],
      ["goalDone", "Done"],
    ] as const) {
      const button = goalButton(action);
      expect(button, action).not.toBeNull();
      expect(button?.[1]).toContain("<svg");
      expect(button?.[1]?.replace(/<svg[\s\S]*?<\/svg>/g, "").trim()).toBe("");
      expect(button?.[0]).toContain(`aria-label="${name}"`);
      expect(button?.[0]).toMatch(/title="[^"]+"/);
    }
    send({ command: "toggleFocusMode" });
    await waitFor(() => host.state.html.includes("In focus"), "focus mode");
    expect(host.state.html).toContain("Ship the release");
    expect(host.state.html).not.toContain("Plan the offsite");
    expect(host.state.html).not.toContain("Not linked to a goal");
    expect(host.state.html).toContain("Everything in focus is handled.");

    send({ command: "toggleFocusMode" });
    await waitFor(() => host.state.html.includes("Not linked to a goal"), "the full Queue again");
  });
});

describe("Queue focus mode: interruptions and Done", () => {
  const message = (id: string, sender: string, over: Partial<typeof signals.$inferInsert> = {}) =>
    db
      .insert(signals)
      .values({
        id,
        adapter: "gmail",
        externalId: id,
        sender,
        recipients: "[]",
        kind: "email",
        subject: `Subject ${id}`,
        body: "Body text",
        receivedAt: new Date().toISOString(),
        disposition: "escalated",
        dedupeKey: id,
        ...over,
      })
      .run();
  const inMinutes = (n: number) => new Date(Date.now() + n * 60_000).toISOString();

  it("holds urgent messages until a break, lets one due very soon through, and closes a goal with Done", async () => {
    // Leave only this test's goal in focus.
    db.update(thoughts).set({ focusedAt: null }).run();
    db.insert(thoughts)
      .values({
        id: "goal-report",
        title: "Write the report",
        state: "goal",
        focusedAt: new Date().toISOString(),
      })
      .run();
    message("s-focus", "colleague@example.test", { thoughtId: "goal-report" });

    QueuePanel.show();
    await waitFor(() => host.state.html.includes("Not linked to a goal"), "the Queue");
    send({ command: "toggleFocusMode" });
    await waitFor(() => host.state.html.includes("In focus"), "focus mode");

    message("s-held", "held@example.test", { escalateBy: inMinutes(120) });
    message("s-soon", "soon@example.test", { escalateBy: inMinutes(10) });
    send({ command: "refresh" });
    await waitFor(() => host.state.html.includes("soon@example.test"), "the break-through message");
    expect(host.state.html).toContain("Arrived while you were focused");
    expect(host.state.html).not.toContain("held@example.test");

    // Finishing the message in focus is a break: the held one is shown.
    await apiFetch("/signals/s-focus/reviewed", { method: "PUT" });
    send({ command: "refresh" });
    await waitFor(
      () => host.state.html.includes("held@example.test"),
      "the held message at a break",
    );

    send({ command: "setAside", item: "signal:s-held" });
    await waitFor(() => !host.state.html.includes("held@example.test"), "set aside");

    send({ command: "goalDone", goal: "goal-report" });
    await waitFor(
      () =>
        db
          .select()
          .from(thoughts)
          .all()
          .find((t) => t.id === "goal-report")?.state === "closed",
      "the goal closed",
    );
    await waitFor(() => host.state.html.includes("Nothing is in focus"), "an empty focus set");
    expect(host.state.html).toContain("Next focus set");
    send({ command: "toggleFocusMode" });
    expect(host.state.errors).toEqual([]);
  });
});

describe("Queue: next focus set and Done with waiting messages", () => {
  it("focuses the ticked goals, overdue first, and moves the current ones to Later", async () => {
    db.update(thoughts).set({ focusedAt: null }).run();
    db.update(thoughts).set({ state: "closed" }).run();
    const past = new Date(Date.now() - 86_400_000).toISOString();
    db.insert(thoughts)
      .values([
        {
          id: "n-current",
          title: "Current work",
          state: "goal",
          focusedAt: new Date().toISOString(),
        },
        { id: "n-plain", title: "Plain goal", state: "goal" },
        { id: "n-overdue", title: "Overdue goal", state: "goal", escalateBy: past },
        { id: "n-sub", title: "Small step", state: "goal", parentId: "n-plain" },
      ])
      .run();
    QueuePanel.show();
    await waitFor(() => host.state.html.includes("Current work"), "the Queue");
    host.state.quickPicks = [];
    send({ command: "nextFocusSet" });
    await waitFor(
      () =>
        db
          .select()
          .from(thoughts)
          .all()
          .find((t) => t.id === "n-overdue")?.focusedAt != null,
      "the next focus set",
    );
    expect(host.state.quickPicks[0]?.[0]).toBe("Overdue goal");
    expect(host.state.quickPicks[0]).toContain("Small step");
    const byId = new Map(
      db
        .select()
        .from(thoughts)
        .all()
        .map((t) => [t.id, t]),
    );
    expect(byId.get("n-current")?.focusedAt).toBeNull();
    expect(byId.get("n-plain")?.focusedAt).not.toBeNull();
    expect(byId.get("n-sub")?.focusedAt).not.toBeNull();
  });

  it("confirms that waiting signals will be marked handled before marking a goal done", async () => {
    db.insert(thoughts)
      .values([
        { id: "d-parent", title: "Quarter plan", state: "goal" },
        { id: "d-child", title: "Book the venue", state: "goal", parentId: "d-parent" },
      ])
      .run();
    db.insert(signals)
      .values({
        id: "d-msg",
        adapter: "gmail",
        externalId: "d-msg",
        sender: "venue@example.test",
        recipients: "[]",
        kind: "email",
        body: "Body",
        receivedAt: new Date().toISOString(),
        disposition: "escalated",
        dedupeKey: "d-msg",
        thoughtId: "d-child",
      })
      .run();
    QueuePanel.show();
    send({ command: "refresh" });
    await waitFor(() => host.state.html.includes("Book the venue"), "the goal");
    host.state.warnings = [];
    host.state.nextWarning = "Mark them handled";
    send({ command: "goalDone", goal: "d-child" });
    await waitFor(
      () =>
        db
          .select()
          .from(thoughts)
          .all()
          .find((t) => t.id === "d-child")?.state === "closed",
      "the goal closed",
    );
    expect(host.state.warnings[0]?.message).toBe(
      "Signals are still waiting on “Book the venue”. Marking the goal done marks them handled.",
    );
    expect(host.state.warnings[0]?.items).toEqual(["Mark them handled"]);
    expect(
      db
        .select()
        .from(signals)
        .all()
        .find((x) => x.id === "d-msg")?.reviewedAt,
    ).not.toBeNull();
  });

  it("leaves the goal open and the signals waiting when the operator cancels", async () => {
    db.insert(thoughts)
      .values([
        { id: "e-parent", title: "Annual plan", state: "goal" },
        { id: "e-child", title: "Book the caterer", state: "goal", parentId: "e-parent" },
      ])
      .run();
    db.insert(signals)
      .values({
        id: "e-msg",
        adapter: "gmail",
        externalId: "e-msg",
        sender: "caterer@example.test",
        recipients: "[]",
        kind: "email",
        body: "Body",
        receivedAt: new Date().toISOString(),
        disposition: "escalated",
        dedupeKey: "e-msg",
        thoughtId: "e-child",
      })
      .run();
    QueuePanel.show();
    send({ command: "refresh" });
    await waitFor(() => host.state.html.includes("Book the caterer"), "the goal");
    host.state.warnings = [];
    host.state.nextWarning = undefined;
    send({ command: "goalDone", goal: "e-child" });
    await waitFor(() => host.state.warnings.length > 0, "the confirmation");
    // A refresh round trip runs after the cancelled handler has returned.
    send({ command: "refresh" });
    await waitFor(() => host.state.html.includes("Book the caterer"), "the goal still listed");
    expect(
      db
        .select()
        .from(thoughts)
        .all()
        .find((t) => t.id === "e-child")?.state,
    ).toBe("goal");
    expect(
      db
        .select()
        .from(signals)
        .all()
        .find((x) => x.id === "e-msg")?.reviewedAt,
    ).toBeNull();
  });
});

describe("Learnings: dates and the details of a suggestion", () => {
  it("shows when a suggestion was made, opens its details on click, and accepts from there", async () => {
    const runAt = new Date(Date.now() - 3 * 3_600_000);
    const iso = (ms: number) => new Date(runAt.getTime() + ms).toISOString();
    db.insert(events)
      .values([
        {
          id: "lp-insight",
          actor: "system",
          kind: "learning.insight",
          at: iso(300),
          payload: JSON.stringify({
            at: runAt.toISOString(),
            insight: "Most drafts to this sender were discarded.",
            proposalCount: 1,
          }),
        },
        {
          id: "lp-proposal",
          actor: "system",
          kind: "direction.proposal",
          at: iso(100),
          payload: JSON.stringify({
            kind: "new",
            directionId: null,
            field: "scope",
            currentValue: null,
            proposedValue: "vendor@example.test",
            rationale: "synthetic",
            evidence: { total: 5, discarded: 0, sent: 0, overrideRate: 0 },
          }),
        },
        {
          id: "lp-run",
          actor: "system",
          kind: "learning.run",
          at: iso(400),
          payload: JSON.stringify({
            at: runAt.toISOString(),
            trigger: "manual",
            proposalCount: 1,
            insight: true,
            durationMs: 380,
          }),
        },
      ])
      .run();

    LearningsPanel.show();
    await waitFor(() => host.state.html.includes("vendor@example.test"), "the Learnings list");
    expect(host.state.html).toContain(`Suggested ${new Date(iso(100)).toLocaleString()} (3 h ago)`);
    expect(host.state.html).toContain('data-action="openProposal" data-id="lp-proposal"');

    send({ command: "openProposal", id: "lp-proposal" });
    await waitFor(() => host.state.html.includes("Learning run"), "the details");
    expect(host.state.html).toContain("Started by you");
    expect(host.state.html).toContain("took 380 ms");
    expect(host.state.html).toContain("Most drafts to this sender were discarded.");
    expect(host.state.html).toContain("Waiting for your answer");

    // Accept refreshes both panels; this host keeps only the last page drawn.
    send({ command: "accept" });
    await waitFor(
      () => host.state.html.includes("Answered") || host.state.html.includes("· answered "),
      "the answer time",
    );
    const answered = await apiFetch<{ status: string; resolvedAt: string | null }>(
      "/proposals/lp-proposal",
    );
    expect(answered.status).toBe("accepted");
    expect(answered.resolvedAt).not.toBeNull();
    expect(host.state.errors).toEqual([]);
  });
});

describe("Sending switches and the Trash box", () => {
  it("turns mailbox writes on only after you confirm, and records it", async () => {
    SettingsPanel.show();
    await waitFor(
      () => host.state.html.includes("Allow moving mail to Trash"),
      "the Sending section",
    );

    host.state.nextWarning = undefined;
    send({ command: "toggleSending", field: "mailboxWrite" });
    await new Promise((r) => setTimeout(r, 50));
    expect(
      (await apiFetch<{ mailboxWrite: { enabled: boolean } }>("/admin/sending")).mailboxWrite
        .enabled,
    ).toBe(false);

    host.state.nextWarning = "Turn on";
    send({ command: "toggleSending", field: "mailboxWrite" });
    await waitFor(
      () => host.state.html.includes("Allow moving mail to Trash: on."),
      "the switch on",
    );
    const state = await apiFetch<{
      send: { enabled: boolean };
      mailboxWrite: { enabled: boolean };
    }>("/admin/sending");
    expect(state).toMatchObject({ send: { enabled: false }, mailboxWrite: { enabled: true } });

    // Off again needs no confirmation.
    send({ command: "toggleSending", field: "mailboxWrite" });
    await waitFor(
      () => host.state.html.includes("Allow moving mail to Trash: off."),
      "the switch off",
    );
  });

  it("shows a pending move in the Queue and keeps the email when asked", async () => {
    db.insert(signals)
      .values({
        id: "tr-sig",
        adapter: "gmail",
        externalId: "gm-tr",
        sender: "notifications@github.test",
        recipients: "[]",
        kind: "email",
        subject: "Re: [octo/app] Tidy up (PR #5)",
        body: "Body",
        receivedAt: new Date().toISOString(),
        disposition: "promoted",
        dedupeKey: "message-id:octo/app/pull/5@github.com",
      })
      .run();
    db.insert(actions)
      .values({
        id: "tr-act",
        signalId: "tr-sig",
        kind: "trash",
        payload: JSON.stringify({ key: "pr:octo/app#5", state: "merged", rule: "pr_closed" }),
        status: "trash_pending",
        adapter: "gmail",
      })
      .run();
    QueuePanel.show();
    send({ command: "refresh" });
    await waitFor(() => host.state.html.includes("Ready to move to Trash"), "the Trash box");
    expect(host.state.html).toContain("Pull request merged");
    expect(host.state.html).toContain("Re: [octo/app] Tidy up (PR #5)");

    send({ command: "resolutionKeep", id: "tr-act" });
    await waitFor(
      () =>
        db
          .select()
          .from(actions)
          .all()
          .find((a) => a.id === "tr-act")?.status === "kept",
      "kept",
    );
    await waitFor(() => !host.state.html.includes("Ready to move to Trash"), "the box gone");
  });
});

describe("live refresh", () => {
  it("shows a new signal in the open Queue without a refresh click", async () => {
    QueuePanel.show();
    send({ command: "view", view: "all" });
    await waitFor(() => host.state.html.includes("Not linked to a goal"), "the Queue");
    // Give the stream time to connect before the signal is written.
    await new Promise((r) => setTimeout(r, 300));
    db.insert(signals)
      .values({
        id: "live-sig",
        adapter: "gmail",
        externalId: "live-1",
        sender: "arrives-live@example.test",
        recipients: "[]",
        kind: "email",
        body: "Body",
        receivedAt: new Date().toISOString(),
        disposition: "escalated",
        dedupeKey: "live-1",
      })
      .run();
    db.insert(events)
      .values({
        id: "live-ev",
        actor: "system",
        kind: "signal.processed",
        payload: JSON.stringify({ signalId: "live-sig" }),
      })
      .run();
    await waitFor(
      () => host.state.html.includes("arrives-live@example.test"),
      "the live signal",
      12_000,
    );
  }, 20_000);
});

describe("goal details: description and dates", () => {
  it("edits the description inline and saves it on Save", async () => {
    db.insert(thoughts).values({ id: "desc-goal", title: "Vendor fix", state: "goal" }).run();
    GoalDetailPanel.show("desc-goal");
    await waitFor(() => host.state.html.includes("data-md-field"), "the inline editor");
    // No separate editor tab and no Edit button.
    expect(host.state.html).not.toContain('data-action="editDescription"');

    send({ command: "saveDescription", text: "## Waiting on\n\nThe vendor's patch." });
    await waitFor(
      () =>
        db
          .select()
          .from(thoughts)
          .all()
          .find((t) => t.id === "desc-goal")?.body === "## Waiting on\n\nThe vendor's patch.",
      "the saved description",
    );
    await waitFor(() => host.state.html.includes("## Waiting on"), "the description shown");
    expect(host.state.fileTabs).toHaveLength(0);
  });

  it("keeps unsaved description text when the page redraws", async () => {
    db.insert(thoughts)
      .values({ id: "draft-goal", title: "Draft goal", state: "goal", body: "Saved text" })
      .run();
    GoalDetailPanel.show("draft-goal");
    await waitFor(() => host.state.html.includes("Saved text"), "the saved text");

    send({ command: "descriptionDraft", text: "Typed but not saved" });
    send({ command: "refresh" });
    await waitFor(() => host.state.html.includes("Typed but not saved"), "the draft kept");
    expect(
      db
        .select()
        .from(thoughts)
        .all()
        .find((t) => t.id === "draft-goal")?.body,
    ).toBe("Saved text");

    // Saving makes it the saved text and drops the draft.
    send({ command: "saveDescription", text: "Typed but not saved" });
    await waitFor(
      () =>
        db
          .select()
          .from(thoughts)
          .all()
          .find((t) => t.id === "draft-goal")?.body === "Typed but not saved",
      "the saved draft",
    );
    send({ command: "refresh" });
    await waitFor(() => !host.state.html.includes("Saved text"), "the old text gone");
  });

  it("sets a review date from the day choices and clears it", async () => {
    db.insert(thoughts).values({ id: "date-goal", title: "Upstream release", state: "goal" }).run();
    GoalDetailPanel.show("date-goal");
    await waitFor(() => host.state.html.includes("Upstream release"), "the goal");
    // The fake picker takes the first choice, Today.
    send({ command: "setDate", field: "reviewAt" });
    await waitFor(
      () =>
        db
          .select()
          .from(thoughts)
          .all()
          .find((t) => t.id === "date-goal")?.reviewAt != null,
      "the review date",
    );
    const at =
      db
        .select()
        .from(thoughts)
        .all()
        .find((t) => t.id === "date-goal")?.reviewAt ?? "";
    expect(new Date(at).getHours()).toBe(9);
    await waitFor(
      () => host.state.html.includes('data-action="clearDate" data-field="reviewAt"'),
      "Clear",
    );

    send({ command: "clearDate", field: "reviewAt" });
    await waitFor(
      () =>
        db
          .select()
          .from(thoughts)
          .all()
          .find((t) => t.id === "date-goal")?.reviewAt === null,
      "the cleared date",
    );
  });
});

describe("page script", () => {
  it("compiles: the shared shell's inline script has no syntax error", async () => {
    QueuePanel.show();
    send({ command: "refresh" });
    await waitFor(() => host.state.html.includes("Not linked to a goal"), "the Queue");
    const scripts = [
      ...host.state.html.matchAll(/<script nonce="[^"]+">([\s\S]*?)<\/script>/g),
    ].map((m) => m[1] ?? "");
    expect(scripts.length).toBeGreaterThan(0);
    for (const code of scripts) expect(() => new Function(code)).not.toThrow();
  });
});

describe("demo director", () => {
  it("plays a shot from its file: runs mind commands and sends page steps to the panel in front", async () => {
    QueuePanel.show();
    send({ command: "refresh" });
    await waitFor(() => host.state.html.includes("Not linked to a goal"), "the Queue");
    host.state.commands = [];
    host.state.posts = [];
    startDirector();
    try {
      writeFile(
        directorFile(),
        JSON.stringify({
          seq: 1,
          shot: "04-queue",
          steps: [
            { at: 0, do: "command", command: "mind.queue" },
            { at: 0.1, do: "highlight", target: { selector: ".goals-col" }, seconds: 1 },
          ],
        }),
      );
      await waitFor(
        () =>
          host.state.commands.includes("mind.queue") &&
          host.state.posts.some((p) => (p as { type?: string }).type === "mind.demo"),
        "the played steps",
      );
      const step = (
        host.state.posts.find((p) => (p as { type?: string }).type === "mind.demo") as {
          step: { do: string };
        }
      ).step;
      expect(step.do).toBe("highlight");

      // A message that fails the checks plays nothing.
      host.state.commands = [];
      writeFile(
        directorFile(),
        JSON.stringify({
          seq: 2,
          shot: "x",
          steps: [{ at: 0, do: "command", command: "workbench.action.terminal.new" }],
        }),
      );
      await new Promise((r) => setTimeout(r, 600));
      expect(host.state.commands).toEqual([]);
    } finally {
      stopDirector();
    }
  });
});
