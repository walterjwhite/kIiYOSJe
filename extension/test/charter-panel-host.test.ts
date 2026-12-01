/**
 * A tiny in-process VS Code host for the goal panel.
 *
 * There is no extension-host dependency in this repo and adding one is not
 * approved, so this file fakes only the surface the panels touch: one webview
 * panel whose HTML is captured, the message channel, the warning/input dialogs,
 * and the open-text-document call. `fetch` is routed into the real Hono app, so
 * the flow is panel → apiFetch → route → SQLite, with only the model mocked.
 */

import { cpSync, mkdtempSync, writeFileSync as writeFile, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "@mind/core";
import {
  actions,
  charters,
  directions,
  events,
  goalConversations,
  goalQuestions,
  signals,
  thoughts,
  timeBlocks,
} from "@mind/core";
import { AdapterRegistry } from "@mind/pipeline";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildApp } from "../../packages/server/src/app.js";
import { installAdapterFromFolder } from "../src/adapters-install.js";
import { apiFetch } from "../src/api-client.js";
import { CalendarPanel } from "../src/calendar-panel.js";
import { directorFile, startDirector, stopDirector } from "../src/demo-director.js";
import { DigestPanel } from "../src/digest-panel.js";
import { DigestSectionPanel } from "../src/digest-section-panel.js";
import { formatTimestamp } from "../src/format.js";
import { GoalDetailPanel } from "../src/goal-detail-panel.js";
import { LearningsPanel } from "../src/learnings-panel.js";
import { MapPanel } from "../src/map-panel.js";
import { steerAction } from "../src/queue-actions.js";
import { QueuePanel } from "../src/queue-panel.js";
import { SettingsPanel } from "../src/settings-panel.js";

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
    nextPick: undefined as string | undefined,
    posts: [] as unknown[],
    commands: [] as string[],
    fileTabs: [] as Array<{ fsPath: string; toString(): string }>,
    saveHandlers: [] as Array<(doc: unknown) => unknown>,
    infos: [] as string[],
    nextInput: undefined as string | undefined,
    nextFolder: undefined as string | undefined,
    clipboardText: "",
    warnings: [] as Array<{ message: string; items: string[] }>,
    errors: [] as string[],
    opened: [] as string[],
    tokenPath: "",
    panelCount: 0,
    frontPanel: 0,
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
          // Only the panel in front (the newest, or the last revealed) shows its page: a panel
          // left open by an earlier test refreshing in the background must not replace it.
          const panelId = ++state.panelCount;
          state.frontPanel = panelId;
          let own: ((msg: unknown) => void) | undefined;
          let ownHtml = "";
          const webview: Record<string, unknown> = {
            onDidReceiveMessage: (cb: (msg: unknown) => void) => {
              own = cb;
              state.onMessage = cb;
            },
          };
          Object.defineProperty(webview, "html", {
            get: () => ownHtml,
            set: (value: string) => {
              ownHtml = value;
              if (state.frontPanel !== panelId) return;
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
            get visible() {
              return state.frontPanel === panelId;
            },
            onDidDispose: () => {},
            onDidChangeViewState: () => ({ dispose() {} }),
            reveal() {
              state.frontPanel = panelId;
              state.html = ownHtml;
              if (own) state.onMessage = own;
            },
            dispose() {},
          };
        },
        // Accepts what the picker offers as ticked, as pressing Enter would.
        showQuickPick: async (
          items: Array<{ label: string; picked?: boolean }>,
          options?: { canPickMany?: boolean },
        ) => {
          state.quickPicks.push(items.map((i) => i.label));
          if (options?.canPickMany) return items.filter((i) => i.picked === true);
          const wanted = state.nextPick;
          state.nextPick = undefined;
          return wanted === undefined ? items[0] : items.find((i) => i.label === wanted);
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
        showOpenDialog: async () => {
          const folder = state.nextFolder;
          state.nextFolder = undefined;
          return folder ? [{ fsPath: folder }] : undefined;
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
      env: {
        openExternal: async () => true,
        clipboard: {
          writeText: async (text: string) => {
            state.clipboardText = text;
          },
          readText: async () => state.clipboardText,
        },
      },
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
  const registry = new AdapterRegistry();
  return { db, registry, app: buildApp(db, registry) };
}

let app: ReturnType<typeof setup>["app"];
let registry: ReturnType<typeof setup>["registry"];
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
  registry = started.registry;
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
      () => host.state.html.includes("This guidance is accepted"),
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

describe("Queue: goals only, with the Focus toggle", () => {
  it("lists only the goals in focus by default, and every goal when Focus is off", async () => {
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
    await waitFor(() => host.state.html.includes("Ship the release"), "the Queue");
    // Focus is on by default: the Later goal stays off the list.
    expect(host.state.html).not.toContain("Plan the offsite");
    // Signals are not on this screen at all — they live in Map and on goal pages.
    expect(host.state.html).not.toContain("Not linked to a goal");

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

    send({ command: "toggleFocus" });
    await waitFor(() => host.state.html.includes("Plan the offsite"), "every goal");
    send({ command: "toggleFocus" });
    await waitFor(() => !host.state.html.includes("Plan the offsite"), "the focus set again");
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
        {
          id: "d-parent",
          title: "Quarter plan",
          state: "goal",
          focusedAt: new Date().toISOString(),
        },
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
        {
          id: "e-parent",
          title: "Annual plan",
          state: "goal",
          focusedAt: new Date().toISOString(),
        },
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
    expect(host.state.html).toContain(">suggested<");
    expect(host.state.html).toContain(`${formatTimestamp(iso(100))} (3 h ago)`);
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

describe("Learnings: one table for everything", () => {
  it("lists every kind of learning in a single sortable table with a Type column", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mind-learnings-"));
    writeFileSync(
      join(dir, "tone.md"),
      "---\ntitle: Tone note\napplies: both\ndirection: work/alice\nenabled: true\n---\nBody text.\n",
    );
    writeFileSync(join(dir, "bad.md"), "---\napplies: sideways\n---\nBody.\n");
    const prevDir = process.env["MIND_LEARNINGS_DIR"];
    process.env["MIND_LEARNINGS_DIR"] = dir;
    const at = new Date(Date.now() - 3_600_000).toISOString();
    db.insert(events)
      .values({
        id: "lr-proposal",
        actor: "vendor@example.test",
        kind: "direction.proposal",
        at,
        payload: JSON.stringify({
          kind: "new",
          directionId: null,
          field: "scope",
          proposedValue: "someone@example.test",
          evidence: ["s1"],
          yamlChange: "directions/work/someone/CHARJES.md",
        }),
      })
      .run();
    db.insert(events)
      .values({
        id: "lr-reclass",
        actor: "operator",
        kind: "signal.reclassified",
        at,
        payload: JSON.stringify({
          signalId: "s9",
          fromDirectionId: "work/alice",
          toDirectionId: "work/bob",
          reason: "wrong Direction",
        }),
      })
      .run();
    try {
      LearningsPanel.show();
      await waitFor(() => host.state.html.includes("table"), "the learnings table");
      await send({ command: "refresh" });
      await waitFor(() => host.state.html.includes("Tone note"), "the seeded learning row");
      const html = host.state.html;
      expect((html.match(/<table class="sortable">/g) ?? []).length).toBe(1);
      expect(html).toContain(">Type</th>");
      for (const type of ["mine", "suggested", "already answered", "AI explanation", "moved"]) {
        expect(html).toContain(`>${type}<`);
      }
      expect(html).toContain('data-filter="enum"');
      expect(html).toContain('data-action="openLearning"');
      expect(html).toContain('data-action="openProposal"');
      expect(html).not.toContain("proposal-card");
      expect(html).not.toContain('class="card insight-card"');
      expect(host.state.errors).toEqual([]);
    } finally {
      if (prevDir === undefined) delete process.env["MIND_LEARNINGS_DIR"];
      else process.env["MIND_LEARNINGS_DIR"] = prevDir;
    }
  });
});

describe("Settings search", () => {
  it("renders a filter box and the script that filters setting groups", async () => {
    SettingsPanel.show();
    await waitFor(
      () => host.state.html.includes("Questions and conversations"),
      "the Settings page",
    );
    const html = host.state.html;
    expect(html).toContain('id="settings-search"');
    expect(html).toContain('type="search"');
    expect(html).toContain('id="settings-search-count"');
    expect(html).toContain('id="settings-no-results"');
    expect(html).toContain("No settings match");

    const scripts = [...html.matchAll(/<script nonce="[^"]+">([\s\S]*?)<\/script>/g)].map(
      (m) => m[1] ?? "",
    );
    const searchScript = scripts.find((code) => code.includes("settings-search")) ?? "";
    expect(searchScript).toContain("settings-no-results");
    expect(searchScript).toContain("set-hit");
    expect(searchScript).toContain("vscode.setState");
    for (const code of scripts) expect(() => new Function(code)).not.toThrow();
  });
});

describe("Settings: questions and conversations", () => {
  const stored = () =>
    apiFetch<{
      reviewBeforeSend: boolean;
      autoAcceptThreshold: number | null;
      trustWindow: number;
      maxAgentMessages: number;
      maxAutoPerDay: number;
      expireHours: number;
    }>("/admin/clarify");
  const defaults = {
    command: "saveClarify",
    reviewBeforeSend: true,
    autoAcceptThreshold: null,
    trustWindow: 20,
    maxAgentMessages: 3,
    maxAutoPerDay: 10,
    expireHours: 72,
  };

  it("shows the section with review before send on and no automatic acceptance", async () => {
    SettingsPanel.show();
    await waitFor(
      () => host.state.html.includes("Questions and conversations"),
      "the Questions and conversations section",
    );
    const html = host.state.html;
    expect(html).toMatch(/<input id="cl-review" type="checkbox" checked/);
    expect(html).toContain('id="cl-threshold"');
    expect(html).toContain('placeholder="never"');
    expect(html).toContain('id="cl-messages"');
    expect(html).toContain('id="cl-day"');
    expect(html).toContain('id="cl-expire"');
    expect(html).toContain('id="save-clarify"');
    expect(await stored()).toMatchObject({ reviewBeforeSend: true, autoAcceptThreshold: null });
  });

  it("saves the review switch, the threshold, and the limits, and shows them again", async () => {
    SettingsPanel.show();
    await waitFor(() => host.state.html.includes("save-clarify"), "the section");
    send({
      ...defaults,
      reviewBeforeSend: false,
      autoAcceptThreshold: 0.9,
      trustWindow: 30,
      maxAgentMessages: 2,
      maxAutoPerDay: 4,
      expireHours: 48,
    });
    await waitFor(
      () => host.state.html.includes("Question and conversation settings saved."),
      "the saved notice",
    );
    expect(await stored()).toEqual({
      reviewBeforeSend: false,
      autoAcceptThreshold: 0.9,
      trustWindow: 30,
      maxAgentMessages: 2,
      maxAutoPerDay: 4,
      expireHours: 48,
    });
    expect(host.state.html).not.toMatch(/<input id="cl-review" type="checkbox" checked/);
    expect(host.state.html).toContain(
      'id="cl-threshold" type="number" min="0.5" max="1" step="0.05" value="0.9"',
    );

    // Back to the defaults, so a later test starts from them.
    send(defaults);
    await waitFor(
      () => /<input id="cl-review" type="checkbox" checked/.test(host.state.html),
      "reset",
    );
  });

  it("refuses a threshold below 0.5 or a limit out of range, and keeps what was saved", async () => {
    SettingsPanel.show();
    await waitFor(() => host.state.html.includes("save-clarify"), "the section");
    const notice = () => /Not saved[^<]*/.exec(host.state.html)?.[0];
    send({ ...defaults, autoAcceptThreshold: 0.2 });
    await waitFor(() => notice() !== undefined, "the refusal");
    const first = notice();
    send({ ...defaults, maxAgentMessages: 99 });
    await waitFor(() => notice() !== undefined && notice() !== first, "the second refusal");
    expect(await stored()).toMatchObject({
      reviewBeforeSend: true,
      autoAcceptThreshold: null,
      maxAgentMessages: 3,
    });
  });

  it("leaves the threshold empty when the box is cleared", async () => {
    SettingsPanel.show();
    await waitFor(() => host.state.html.includes("save-clarify"), "the section");
    send({ ...defaults, autoAcceptThreshold: 0.8 });
    await waitFor(() => host.state.html.includes('value="0.8"'), "the threshold shown");
    send({ ...defaults, autoAcceptThreshold: null });
    await waitFor(
      () =>
        host.state.html.includes('placeholder="never"') &&
        !host.state.html.includes(
          'id="cl-threshold" type="number" min="0.5" max="1" step="0.05" value="0.8"',
        ),
      "cleared",
    );
    expect((await stored()).autoAcceptThreshold).toBeNull();
  });
});

describe("Settings: adapters", () => {
  const fixture = join(
    dirname(fileURLToPath(import.meta.url)),
    "..",
    "..",
    "packages",
    "adapters",
    "src",
    "packs",
    "fixtures",
    "fake-pack",
  );
  const packs = () =>
    apiFetch<{
      packs: Array<{
        id: string;
        enabled: boolean;
        sendEnabled: boolean;
        status: { state: string };
      }>;
    }>("/adapters");
  const copy = () => {
    const dir = mkdtempSync(join(tmpdir(), "mind-host-pack-"));
    cpSync(fixture, dir, { recursive: true });
    return dir;
  };

  it("shows the Adapters section with built-in sources and says no pack is installed", async () => {
    SettingsPanel.show();
    await waitFor(() => host.state.html.includes("<h2>Adapters</h2>"), "the Adapters section");
    expect(host.state.html).toContain("No adapter packs installed.");
    expect(host.state.html).toContain('data-action="installPack"');
    expect(host.state.html).toContain("mind has not reviewed any pack");
  });

  it("installs only after you confirm, shows the manifest first, and leaves the pack off", async () => {
    host.state.warnings = [];
    host.state.nextFolder = copy();
    host.state.nextWarning = undefined; // Cancel
    expect(await installAdapterFromFolder()).toBeUndefined();
    expect((await packs()).packs).toEqual([]);
    const shown = host.state.warnings[0]?.message ?? "";
    expect(shown).toContain("Fake pack 1.0.0, by mind tests");
    expect(shown).toContain("It reads: Synthetic tickets from a test fixture");
    expect(shown).toContain('the "fake-pack" section of credentials.yml');
    expect(shown).toContain("mind has not reviewed this adapter");
    expect(host.state.warnings[0]?.items).toEqual(["Install"]);

    host.state.nextFolder = copy();
    host.state.nextWarning = "Install";
    expect(await installAdapterFromFolder()).toBe("fake-pack");
    const after = await packs();
    expect(after.packs).toMatchObject([{ id: "fake-pack", enabled: false, sendEnabled: false }]);
    expect(host.state.infos.some((m) => m.includes("It is off"))).toBe(true);
  });

  it("lists the pack, and enabling, the send switch, and removing each ask first", async () => {
    SettingsPanel.show();
    send({ command: "refresh" });
    await waitFor(() => host.state.html.includes("Fake pack 1.0.0"), "the pack row");
    expect(host.state.html).toContain("Off");

    // No confirmation, no change.
    host.state.warnings = [];
    host.state.nextWarning = undefined;
    send({ command: "enablePack", id: "fake-pack" });
    await waitFor(() => host.state.warnings.length > 0, "the enable prompt");
    expect(host.state.warnings[0]?.message).toContain("It starts as a separate program");
    expect((await packs()).packs[0]?.enabled).toBe(false);

    host.state.nextWarning = "Enable";
    send({ command: "enablePack", id: "fake-pack" });
    await waitFor(() => host.state.html.includes("Adapter fake-pack: enabled."), "enabled");
    // The fixture's credentials are not in this test's config, so it stays idle.
    expect((await packs()).packs[0]).toMatchObject({
      enabled: true,
      status: { state: "not configured" },
    });
    expect(host.state.html).toContain("Not configured");

    host.state.warnings = [];
    host.state.nextWarning = undefined;
    send({ command: "sendPack", id: "fake-pack", enabled: true });
    await waitFor(() => host.state.warnings.length > 0, "the send prompt");
    expect(host.state.warnings[0]?.message).toContain(
      "cannot see what the adapter does with a reply",
    );
    expect((await packs()).packs[0]?.sendEnabled).toBe(false);
    host.state.nextWarning = "Allow sending";
    send({ command: "sendPack", id: "fake-pack", enabled: true });
    await waitFor(() => host.state.html.includes("sending on."), "send on");
    expect((await packs()).packs[0]?.sendEnabled).toBe(true);

    send({ command: "disablePack", id: "fake-pack" });
    await waitFor(() => host.state.html.includes("Adapter fake-pack: disabled."), "disabled");
    expect((await packs()).packs[0]).toMatchObject({ enabled: false, sendEnabled: false });

    host.state.nextWarning = "Remove";
    send({ command: "removePack", id: "fake-pack" });
    await waitFor(() => host.state.html.includes("Adapter fake-pack: removed."), "removed");
    expect((await packs()).packs).toEqual([]);
  });

  it("says why when a folder is not an adapter, and installs nothing", async () => {
    host.state.errors = [];
    host.state.nextFolder = mkdtempSync(join(tmpdir(), "mind-host-notpack-"));
    expect(await installAdapterFromFolder()).toBeUndefined();
    expect(host.state.errors[0]).toContain("not an adapter");
    expect((await packs()).packs).toEqual([]);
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

  it("shows a pending move in Map and keeps the email when asked", async () => {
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
    MapPanel.show();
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
  it("shows a new signal in the open Map without a refresh click", async () => {
    MapPanel.show();
    await waitFor(() => host.state.html.includes("to map"), "Map");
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

describe("Map filters", () => {
  it("marks each signal card with its source, sender and subject, and offers the field filters", async () => {
    db.insert(signals)
      .values({
        id: "f-sig",
        adapter: "gmail",
        externalId: "f-1",
        account: "evalacct1",
        sender: "janedoe@example.com",
        recipients: "[]",
        kind: "email",
        subject: 'Security alert for "acct"',
        body: "Body",
        receivedAt: new Date().toISOString(),
        disposition: "escalated",
        dedupeKey: "f-1",
      })
      .run();
    MapPanel.show();
    await waitFor(() => host.state.html.includes("janedoe@example.com"), "Map");
    // The card carries the fields the filters match on; a quote in the subject
    // is escaped inside the attribute.
    expect(host.state.html).toContain('data-f-source="gmail:evalacct1"');
    expect(host.state.html).toContain('data-f-from="janedoe@example.com"');
    expect(host.state.html).toContain('data-f-subject="Security alert');
    expect(host.state.html).toContain("&quot;acct&quot;");
    for (const field of ["source", "from", "subject"]) {
      expect(host.state.html).toContain(`data-fopen="${field}"`);
    }
  });
});

describe("Digest", () => {
  it("narrows filed signals to the picked range, shared with the section pages", async () => {
    const seed = (id: string, daysAgo: number) =>
      db
        .insert(signals)
        .values({
          id,
          adapter: "gmail",
          externalId: id,
          sender: "news@example.test",
          recipients: "[]",
          kind: "email",
          subject: `Newsletter ${id}`,
          body: "Body",
          receivedAt: new Date(Date.now() - daysAgo * 86_400_000).toISOString(),
          disposition: "filed",
          category: "newsletter",
          dedupeKey: id,
        })
        .run();
    seed("rg-old", 20);
    seed("rg-new", 1);

    DigestPanel.show();
    send({ command: "setRange", range: "7d" });
    await waitFor(() => host.state.html.includes("Newsletter rg-new"), "the ranged digest");
    expect(host.state.html).not.toContain("Newsletter rg-old");
    expect(host.state.html).toContain('data-range="7d" class="on"');

    // The selection is shared: a section page opens on the same range.
    DigestSectionPanel.show("filed");
    await waitFor(
      () =>
        host.state.html.includes("Newsletter rg-new") &&
        !host.state.html.includes("Newsletter rg-old"),
      "the filed section on the same range",
    );

    send({ command: "setRange", range: "all" });
    await waitFor(() => host.state.html.includes("Newsletter rg-old"), "back to all");
  });

  it("acknowledges one signal at a time, and leaves the rest", async () => {
    for (const id of ["dg-a", "dg-b"]) {
      db.insert(signals)
        .values({
          id,
          adapter: "gmail",
          externalId: id,
          sender: "news@example.test",
          recipients: "[]",
          kind: "email",
          subject: `Newsletter ${id}`,
          body: "Body",
          receivedAt: new Date().toISOString(),
          disposition: "filed",
          category: "newsletter",
          dedupeKey: id,
        })
        .run();
    }
    DigestPanel.show();
    await waitFor(() => host.state.html.includes("Newsletter dg-a"), "the digest");
    expect(host.state.html).toContain('data-action="ack" data-id="dg-a"');

    send({ command: "ack", id: "dg-a" });
    await waitFor(() => !host.state.html.includes("Newsletter dg-a"), "dg-a gone");
    const row = (id: string) =>
      db
        .select()
        .from(signals)
        .all()
        .find((s) => s.id === id);
    expect(row("dg-a")?.reviewedAt).not.toBeNull();
    expect(row("dg-b")?.reviewedAt).toBeNull();
    expect(host.state.html).toContain("Newsletter dg-b");
  });
});

describe("Removed belongs in the Digest, not the Queue", () => {
  const seedMoved = (id: string, subject: string, hoursAgo: number) => {
    db.insert(signals)
      .values({
        id: `${id}-sig`,
        adapter: "gmail",
        externalId: `gm-${id}`,
        sender: "notifications@github.test",
        recipients: "[]",
        kind: "email",
        subject,
        body: "Body",
        receivedAt: new Date().toISOString(),
        disposition: "promoted",
        reviewedAt: new Date().toISOString(),
        dedupeKey: `message-id:octo/app/pull/${id}@github.com`,
      })
      .run();
    db.insert(actions)
      .values({
        id: `${id}-act`,
        signalId: `${id}-sig`,
        kind: "trash",
        payload: JSON.stringify({ key: "pr:octo/app#9", state: "merged", rule: "pr_closed" }),
        status: "trashed",
        adapter: "gmail",
        sentAt: new Date(Date.now() - hoursAgo * 3_600_000).toISOString(),
      })
      .run();
  };

  it("keeps mail already moved out of the Queue and Map", async () => {
    seedMoved("mv-queue", "Moved away quietly (PR #9)", 1);
    QueuePanel.show();
    send({ command: "refresh" });
    await waitFor(
      () => host.state.html.includes("handled without reaching you today"),
      "the Queue",
    );
    expect(host.state.html).not.toContain("<h2>Removed</h2>");
    expect(host.state.html).not.toContain("Moved away quietly");
    expect(host.state.html).not.toContain('data-action="resolutionRestore"');

    MapPanel.show();
    send({ command: "refresh" });
    await waitFor(() => host.state.html.includes("to map"), "Map");
    expect(host.state.html).not.toContain("Moved away quietly");
    expect(host.state.html).not.toContain('data-action="resolutionRestore"');
  });

  it("lists mail moved in the last day in the Digest, with Restore, and nothing older", async () => {
    seedMoved("mv-fresh", "Fresh move (PR #9)", 2);
    seedMoved("mv-old", "Old move (PR #9)", 30);
    DigestPanel.show();
    await waitFor(() => host.state.html.includes("Fresh move (PR #9)"), "the moved mail");
    expect(host.state.html).toContain("<h2>Removed</h2>");
    expect(host.state.html).toContain("Pull request merged");
    expect(host.state.html).toContain('data-action="restore" data-id="mv-fresh-act"');
    expect(host.state.html).not.toContain("Old move (PR #9)");
    // Moved mail is not "waiting": the Digest is not shown as empty because of it.
    expect(host.state.html).not.toContain("Nothing waiting");
  });

  it("restores a move from the Digest, and it leaves the list", async () => {
    const untrashed: string[] = [];
    registry.register({
      id: "gmail",
      capabilities: { canSend: false, canStream: false, canTrash: true },
      async start() {},
      async stop() {},
      async trash() {},
      async untrash(externalId: string) {
        untrashed.push(externalId);
      },
    });
    try {
      seedMoved("mv-restore", "Restore me (PR #9)", 1);
      DigestPanel.show();
      await waitFor(() => host.state.html.includes("Restore me (PR #9)"), "the moved mail");
      send({ command: "restore", id: "mv-restore-act" });
      await waitFor(() => !host.state.html.includes("Restore me (PR #9)"), "it left the list");
      expect(untrashed).toEqual(["gm-mv-restore"]);
      expect(
        db
          .select()
          .from(actions)
          .all()
          .find((a) => a.id === "mv-restore-act")?.status,
      ).toBe("restored");
    } finally {
      registry.unregister("gmail");
    }
  });
});

describe("goal details: open questions", () => {
  const questionRows = () => db.select().from(goalQuestions).all();
  const seedLinkedSignal = (id: string, goalId: string) =>
    db
      .insert(signals)
      .values({
        id,
        adapter: "jira-fixture",
        externalId: id,
        sender: "owner@example.test",
        recipients: "[]",
        kind: "ticket",
        subject: "Vague ticket",
        body: "Make it better.",
        receivedAt: new Date().toISOString(),
        disposition: "escalated",
        dedupeKey: id,
        thoughtId: goalId,
      })
      .run();

  it("adds one question per line, lets you drop and reopen one, and counts the waiting ones", async () => {
    db.insert(thoughts).values({ id: "q-goal", title: "Clarify it", state: "goal" }).run();
    GoalDetailPanel.show("q-goal", { tab: "questions" });
    await waitFor(() => host.state.html.includes('data-pane="questions"'), "the tab");

    send({ command: "addQuestion", text: "1. Who is the audience?\n- By when?\n\n" });
    await waitFor(() => questionRows().length === 2, "both questions");
    expect(questionRows().map((q) => q.text)).toEqual(["Who is the audience?", "By when?"]);
    await waitFor(() => host.state.html.includes("Open questions (2)"), "the count");

    const first = questionRows()[0]?.id ?? "";
    send({ command: "questionStatus", id: first, status: "dropped" });
    await waitFor(() => questionRows().some((q) => q.status === "dropped"), "dropped");
    send({ command: "questionStatus", id: first, status: "open" });
    await waitFor(() => questionRows().every((q) => q.status === "open"), "reopened");
  });

  it("asks: the questions land in the Queue as one proposed reply and nothing is sent", async () => {
    db.insert(thoughts).values({ id: "ask-goal", title: "Ask about it", state: "goal" }).run();
    seedLinkedSignal("ask-sig", "ask-goal");
    db.insert(goalQuestions)
      .values({
        id: "ask-q",
        thoughtId: "ask-goal",
        text: "What does better mean?",
        status: "open",
      })
      .run();
    GoalDetailPanel.show("ask-goal", { tab: "questions" });
    await waitFor(() => host.state.html.includes("What does better mean?"), "the question");
    expect(host.state.html).toContain('data-action="askQuestions"');
    expect(host.state.html).toContain('<option value="ask-sig">');

    host.state.opened = [];
    send({ command: "askQuestions", text: "ask-sig" });
    // This fixture adapter is not registered, so it cannot send: the text opens to copy.
    await waitFor(() => host.state.opened.length > 0, "the copyable text");
    expect(host.state.opened[0]).toContain("1. What does better mean?");
    expect(
      db
        .select()
        .from(actions)
        .all()
        .filter((a) => a.signalId === "ask-sig"),
    ).toHaveLength(0);
  });

  it("shows the conversation, and lets you take over, resume, and stop it", async () => {
    db.insert(thoughts).values({ id: "cv-goal", title: "Talk it through", state: "goal" }).run();
    db.insert(goalConversations)
      .values({
        id: "cv-1",
        thoughtId: "cv-goal",
        adapter: "gmail",
        threadId: "t-cv",
        counterpart: "owner@example.test",
      })
      .run();
    GoalDetailPanel.show("cv-goal", { tab: "questions" });
    await waitFor(() => host.state.html.includes("Conversation: auto"), "the conversation");
    // Review before send is on by default and the page says so.
    expect(host.state.html).toContain("Review before send is on");

    const state = () =>
      db
        .select()
        .from(goalConversations)
        .all()
        .find((c) => c.id === "cv-1")?.state;
    send({ command: "conversationState", state: "manual" });
    await waitFor(() => state() === "manual", "taken over");
    await waitFor(() => host.state.html.includes("You took it over."), "the reason shown");
    send({ command: "conversationState", state: "auto" });
    await waitFor(() => state() === "auto", "resumed");
    send({ command: "conversationState", state: "stopped" });
    await waitFor(() => state() === "stopped", "stopped");
    // A stopped conversation offers no controls.
    await waitFor(() => host.state.html.includes("Conversation: stopped"), "the stopped state");
    expect(host.state.html).not.toContain('data-state="manual"');
  });

  it("shows model suggestions as suggestions with Accept, apart from your own questions", async () => {
    db.insert(thoughts).values({ id: "sg-goal", title: "Suggest it", state: "goal" }).run();
    db.insert(goalQuestions)
      .values({
        id: "sg-q",
        thoughtId: "sg-goal",
        text: "Which formats?",
        author: "model",
        status: "suggested",
      })
      .run();
    GoalDetailPanel.show("sg-goal", { tab: "questions" });
    await waitFor(() => host.state.html.includes("Which formats?"), "the suggestion");
    expect(host.state.html).toContain("Suggested by the model");
    expect(host.state.html).toContain('data-status="open"');
    send({ command: "questionStatus", id: "sg-q", status: "open" });
    await waitFor(() => questionRows().find((q) => q.id === "sg-q")?.status === "open", "accepted");
  });
});

describe("goal details: signals and deleting", () => {
  const seedSignal = (id: string, goalId: string | null) =>
    db
      .insert(signals)
      .values({
        id,
        adapter: "gmail",
        externalId: id,
        sender: "sender@example.test",
        recipients: "[]",
        kind: "email",
        body: "Body",
        receivedAt: new Date().toISOString(),
        disposition: "escalated",
        dedupeKey: id,
        thoughtId: goalId,
      })
      .run();
  const reviewed = (id: string) =>
    db
      .select()
      .from(signals)
      .all()
      .find((s) => s.id === id)?.reviewedAt;

  it("lists each linked signal with a checkbox, and acknowledges the ones you pick", async () => {
    db.insert(thoughts).values({ id: "bulk-goal", title: "Bulk goal", state: "goal" }).run();
    for (const id of ["bulk-a", "bulk-b", "bulk-c"]) seedSignal(id, "bulk-goal");
    GoalDetailPanel.show("bulk-goal", { tab: "signals" });
    await waitFor(() => host.state.html.includes('data-id="bulk-a"'), "the signals");
    expect(host.state.html.match(/class="sig-pick"/g)).toHaveLength(3);
    expect(host.state.html).toContain("Acknowledge selected");

    send({ command: "ackSignals", ids: ["bulk-a", "bulk-b"] });
    await waitFor(() => reviewed("bulk-a") != null && reviewed("bulk-b") != null, "acknowledged");
    expect(reviewed("bulk-c")).toBeNull();
  });

  it("ignores ids that are not linked to this goal", async () => {
    db.insert(thoughts).values({ id: "scope-goal", title: "Scope goal", state: "goal" }).run();
    seedSignal("scope-in", "scope-goal");
    seedSignal("scope-out", null);
    GoalDetailPanel.show("scope-goal", { tab: "signals" });
    await waitFor(() => host.state.html.includes('data-id="scope-in"'), "the signal");
    send({ command: "ackSignals", ids: ["scope-in", "scope-out"] });
    await waitFor(() => reviewed("scope-in") != null, "acknowledged");
    expect(reviewed("scope-out")).toBeNull();
  });

  const linkedTo = (id: string) =>
    db
      .select()
      .from(signals)
      .all()
      .find((s) => s.id === id)?.thoughtId ?? null;
  const unlinkEvents = () =>
    db
      .select()
      .from(events)
      .all()
      .filter((e) => e.kind === "signal.thought_unlinked");

  it("uses the whole panel width and marks its tabs for assistive technology", async () => {
    db.insert(thoughts).values({ id: "ui-goal", title: "Layout goal", state: "goal" }).run();
    GoalDetailPanel.show("ui-goal");
    await waitFor(() => host.state.html.includes("Layout goal"), "the goal");
    const html = host.state.html;
    expect(html).not.toContain("max-width: 960px");
    expect(html).toMatch(/body \{[^}]*max-width: none/);
    expect(html).toContain('role="tablist"');
    expect(html.match(/role="tab"/g)).toHaveLength(4);
    expect(html.match(/role="tabpanel"/g)).toHaveLength(4);
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain("prefers-reduced-motion");
  });

  it("offers Unlink selected and Move to another goal on the Signals tab", async () => {
    db.insert(thoughts).values({ id: "btn-goal", title: "Button goal", state: "goal" }).run();
    seedSignal("btn-a", "btn-goal");
    GoalDetailPanel.show("btn-goal", { tab: "signals" });
    await waitFor(() => host.state.html.includes('data-id="btn-a"'), "the signal");
    expect(host.state.html).toContain('id="sig-unlink"');
    expect(host.state.html).toContain('id="sig-move"');
    expect(host.state.html).toContain("Unlink selected");
    expect(host.state.html).toContain("Move to another goal");
  });

  it("unlinks the picked signals, leaves the rest, and records each unlink", async () => {
    db.insert(thoughts).values({ id: "un-goal", title: "Unlink goal", state: "goal" }).run();
    for (const id of ["un-a", "un-b", "un-c"]) seedSignal(id, "un-goal");
    GoalDetailPanel.show("un-goal", { tab: "signals" });
    await waitFor(() => host.state.html.includes('data-id="un-a"'), "the signals");

    send({ command: "unlinkSignals", ids: ["un-a", "un-b"] });
    await waitFor(() => linkedTo("un-a") === null && linkedTo("un-b") === null, "unlinked");
    expect(linkedTo("un-c")).toBe("un-goal");
    const recorded = unlinkEvents().map((e) => JSON.parse(e.payload) as Record<string, unknown>);
    expect(recorded.map((p) => p["signalId"]).sort()).toEqual(["un-a", "un-b"]);
    expect(recorded.every((p) => p["previousThoughtId"] === "un-goal")).toBe(true);
    // The signals stay: only the link goes.
    expect(
      db
        .select()
        .from(signals)
        .all()
        .some((s) => s.id === "un-a"),
    ).toBe(true);
    await waitFor(() => !host.state.html.includes('data-id="un-a"'), "the list refreshed");
  });

  it("will not unlink or move a signal that belongs to another goal", async () => {
    db.insert(thoughts)
      .values([
        { id: "own-goal", title: "Own goal", state: "goal" },
        { id: "other-own", title: "Somewhere else", state: "goal" },
      ])
      .run();
    seedSignal("own-in", "own-goal");
    seedSignal("own-elsewhere", "other-own");
    GoalDetailPanel.show("own-goal", { tab: "signals" });
    await waitFor(() => host.state.html.includes('data-id="own-in"'), "the signal");

    send({ command: "unlinkSignals", ids: ["own-in", "own-elsewhere"] });
    await waitFor(() => linkedTo("own-in") === null, "unlinked");
    expect(linkedTo("own-elsewhere")).toBe("other-own");
  });

  it("moves the picked signals to the goal you choose, listing only the other goals", async () => {
    db.insert(thoughts)
      .values([
        { id: "mv-from", title: "Wrong goal", state: "goal" },
        { id: "mv-to", title: "Right goal", state: "goal" },
      ])
      .run();
    for (const id of ["mv-a", "mv-b"]) seedSignal(id, "mv-from");
    GoalDetailPanel.show("mv-from", { tab: "signals" });
    await waitFor(() => host.state.html.includes('data-id="mv-a"'), "the signals");

    host.state.quickPicks = [];
    host.state.nextPick = "Right goal";
    send({ command: "moveSignals", ids: ["mv-a"] });
    await waitFor(() => linkedTo("mv-a") === "mv-to", "moved");
    expect(linkedTo("mv-b")).toBe("mv-from");
    const picks = host.state.quickPicks.at(-1) ?? [];
    expect(picks).toContain("Right goal");
    expect(picks).not.toContain("Wrong goal");
    const moved = db
      .select()
      .from(events)
      .all()
      .filter((e) => e.kind === "signal.thought_linked" && e.payload.includes('"mv-a"'))
      .map((e) => JSON.parse(e.payload) as Record<string, unknown>);
    expect(moved).toHaveLength(1);
    expect(moved[0]).toMatchObject({ thoughtId: "mv-to", previousThoughtId: "mv-from" });
  });

  it("deletes the goal and its sub-goals after confirming, and unlinks the signals", async () => {
    db.insert(thoughts)
      .values([
        { id: "del-top", title: "Made by accident", state: "goal" },
        { id: "del-sub", title: "Its sub-goal", state: "goal", parentId: "del-top" },
      ])
      .run();
    seedSignal("del-sig", "del-sub");
    GoalDetailPanel.show("del-top");
    await waitFor(() => host.state.html.includes("Made by accident"), "the goal");
    host.state.warnings = [];
    host.state.nextWarning = "Delete";
    send({ command: "deleteGoal" });
    await waitFor(
      () =>
        db
          .select()
          .from(thoughts)
          .all()
          .every((t) => t.id !== "del-top"),
      "the goal deleted",
    );
    expect(host.state.warnings[0]?.message).toContain("“Its sub-goal”");
    expect(host.state.warnings[0]?.message).toContain("unlinked");
    expect(
      db
        .select()
        .from(thoughts)
        .all()
        .some((t) => t.id === "del-sub"),
    ).toBe(false);
    const sig = db
      .select()
      .from(signals)
      .all()
      .find((s) => s.id === "del-sig");
    expect(sig).toBeDefined();
    expect(sig?.thoughtId).toBeNull();
  });

  it("keeps the goal when the confirmation is cancelled", async () => {
    db.insert(thoughts).values({ id: "keep-goal", title: "Keep me", state: "goal" }).run();
    GoalDetailPanel.show("keep-goal");
    await waitFor(() => host.state.html.includes("Keep me"), "the goal");
    host.state.warnings = [];
    host.state.nextWarning = undefined;
    send({ command: "deleteGoal" });
    await waitFor(() => host.state.warnings.length > 0, "the confirmation");
    send({ command: "refresh" });
    await waitFor(() => host.state.html.includes("Keep me"), "still there");
    expect(
      db
        .select()
        .from(thoughts)
        .all()
        .some((t) => t.id === "keep-goal"),
    ).toBe(true);
  });

  it("deletes a goal from the Queue after confirming", async () => {
    db.insert(thoughts)
      .values({
        id: "q-del",
        title: "Queue delete me",
        state: "goal",
        focusedAt: new Date().toISOString(),
      })
      .run();
    QueuePanel.show();
    await waitFor(() => host.state.html.includes("Queue delete me"), "the goal");
    expect(host.state.html).toContain('data-action="goalDelete" data-goal="q-del"');
    host.state.nextWarning = "Delete";
    send({ command: "goalDelete", goal: "q-del" });
    await waitFor(
      () =>
        db
          .select()
          .from(thoughts)
          .all()
          .every((t) => t.id !== "q-del"),
      "the goal deleted",
    );
  });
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

  it("bridges the Markdown editor's clipboard through the extension host", async () => {
    db.insert(thoughts).values({ id: "clip-goal", title: "Clip goal", state: "goal" }).run();
    GoalDetailPanel.show("clip-goal");
    await waitFor(() => host.state.html.includes("data-md-field"), "the inline editor");

    // Copy and cut: the page sends the selected text, the host writes it.
    send({ command: "mdClipboard", op: "copy", text: "selected text", requestId: 1 });
    await waitFor(() => host.state.clipboardText === "selected text", "the copied text");
    send({ command: "mdClipboard", op: "cut", text: "cut text", requestId: 2 });
    await waitFor(() => host.state.clipboardText === "cut text", "the cut text");

    // Paste: the host reads the clipboard and answers with the text.
    host.state.clipboardText = "pasted line";
    send({ command: "mdClipboard", op: "paste", requestId: 3 });
    await waitFor(
      () =>
        host.state.posts.some(
          (m) =>
            (m as { type?: string; requestId?: number; text?: string }).type === "mdClipboard" &&
            (m as { requestId?: number }).requestId === 3 &&
            (m as { text?: string }).text === "pasted line",
        ),
      "the paste reply",
    );
    // Copy and cut also get a reply so the page can drop the pending request.
    await waitFor(
      () =>
        host.state.posts.filter((m) => (m as { type?: string }).type === "mdClipboard").length ===
        3,
      "all clipboard replies",
    );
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

describe("calendar", () => {
  it("renders the day-grouped agenda and opens an event's signal", async () => {
    const start = new Date(Date.now() + 3_600_000).toISOString();
    const end = new Date(Date.now() + 7_200_000).toISOString();
    db.insert(signals)
      .values({
        id: "cal-ev-1",
        adapter: "calendar",
        externalId: "calendar:default:primary:evt1",
        threadId: "default:primary",
        sender: "boss@example.com",
        recipients: "[]",
        kind: "event",
        subject: "Vendor sync",
        body: `Event: Vendor sync\nStarts: ${start}\nEnds: ${end}\nLocation: Room 4`,
        receivedAt: new Date().toISOString(),
        dedupeKey: "cal-ev-1",
      })
      .run();

    CalendarPanel.show();
    // Multi-week always contains "an hour from now", whatever day this runs on.
    send({ command: "setRange", range: "multweek" });
    await waitFor(() => host.state.html.includes("Vendor sync"), "the event row");
    expect(host.state.html).toContain("Room 4");
    expect(host.state.html).toContain("no calendar poll yet");

    send({ command: "open", id: "cal-ev-1" });
    await waitFor(() => host.state.commands.includes("mind.signal.open"), "the open command");
  });

  it("says plainly when no calendar adapter has reported", async () => {
    // The shared db still holds the event from the test above; clear events.
    db.delete(signals).where(eq(signals.kind, "event")).run();
    CalendarPanel.show();
    send({ command: "setRange", range: "today" });
    await waitFor(
      () => host.state.html.includes("No calendar adapter has reported yet"),
      "the empty state",
    );
  });
});

describe("goal details: time blocks", () => {
  it("lists, adds, and deletes a planned block on the Details tab", async () => {
    db.insert(thoughts).values({ id: "tb-goal", title: "Billing migration", state: "goal" }).run();
    GoalDetailPanel.show("tb-goal");
    await waitFor(() => host.state.html.includes("Time blocks"), "the section");
    expect(host.state.html).toContain("No time blocked yet.");

    // The form posts datetime-local values; the panel stores UTC ISO.
    send({
      command: "addBlock",
      startsAt: "2026-12-01T09:00",
      endsAt: "2026-12-01T11:00",
      note: "billing migration",
    });
    await waitFor(
      () =>
        db
          .select()
          .from(timeBlocks)
          .all()
          .some((b) => b.thoughtId === "tb-goal" && b.note === "billing migration"),
      "the stored block",
    );
    await waitFor(() => host.state.html.includes("billing migration"), "the listed block");

    const block = db
      .select()
      .from(timeBlocks)
      .all()
      .find((b) => b.thoughtId === "tb-goal");
    send({ command: "deleteBlock", id: block?.id });
    await waitFor(() => db.select().from(timeBlocks).all().length === 0, "the deleted block");
    await waitFor(() => host.state.html.includes("No time blocked yet."), "the empty list");
  });

  it("refuses a block whose end is not after its start", async () => {
    db.insert(thoughts).values({ id: "tb-bad", title: "Bad range", state: "goal" }).run();
    GoalDetailPanel.show("tb-bad");
    await waitFor(() => host.state.html.includes("Time blocks"), "the section");
    const before = host.state.errors.length;

    send({ command: "addBlock", startsAt: "2026-12-01T11:00", endsAt: "2026-12-01T09:00" });
    await waitFor(() => host.state.errors.length > before, "the range error");
    expect(host.state.errors.at(-1)).toContain("end must be after");
    expect(db.select().from(timeBlocks).all()).toHaveLength(0);
  });
});

describe("page script", () => {
  it("compiles: the shared shell's inline script has no syntax error", async () => {
    QueuePanel.show();
    send({ command: "refresh" });
    await waitFor(() => host.state.html.includes("queue-body"), "the Queue");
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
    await waitFor(() => host.state.html.includes("queue-body"), "the Queue");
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
            { at: 0.1, do: "highlight", target: { selector: ".queue-body" }, seconds: 1 },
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
