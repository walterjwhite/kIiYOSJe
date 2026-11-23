import { existsSync, mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { directionsRoot, ensureDirectionsRoot } from "./directions-dir.js";

const saved = {
  dir: process.env["MIND_DIRECTIONS_DIR"],
  config: process.env["MIND_CONFIG_DIR"],
};
afterEach(() => {
  for (const [key, value] of [
    ["MIND_DIRECTIONS_DIR", saved.dir],
    ["MIND_CONFIG_DIR", saved.config],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("directionsRoot", () => {
  it("defaults to directions/ in the operator's config directory, not the repo samples", () => {
    delete process.env["MIND_DIRECTIONS_DIR"];
    process.env["MIND_CONFIG_DIR"] = "/tmp/mind-config-example";
    expect(directionsRoot()).toBe("/tmp/mind-config-example/directions");
  });

  it("uses MIND_DIRECTIONS_DIR when set", () => {
    process.env["MIND_DIRECTIONS_DIR"] = "/tmp/some-directions";
    expect(directionsRoot()).toBe("/tmp/some-directions");
  });
});

describe("ensureDirectionsRoot", () => {
  it("creates an empty, owner-only folder when there is none", () => {
    const dir = join(mkdtempSync(join(tmpdir(), "mind-dirs-")), "directions");
    process.env["MIND_DIRECTIONS_DIR"] = dir;
    expect(ensureDirectionsRoot()).toBe(dir);
    expect(existsSync(dir)).toBe(true);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
  });
});
