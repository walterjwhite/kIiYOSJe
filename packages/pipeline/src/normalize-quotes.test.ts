import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { evalDataDir } from "./eval/fixtures.js";
import { normalize } from "./normalize.js";

interface QuoteCase {
  id: string;
  note: string;
  raw: string;
  expected: string;
}

const cases = JSON.parse(readFileSync(join(evalDataDir(), "quotes.json"), "utf8")) as QuoteCase[];
const squash = (s: string) => s.replace(/\s+/g, " ").trim();

describe("normalize: quoted replies and signatures", () => {
  it("has real-shaped cases for each mail client and language", () => {
    expect(cases.length).toBeGreaterThanOrEqual(15);
  });

  for (const c of cases) {
    it(`${c.id}: ${c.note}`, () => {
      expect(squash(normalize(c.raw).body)).toBe(squash(c.expected));
    });
  }

  it("never returns an empty body for a message that has text", () => {
    const allQuoted = "> everything here is a quote\n> and so is this line\n";
    const { body } = normalize(allQuoted);
    // Nothing visible is left, so the operator's text must not be silently lost.
    expect(body.length).toBeGreaterThan(0);
  });

  it("keeps a message that is only a forwarded block", () => {
    const raw =
      "---------- Forwarded message ---------\nFrom: Kim <kim@vendor.test>\n\nPlease pay invoice 7.";
    expect(normalize(raw).body).toContain("Please pay invoice 7.");
  });
});
