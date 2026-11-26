import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

process.env["MIND_CONFIG_DIR"] = mkdtempSync(join(tmpdir(), "mind-token-config-"));
process.env["MIND_DATA_DIR"] = mkdtempSync(join(tmpdir(), "mind-token-data-"));

const { tokenFor, underTest } = await import("./auth.js");

describe("MIND_TEST_TOKEN", () => {
  const real = tokenFor({});

  it("is the operator's own token when nothing is pinned", () => {
    expect(real.length).toBeGreaterThan(20);
  });

  it("pins the token under the test runner", () => {
    expect(tokenFor({ MIND_TEST_TOKEN: "pinned", VITEST: "true" })).toBe("pinned");
    expect(tokenFor({ MIND_TEST_TOKEN: "pinned", NODE_ENV: "test" })).toBe("pinned");
  });

  it("is ignored everywhere else, so a stray value cannot replace the real token", () => {
    expect(tokenFor({ MIND_TEST_TOKEN: "pinned" })).toBe(real);
    expect(tokenFor({ MIND_TEST_TOKEN: "pinned", NODE_ENV: "production" })).toBe(real);
    expect(tokenFor({ MIND_TEST_TOKEN: "pinned", NODE_ENV: "development" })).toBe(real);
  });

  it("ignores an empty value even under test", () => {
    expect(tokenFor({ MIND_TEST_TOKEN: "", VITEST: "true" })).toBe(real);
  });

  it("recognizes the test runner by either variable", () => {
    expect(underTest({ NODE_ENV: "test" })).toBe(true);
    expect(underTest({ VITEST: "true" })).toBe(true);
    expect(underTest({})).toBe(false);
  });
});
