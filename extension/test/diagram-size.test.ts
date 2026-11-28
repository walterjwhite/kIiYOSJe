import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { FLOW_STYLE, FLOW_VIEWBOX_WIDTH } from "../src/flow-script.js";
import { TRACE_SCRIPT, TRACE_STYLE, TRACE_VIEWBOX } from "../src/trace-script.js";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "src");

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

  // A frame that scrolls also scrolls up and down, so anything that pokes out
  // of it (a hover box) makes scrollbars appear. The trace graph is allowed
  // horizontal scroll only, for when many models make the drawing wider than
  // the viewBox; it must never grow a vertical scrollbar.
  it("scrolls the trace graph sideways only and leaves the flow frame alone", () => {
    const wrap = rule(TRACE_STYLE, "#graph-wrap");
    expect(wrap).toContain("overflow-x: auto");
    expect(wrap).toContain("overflow-y: hidden");
    expect(rule(FLOW_STYLE, "#flow-wrap")).not.toContain("overflow");
  });
});

describe("the Model Trace graph has no hover boxes", () => {
  it("draws no tooltip element, style, or handler", () => {
    const panel = readFileSync(join(SRC, "model-trace-panel.ts"), "utf8");
    expect(panel).not.toContain('id="tip"');
    expect(TRACE_STYLE).not.toContain("#tip");
    expect(TRACE_SCRIPT).not.toContain("showTip");
    expect(TRACE_SCRIPT).not.toContain("getElementById('tip')");
  });

  it("still lets you click a node, a line, or a model to filter the calls", () => {
    expect(() => new Function(TRACE_SCRIPT)).not.toThrow();
    expect(TRACE_SCRIPT).toContain("setFilter({ type: 'op'");
    expect(TRACE_SCRIPT).toContain("setFilter({ type: 'model'");
    expect(TRACE_SCRIPT).toContain("setFilter({ type: 'dest'");
  });
});
