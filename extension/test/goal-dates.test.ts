import { describe, expect, it } from "vitest";
import { goalDateIso } from "../src/goal-dates.js";

describe("goalDateIso", () => {
  it("puts a review at the start of the working day and a deadline at its end, local time", () => {
    expect(goalDateIso("reviewAt", "2026-12-01")).toBe(
      new Date(2026, 11, 1, 9, 0, 0).toISOString(),
    );
    expect(goalDateIso("escalateBy", "2026-12-01")).toBe(
      new Date(2026, 11, 1, 17, 0, 0).toISOString(),
    );
  });

  it("clears with null", () => {
    expect(goalDateIso("reviewAt", null)).toBeNull();
  });
});
