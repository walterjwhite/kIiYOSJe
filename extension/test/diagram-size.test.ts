import { describe, expect, it } from "vitest";
import { FLOW_STYLE, FLOW_VIEWBOX_WIDTH } from "../src/flow-script.js";
import { TRACE_STYLE, TRACE_VIEWBOX } from "../src/trace-script.js";

/** The rule block for a selector, e.g. "#graph-wrap". */
function rule(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`);
  expect(start, `${selector} rule`).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf("}", start));
}

describe("diagrams are drawn at their own size", () => {
  // Their text is sized in viewBox units, so stretching the picture to a wide
  // panel makes 13 px labels look like 30 px. The frame stops at the viewBox
  // width, which is 1:1, and shrinks only when the panel is narrower.
  it("keeps the Model Trace graph from growing past its viewBox", () => {
    expect(rule(TRACE_STYLE, "#graph-wrap")).toContain(`max-width: ${TRACE_VIEWBOX.width}px`);
  });

  it("keeps the Analytics flow diagram from growing past its viewBox", () => {
    expect(rule(FLOW_STYLE, "#flow-wrap")).toContain(`max-width: ${FLOW_VIEWBOX_WIDTH}px`);
  });

  it("lets a narrow panel scroll the graph sideways instead of shrinking its text", () => {
    expect(rule(TRACE_STYLE, "#graph-wrap")).toContain("overflow-x: auto");
    expect(rule(TRACE_STYLE, "#graph")).toMatch(/min-width: \d+px/);
    expect(rule(FLOW_STYLE, "#flow-wrap")).toContain("overflow-x: auto");
    expect(rule(FLOW_STYLE, "#flow")).toMatch(/min-width: \d+px/);
  });
});
