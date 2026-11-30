import { describe, expect, it } from "vitest";
import { blockInputToIso, blockRangeError, formatBlockRange } from "../src/time-blocks.js";

describe("blockInputToIso", () => {
  it("reads a datetime-local value as local time and returns UTC ISO", () => {
    const iso = blockInputToIso("2026-12-01T09:30");
    expect(iso).not.toBeNull();
    // Round-trips back to the same local wall time.
    const d = new Date(iso as string);
    expect(d.getFullYear()).toBe(2026);
    expect(d.getMonth()).toBe(11);
    expect(d.getDate()).toBe(1);
    expect(d.getHours()).toBe(9);
    expect(d.getMinutes()).toBe(30);
  });

  it("accepts seconds and rejects anything that is not a real local datetime", () => {
    expect(blockInputToIso("2026-12-01T09:30:15")).not.toBeNull();
    for (const bad of [
      "",
      "tomorrow",
      "2026-12-01",
      "2026-13-01T09:00",
      "2026-12-32T09:00",
      "2026-12-01T25:00",
    ]) {
      expect(blockInputToIso(bad)).toBeNull();
    }
  });
});

describe("blockRangeError", () => {
  it("requires a parseable start and end with the end strictly after the start", () => {
    expect(blockRangeError("2026-12-01T09:00:00.000Z", "2026-12-01T11:00:00.000Z")).toBeUndefined();
    expect(blockRangeError("2026-12-01T11:00:00.000Z", "2026-12-01T09:00:00.000Z")).toBeTruthy();
    expect(blockRangeError("2026-12-01T09:00:00.000Z", "2026-12-01T09:00:00.000Z")).toBeTruthy();
    expect(blockRangeError("nope", "2026-12-01T11:00:00.000Z")).toBeTruthy();
  });
});

describe("formatBlockRange", () => {
  it("writes a same-day block as date plus a clock-time range", () => {
    // 14:00–16:00 UTC is the same local day in every zone west of UTC+14… use
    // UTC explicitly so the expectation is zone-free.
    const text = formatBlockRange("2026-12-01T14:00:00.000Z", "2026-12-01T16:00:00.000Z", "UTC");
    expect(text).toMatch(
      /^2026\/12\/01 \d{2}:\d{2}:\d{2} [AP]M \w+ – \d{2}:\d{2}:\d{2} [AP]M \w+$/,
    );
    expect(text).toContain("02:00:00 PM");
    expect(text).toContain("04:00:00 PM");
  });

  it("writes a block crossing local midnight with both full stamps", () => {
    const text = formatBlockRange("2026-12-01T23:00:00.000Z", "2026-12-02T01:00:00.000Z", "UTC");
    expect(text).toContain("2026/12/01");
    expect(text).toContain("2026/12/02");
    expect(text).toContain(" – ");
  });

  it("passes unreadable times through rather than hiding them", () => {
    // formatTimestamp's contract: text that is not a date comes back as it came.
    expect(formatBlockRange("nope", "2026-12-01T16:00:00.000Z")).toContain("nope");
  });
});
