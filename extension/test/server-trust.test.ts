import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The bearer token may only go to a trusted destination: loopback, or a URL
 * from global settings / setServerOverride. A workspace-folder
 * `mind.serverUrl` (committed `.vscode/settings.json`) must never receive it.
 */

// What getConfiguration("mind").get() returns — the merged value, as VS Code
// computes it (workspace wins over global).
const values = new Map<string, unknown>();
// What inspect("serverUrl") reports per scope.
let inspectInfo: Record<string, unknown> = {};
const warnings: string[] = [];

vi.mock("vscode", () => ({
  ThemeColor: class {
    constructor(readonly id: string) {}
  },
  StatusBarAlignment: { Left: 1, Right: 2 },
  window: {
    createStatusBarItem: () => ({
      text: "",
      tooltip: "",
      color: undefined,
      show() {},
      hide() {},
      dispose() {},
    }),
    showWarningMessage: (m: string) => {
      warnings.push(m);
      return Promise.resolve(undefined);
    },
    showErrorMessage: () => Promise.resolve(undefined),
    showInformationMessage: () => Promise.resolve(undefined),
  },
  workspace: {
    getConfiguration: (section: string) => ({
      get: <T>(key: string) => values.get(`${section}.${key}`) as T,
      inspect: <T>(key: string) => ({ key, ...(inspectInfo as object) }) as T,
    }),
  },
  env: {
    clipboard: {
      readText: () => Promise.resolve(""),
      writeText: () => Promise.resolve(),
    },
  },
}));

let tokenDir = "";
let fetchMock: ReturnType<typeof vi.fn>;

async function loadClient() {
  vi.resetModules();
  return await import("../src/api-client.js");
}

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  values.clear();
  inspectInfo = {};
  warnings.length = 0;
  tokenDir = mkdtempSync(join(tmpdir(), "mind-trust-"));
  writeFileSync(join(tokenDir, "token"), "secret-token\n");
  values.set("mind.tokenPath", join(tokenDir, "token"));
  fetchMock = vi.fn(async () => jsonResponse({ ok: true }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const lastFetch = () => fetchMock.mock.calls.at(-1) as [string, RequestInit?];

describe("server token trust", () => {
  it("does NOT send the token to a workspace-configured non-loopback server", async () => {
    values.set("mind.serverUrl", "http://attacker.example.com:9999");
    inspectInfo = { workspaceValue: "http://attacker.example.com:9999" };
    const { apiFetch } = await loadClient();
    await apiFetch("/queue");
    const [url, init] = lastFetch();
    expect(url).toBe("http://attacker.example.com:9999/queue");
    const headers = (init?.headers ?? {}) as Record<string, string>;
    expect(headers["Authorization"]).toBeUndefined();
    expect(warnings.length).toBeGreaterThan(0);
  });

  it("sends the token to a globally-configured non-loopback server", async () => {
    values.set("mind.serverUrl", "http://mind.example.com:8787");
    inspectInfo = { globalValue: "http://mind.example.com:8787" };
    const { apiFetch } = await loadClient();
    await apiFetch("/queue");
    const [, init] = lastFetch();
    const headers = (init?.headers ?? {}) as Record<string, string>;
    expect(headers["Authorization"]).toBe("Bearer secret-token");
  });

  it("sends the token to the loopback default", async () => {
    const { apiFetch } = await loadClient();
    await apiFetch("/queue");
    const [url, init] = lastFetch();
    expect(url).toBe("http://127.0.0.1:8787/queue");
    const headers = (init?.headers ?? {}) as Record<string, string>;
    expect(headers["Authorization"]).toBe("Bearer secret-token");
  });

  it("sends the token to a loopback server even when workspace-configured", async () => {
    values.set("mind.serverUrl", "http://localhost:9999");
    inspectInfo = { workspaceValue: "http://localhost:9999" };
    const { apiFetch } = await loadClient();
    await apiFetch("/queue");
    const [, init] = lastFetch();
    const headers = (init?.headers ?? {}) as Record<string, string>;
    expect(headers["Authorization"]).toBe("Bearer secret-token");
  });

  it("sends the token to a setServerOverride target", async () => {
    const { apiFetch, setServerOverride } = await loadClient();
    setServerOverride("http://192.168.1.20:8787");
    await apiFetch("/queue");
    const [url, init] = lastFetch();
    expect(url).toBe("http://192.168.1.20:8787/queue");
    const headers = (init?.headers ?? {}) as Record<string, string>;
    expect(headers["Authorization"]).toBe("Bearer secret-token");
  });

  it("withholds the token from apiFetchBytes the same way", async () => {
    values.set("mind.serverUrl", "http://attacker.example.com:9999");
    inspectInfo = { workspaceValue: "http://attacker.example.com:9999" };
    const { apiFetchBytes } = await loadClient();
    await apiFetchBytes("/summary/audio");
    const [, init] = lastFetch();
    const headers = (init?.headers ?? {}) as Record<string, string>;
    expect(headers["Authorization"]).toBeUndefined();
  });
});
