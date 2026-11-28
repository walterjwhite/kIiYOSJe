import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { FLOW_STYLE, FLOW_VIEWBOX_WIDTH } from "../src/flow-script.js";
import { TRACE_SCRIPT, TRACE_STYLE } from "../src/trace-script.js";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "src");

/** The rule block for a selector, e.g. "#graph-wrap". */
function rule(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`);
  expect(start, `${selector} rule`).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf("}", start));
}

describe("diagrams are drawn at their own size", () => {
  // The Analytics flow stays capped at its viewBox width: stretching it would
  // make its labels huge. Model Trace's frame may span the panel, but the SVG
  // keeps its drawn pixel size so nothing is scaled up or down; the frame
  // scrolls sideways only when the drawing is wider than the panel.
  it("keeps the Analytics flow diagram from growing past its viewBox", () => {
    expect(rule(FLOW_STYLE, "#flow-wrap")).toContain(`max-width: ${FLOW_VIEWBOX_WIDTH}px`);
  });

  it("lets the Model Trace frame use the panel width without scaling the graph", () => {
    expect(rule(TRACE_STYLE, "#graph-wrap")).not.toContain("max-width");
    expect(TRACE_SCRIPT).toContain("graph.style.width = graphW + 'px'");
    expect(TRACE_SCRIPT).not.toContain("graph.style.minWidth");
  });

  // A frame that scrolls also scrolls up and down, so anything that pokes out
  // of it (a hover box) makes scrollbars appear. The trace graph is allowed
  // horizontal scroll only, for when many models make the drawing wider than
  // the panel; it must never grow a vertical scrollbar.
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
