import { describe, expect, it } from "vitest";
import { TRACE_SCRIPT, TRACE_STYLE } from "../src/trace-script.js";

describe("Model Trace live signal labels", () => {
  it("names the signal behind a call in flight on the graph", () => {
    expect(TRACE_SCRIPT).toContain("function liveSignal");
    expect(TRACE_SCRIPT).toContain("drawLiveLabels(stepX)");
    expect(TRACE_SCRIPT).toContain("who(r.signalId)");
    expect(TRACE_SCRIPT).toContain("signal being processed");
  });

  it("styles the live signal labels", () => {
    expect(TRACE_STYLE).toContain(".live-tag");
  });
});
