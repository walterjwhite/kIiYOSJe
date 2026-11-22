import { describe, expect, it } from "vitest";
import { type FilingInput, shouldFile } from "./triage.js";

const base: FilingInput = {
  category: "newsletter",
  confidence: 0.92,
  signalKind: "information",
  hasCommitment: false,
  hasDeadline: false,
  matchedAuthoredDirection: false,
  isCalendarEvent: false,
  held: false,
  settings: { filingEnabled: true, filingConfidence: 0.85 },
};

describe("shouldFile", () => {
  it("files a confident newsletter that needs nothing", () => {
    expect(shouldFile(base)).toEqual({ file: true, category: "newsletter" });
  });

  it("files adverts and news the same way", () => {
    expect(shouldFile({ ...base, category: "advert" }).file).toBe(true);
    expect(shouldFile({ ...base, category: "news", signalKind: "other" }).file).toBe(true);
  });

  it("never files an action, a meeting, or an uncategorised message", () => {
    for (const category of ["action", "meeting", "other"] as const) {
      expect(shouldFile({ ...base, category }).file).toBe(false);
    }
  });

  it("does not file below the confidence the operator set", () => {
    expect(shouldFile({ ...base, confidence: 0.84 })).toMatchObject({
      file: false,
      why: "low confidence",
    });
    expect(shouldFile({ ...base, confidence: 0.85 }).file).toBe(true);
    expect(
      shouldFile({
        ...base,
        confidence: 0.9,
        settings: { filingEnabled: true, filingConfidence: 0.95 },
      }).file,
    ).toBe(false);
  });

  it("does not file a message that asks something, assigns something, or thanks you", () => {
    for (const signalKind of ["question", "task", "acknowledgement", "event"] as const) {
      expect(shouldFile({ ...base, signalKind }).file).toBe(false);
    }
  });

  it("does not file a message with a commitment or a deadline, however it is labelled", () => {
    expect(shouldFile({ ...base, hasCommitment: true }).file).toBe(false);
    expect(shouldFile({ ...base, hasDeadline: true }).file).toBe(false);
  });

  it("leaves a message to the operator's own Direction when one matched", () => {
    expect(shouldFile({ ...base, matchedAuthoredDirection: true })).toMatchObject({
      file: false,
      why: "an authored Direction matched",
    });
  });

  it("does not file a calendar event, or a message held for a topic or injection", () => {
    expect(shouldFile({ ...base, isCalendarEvent: true }).file).toBe(false);
    expect(shouldFile({ ...base, held: true }).file).toBe(false);
  });

  it("files nothing when the operator turned filing off", () => {
    expect(
      shouldFile({ ...base, settings: { filingEnabled: false, filingConfidence: 0.85 } }),
    ).toMatchObject({
      file: false,
      why: "filing is off",
    });
  });
});
