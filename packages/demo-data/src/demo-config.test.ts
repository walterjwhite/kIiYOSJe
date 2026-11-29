import { existsSync, mkdirSync, mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const KEYS = ["MIND_CONFIG_DIR", "MIND_AI_CONFIG", "MIND_DATA_DIR"] as const;
const saved = new Map<string, string | undefined>();

function isolate() {
  for (const key of KEYS) {
    saved.set(key, process.env[key]);
    delete process.env[key];
  }
  process.env["MIND_DATA_DIR"] = mkdtempSync(join(tmpdir(), "mind-demo-config-"));
}

async function load() {
  vi.resetModules();
  return import("./demo-config.js");
}

afterEach(() => {
  for (const key of KEYS) {
    const prev = saved.get(key);
    if (prev === undefined) delete process.env[key];
    else process.env[key] = prev;
  }
  saved.clear();
});

describe("useDemoDataDir", () => {
  it("nests the demo data dir under the operator's and is idempotent", async () => {
    isolate();
    const base = process.env["MIND_DATA_DIR"] ?? "";
    const { useDemoDataDir } = await load();
    const dir = useDemoDataDir();
    expect(dir).toBe(join(base, "demo"));
    expect(process.env["MIND_DATA_DIR"]).toBe(dir);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(useDemoDataDir()).toBe(dir);
  });

  it("moves a legacy demo.db into the demo data dir", async () => {
    isolate();
    const base = process.env["MIND_DATA_DIR"] ?? "";
    writeFileSync(join(base, "demo.db"), "old demo");
    const { useDemoDataDir } = await load();
    useDemoDataDir();
    expect(existsSync(join(base, "demo.db"))).toBe(false);
    expect(existsSync(join(base, "demo", "demo.db"))).toBe(true);
  });

  it("carries over the SQLite WAL sidecars with a legacy demo.db", async () => {
    isolate();
    const base = process.env["MIND_DATA_DIR"] ?? "";
    writeFileSync(join(base, "demo.db"), "old demo");
    writeFileSync(join(base, "demo.db-wal"), "wal frames");
    writeFileSync(join(base, "demo.db-shm"), "shm");
    const { useDemoDataDir } = await load();
    useDemoDataDir();
    for (const suffix of ["", "-wal", "-shm"]) {
      expect(existsSync(join(base, `demo.db${suffix}`))).toBe(false);
      expect(existsSync(join(base, "demo", `demo.db${suffix}`))).toBe(true);
    }
  });

  it("does not move orphaned WAL sidecars when no legacy demo.db exists", async () => {
    isolate();
    const base = process.env["MIND_DATA_DIR"] ?? "";
    writeFileSync(join(base, "demo.db-wal"), "orphaned wal");
    const { useDemoDataDir } = await load();
    useDemoDataDir();
    expect(existsSync(join(base, "demo", "demo.db-wal"))).toBe(false);
  });
});

describe("useDemoConfigDir", () => {
  it("points MIND_CONFIG_DIR at a private demo config dir and creates it", async () => {
    isolate();
    const base = process.env["MIND_DATA_DIR"] ?? "";
    const { useDemoConfigDir, demoConfigDir } = await load();
    const dir = useDemoConfigDir();
    expect(dir).toBe(demoConfigDir());
    expect(dir).toBe(join(base, "demo", "config"));
    expect(process.env["MIND_CONFIG_DIR"]).toBe(dir);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
  });

  it("carries over a legacy demo-config dir", async () => {
    isolate();
    const base = process.env["MIND_DATA_DIR"] ?? "";
    mkdirSync(join(base, "demo-config"));
    writeFileSync(join(base, "demo-config", "token"), "demo-token");
    const { useDemoConfigDir, demoConfigDir } = await load();
    useDemoConfigDir();
    expect(existsSync(join(base, "demo-config"))).toBe(false);
    expect(existsSync(join(demoConfigDir(), "token"))).toBe(true);
  });

  it("respects an operator-provided MIND_CONFIG_DIR", async () => {
    isolate();
    const chosen = mkdtempSync(join(tmpdir(), "mind-demo-config-chosen-"));
    process.env["MIND_CONFIG_DIR"] = chosen;
    const { useDemoConfigDir } = await load();
    expect(useDemoConfigDir()).toBe(chosen);
  });
});

describe("useDemoAiConfig", () => {
  it("isolates data and config dirs and seeds the demo ai.yml", async () => {
    isolate();
    const base = process.env["MIND_DATA_DIR"] ?? "";
    const { useDemoAiConfig, useDemoConfigDir, demoAiConfigPath } = await load();
    useDemoAiConfig();
    expect(process.env["MIND_DATA_DIR"]).toBe(join(base, "demo"));
    expect(process.env["MIND_CONFIG_DIR"]).toBe(useDemoConfigDir());
    expect(process.env["MIND_AI_CONFIG"]).toBe(demoAiConfigPath());
    expect(existsSync(demoAiConfigPath())).toBe(true);
  });

  it("carries over a legacy demo-ai.yml", async () => {
    isolate();
    const base = process.env["MIND_DATA_DIR"] ?? "";
    writeFileSync(join(base, "demo-ai.yml"), "provider: custom\n");
    const { useDemoAiConfig, demoAiConfigPath } = await load();
    useDemoAiConfig();
    expect(existsSync(demoAiConfigPath())).toBe(true);
  });
});
