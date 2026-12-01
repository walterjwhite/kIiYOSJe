import { describe, expect, it } from "vitest";
import { DIGEST_RANGES, digestQuery, RANGE_LABEL, setDigestRange } from "../src/digest-range.js";

describe("digest range", () => {
  it("offers the same ranges as Signals", () => {
    expect(DIGEST_RANGES).toEqual(["1h", "4h", "12h", "today", "7d", "30d", "all"]);
    expect(RANGE_LABEL["7d"]).toBe("7 days");
  });

  it("builds the /digest query for the shared selection", () => {
    setDigestRange("7d");
    expect(digestQuery()).toBe("/digest?range=7d");
    setDigestRange("all");
    expect(digestQuery()).toBe("/digest?range=all");
  });
});
