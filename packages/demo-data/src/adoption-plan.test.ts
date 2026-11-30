import { describe, expect, it } from "vitest";
import {
  ADOPTION_STAGES,
  WEEK_MS,
  directionsInStage,
  orderDirectionFiles,
  stageAnchor,
  stageId,
  stageSignalTime,
} from "./adoption-plan.js";

describe("directionsInStage", () => {
  it("adopts at least one and at most all of a persona's Directions", () => {
    expect(directionsInStage(4, 0.25)).toBe(1);
    expect(directionsInStage(4, 0.5)).toBe(2);
    expect(directionsInStage(4, 0.75)).toBe(3);
    expect(directionsInStage(3, 0.25)).toBe(1);
    expect(directionsInStage(1, 0.25)).toBe(1);
    expect(directionsInStage(0, 0.5)).toBe(0);
  });

  it("never shrinks as the stages get closer to now", () => {
    for (const total of [1, 2, 3, 4, 7]) {
      const counts = ADOPTION_STAGES.map((s) => directionsInStage(total, s.share));
      expect([...counts].sort((a, b) => a - b)).toEqual(counts);
      expect(counts.at(-1)).toBeLessThanOrEqual(total);
    }
  });
});

describe("stageAnchor", () => {
  it("is Wednesday 09:00 UTC of a week before the current one, whatever the weekday now", () => {
    for (let day = 23; day <= 29; day++) {
      const now = new Date(Date.UTC(2026, 10, day, 15, 30)); // Mon 23 Nov .. Sun 29 Nov 2026
      const anchor = stageAnchor(2, now);
      expect(anchor.getUTCDay()).toBe(3);
      expect(anchor.getUTCHours()).toBe(9);
      expect(anchor.toISOString()).toBe("2026-11-11T09:00:00.000Z");
    }
  });

  it("steps back exactly one week per stage", () => {
    const now = new Date("2026-11-29T12:00:00Z");
    expect(stageAnchor(1, now).getTime() - stageAnchor(2, now).getTime()).toBe(WEEK_MS);
  });

  it("keeps a stage's signals inside one week", () => {
    const anchor = stageAnchor(3, new Date("2026-11-29T12:00:00Z"));
    const last = stageSignalTime(anchor, 5);
    expect(last.getUTCDay()).toBe(3);
  });
});

describe("orderDirectionFiles", () => {
  it("puts the scenario's own order first, then the rest alphabetically", () => {
    const present = ["a.yaml", "ci-alerts.yaml", "oncall.yaml", "z.yaml"];
    const preferred = ["demo/engineer/oncall.yaml", "demo/engineer/ci-alerts.yaml", "demo/x/missing.yaml"];
    expect(orderDirectionFiles(present, preferred)).toEqual([
      "oncall.yaml",
      "ci-alerts.yaml",
      "a.yaml",
      "z.yaml",
    ]);
  });
});

describe("stageId", () => {
  it("marks the copy with its week", () => {
    expect(stageId("sig-1", 3)).toBe("sig-1~w3");
  });
});
