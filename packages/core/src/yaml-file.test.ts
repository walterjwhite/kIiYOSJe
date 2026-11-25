import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { readYamlFile, writeYamlFile } from "./yaml-file.js";

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mind-yaml-"));
  file = join(dir, "settings.yml");
});

describe("readYamlFile", () => {
  it("reads a YAML mapping, comments and all", () => {
    writeFileSync(file, "# note\nprovider: ollama # local\nretries: 2\n");
    expect(readYamlFile(file)).toEqual({ provider: "ollama", retries: 2 });
  });

  it("reads JSON text too, because JSON is YAML", () => {
    writeFileSync(file, '{"retries": 3}');
    expect(readYamlFile(file)).toEqual({ retries: 3 });
  });

  it("is undefined for a missing file, an empty one, or broken YAML", () => {
    expect(readYamlFile(join(dir, "nope.yml"))).toBeUndefined();
    writeFileSync(file, "");
    expect(readYamlFile(file)).toBeUndefined();
    writeFileSync(file, "a: [1, 2\nb: : :");
    expect(readYamlFile(file)).toBeUndefined();
  });

  it("does not run anything from a tagged value", () => {
    writeFileSync(file, "x: !!js/function 'function () { return 1 }'\ny: 2\n");
    const read = readYamlFile(file) as Record<string, unknown> | undefined;
    expect(typeof read?.["x"]).not.toBe("function");
  });
});

describe("writeYamlFile", () => {
  it("creates a mode 600 file with the values", () => {
    writeYamlFile(file, { provider: "ollama", retries: 2, flag: true, none: null });
    expect(readYamlFile(file)).toEqual({ provider: "ollama", retries: 2, flag: true, none: null });
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(existsSync(`${file}.tmp`)).toBe(false);
  });

  it("keeps comments and keys it does not manage, and changes only what changed", () => {
    writeFileSync(
      file,
      [
        "# How mind reaches its model.",
        "# Switched back to local Ollama.",
        "provider: openai-compatible # was the gateway",
        "classifyModel: qwen3:8b",
        "# my own note about speed",
        "myNote: keep me",
        "",
      ].join("\n"),
    );
    writeYamlFile(file, { provider: "ollama", classifyModel: "qwen3:8b" });
    const text = readFileSync(file, "utf8");
    expect(text).toContain("# How mind reaches its model.");
    expect(text).toContain("# Switched back to local Ollama.");
    expect(text).toContain("# my own note about speed");
    expect(text).toContain("myNote: keep me");
    expect(text).toMatch(/provider: ollama/);
    expect(readYamlFile(file)).toEqual({
      provider: "ollama",
      classifyModel: "qwen3:8b",
      myNote: "keep me",
    });
  });

  it("leaves a value and its comment alone when the new value is the same", () => {
    const original = "retries: 2 # the default\nlist:\n  # first\n  - a\n  - b # second\n";
    writeFileSync(file, original);
    writeYamlFile(file, { retries: 2, list: ["a", "b"] });
    expect(readFileSync(file, "utf8")).toBe(original);
  });

  it("removes a managed key that is now undefined, and keeps the unmanaged ones", () => {
    writeFileSync(file, "provider: ollama\nbaseURL: http://x\ntemperature: 0.2\n");
    writeYamlFile(file, { provider: "ollama", baseURL: undefined }, ["provider", "baseURL"]);
    expect(readYamlFile(file)).toEqual({ provider: "ollama", temperature: 0.2 });
  });

  it("adds a new key after the existing ones", () => {
    writeFileSync(file, "# top\na: 1\n");
    writeYamlFile(file, { a: 1, b: "two" });
    expect(readFileSync(file, "utf8")).toBe("# top\na: 1\nb: two\n");
  });

  it("does not fold a long string over several lines", () => {
    const long = "word ".repeat(60).trim();
    writeYamlFile(file, { text: long });
    expect(readFileSync(file, "utf8").trim().split("\n")).toHaveLength(1);
    expect((readYamlFile(file) as { text: string }).text).toBe(long);
  });

  it("keeps a copy when it has to replace a file that is not valid YAML", () => {
    writeFileSync(file, "a: [1, 2\nb: : :");
    writeYamlFile(file, { a: 1 });
    expect(readYamlFile(file)).toEqual({ a: 1 });
    expect(readFileSync(`${file}.bak`, "utf8")).toBe("a: [1, 2\nb: : :");
    expect(statSync(`${file}.bak`).mode & 0o777).toBe(0o600);
  });

  it("writes an empty mapping as {} rather than nothing", () => {
    writeYamlFile(file, {});
    expect(readYamlFile(file)).toEqual({});
  });
});
