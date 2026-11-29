import { existsSync, mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  demoAiConfigPath,
  demoConfigDir,
  useDemoAiConfig,
  useDemoConfigDir,
} from "./demo-config.js";

const KEYS = ["MIND_CONFIG_DIR", "MIND_AI_CONFIG", "MIND_DATA_DIR"] as const;
const saved = new Map<string, string | undefined>();

function isolate() {
  for (const key of KEYS) {
    saved.set(key, process.env[key]);
    delete process.env[key];
  }
  process.env["MIND_DATA_DIR"] = mkdtempSync(join(tmpdir(), "mind-demo-config-"));
}

afterEach(() => {
  for (const key of KEYS) {
    const prev = saved.get(key);
    if (prev === undefined) delete process.env[key];
    else process.env[key] = prev;
  }
  saved.clear();
});

describe("useDemoConfigDir", () => {
  it("points MIND_CONFIG_DIR at a private demo config dir and creates it", () => {
    isolate();
    const dir = useDemoConfigDir();
    expect(dir).toBe(demoConfigDir());
    expect(dir).toBe(join(process.env["MIND_DATA_DIR"] ?? "", "demo-config"));
    expect(process.env["MIND_CONFIG_DIR"]).toBe(dir);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
  });

  it("respects an operator-provided MIND_CONFIG_DIR", () => {
    isolate();
    const chosen = mkdtempSync(join(tmpdir(), "mind-demo-config-chosen-"));
    process.env["MIND_CONFIG_DIR"] = chosen;
    expect(useDemoConfigDir()).toBe(chosen);
  });
});

describe("useDemoAiConfig", () => {
  it("also isolates MIND_CONFIG_DIR so the demo never reads real config", () => {
    isolate();
    useDemoAiConfig();
    expect(process.env["MIND_CONFIG_DIR"]).toBe(demoConfigDir());
    expect(process.env["MIND_AI_CONFIG"]).toBe(demoAiConfigPath());
    expect(existsSync(demoAiConfigPath())).toBe(true);
  });
});
