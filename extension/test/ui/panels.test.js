/**
 * Runs inside the VS Code extension host. Exercises the parts unit tests
 * cannot reach: real command registration, webview panel creation, and the
 * async load/render path of every section panel.
 */
const assert = require("node:assert");
const vscode = require("vscode");

const EXT_ID = "mind-local.mind-vscode";

// Command -> expected WebviewPanel.viewType (see each panel's super() call).
const PANELS = {
  "mind.queue": "mind.queue",
  "mind.signals": "mind.signals",
  "mind.directions": "mind.directions",
  "mind.learnings": "mind.learnings",
  "mind.analytics": "mind.analytics",
  "mind.digest": "mind.digest",
  "mind.journal": "mind.journal",
  "mind.systemEvents": "mind.systemEvents",
  "mind.modelTrace": "mind.modelTrace",
  "mind.devices": "mind.devices",
  "mind.settings": "mind.settings",
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function webviewTabs() {
  const tabs = [];
  for (const group of vscode.window.tabGroups.all) {
    for (const tab of group.tabs) {
      const viewType = tab.input?.viewType;
      // Editor tabs for WebviewPanels expose viewType prefixed with
      // "mainThreadWebview-" (e.g. "mainThreadWebview-mind.queue").
      if (typeof viewType === "string" && viewType.startsWith("mainThreadWebview-")) {
        tabs.push(tab);
      }
    }
  }
  return tabs;
}

function normalizedViewType(tab) {
  return tab.input.viewType.replace(/^mainThreadWebview-/, "");
}

function dumpTabs() {
  const lines = [];
  for (const group of vscode.window.tabGroups.all) {
    for (const tab of group.tabs) {
      const input = tab.input;
      lines.push(
        `  [${group.viewColumn}] label=${JSON.stringify(tab.label)} ` +
          `input=${input?.constructor?.name} viewType=${input?.viewType ?? "-"} ` +
          `isDirty=${tab.isDirty} isActive=${tab.isActive}`,
      );
    }
  }
  return lines.length ? lines.join("\n") : "  (no tabs)";
}

async function waitForTab(viewType, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const tab = webviewTabs().find((t) => normalizedViewType(t) === viewType);
    if (tab) return tab;
    await sleep(100);
  }
  return undefined;
}

describe("mind extension UI", () => {
  it("extension activates", async () => {
    const ext = vscode.extensions.getExtension(EXT_ID);
    assert.ok(ext, `extension ${EXT_ID} not found`);
    if (!ext.isActive) await ext.activate();
    assert.strictEqual(ext.isActive, true, "extension did not activate");
  });

  it("contributes every panel command", async () => {
    const commands = await vscode.commands.getCommands(true);
    for (const command of Object.keys(PANELS)) {
      assert.ok(commands.includes(command), `command ${command} not registered`);
    }
  });

  const only = process.env.MIND_UI_TEST_ONLY;
  for (const [command, viewType] of Object.entries(PANELS)) {
    if (only && command !== only) continue;
    it(`${command} opens its panel and survives async load`, async () => {
      await vscode.commands.executeCommand(command);
      const tab = await waitForTab(viewType);
      assert.ok(tab, `no webview tab with viewType ${viewType} appeared. Tabs:\n${dumpTabs()}`);
      // Panels load asynchronously (api-client fetch); with no mind server
      // running they render an error/empty state. Give load() time to settle,
      // then confirm the tab is still open — a render crash disposes it.
      await sleep(1500);
      assert.ok(
        webviewTabs().some((t) => normalizedViewType(t) === viewType),
        `panel ${viewType} disappeared after load (possible render crash)`,
      );
    });
  }
});
