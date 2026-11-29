import { describe, expect, it } from "vitest";
import { seedOutcomeNote } from "./outcome-note.js";
import type { ReplayResult } from "./replay.js";

function result(overrides: Partial<ReplayResult>): ReplayResult {
  return {
    personaId: "engineer",
    signalsIngested: 10,
    historicalResolved: { sent: 4, discarded: 1 },
    liveLeftProposed: 0,
    learningProposals: 0,
    ...overrides,
  };
}

describe("seedOutcomeNote", () => {
  it("states that outcomes vary with the model and does not promise fixed results", () => {
    const note = seedOutcomeNote([result({ liveLeftProposed: 3 })]);
    expect(note).toMatch(/vary|differ|probabilistic/i);
    expect(note).not.toMatch(/are real proposed actions waiting for you/);
  });

  it("reports this run's proposed count when there are some", () => {
    const note = seedOutcomeNote([
      result({ personaId: "engineer", liveLeftProposed: 2 }),
      result({ personaId: "pm", liveLeftProposed: 1 }),
    ]);
    expect(note).toContain("3");
  });

  it("says what to look for instead when no live actions were proposed", () => {
    const note = seedOutcomeNote([result({ liveLeftProposed: 0 })]);
    expect(note).toMatch(/near zero|no live proposed/i);
    expect(note).toContain("demo:summary");
  });
});
