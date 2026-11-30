import { describe, expect, it } from "vitest";
import {
  hitTarget,
  type SearchGroup,
  type SearchHit,
  searchResultsHtml,
} from "../src/search-view.js";

const hit = (id: string, over: Partial<SearchHit> = {}): SearchHit => ({
  id,
  title: `Title ${id}`,
  snippet: `Snippet for ${id}`,
  at: "2026-03-10T09:00:00.000Z",
  ...over,
});
const group = (type: string, hits: SearchHit[]): SearchGroup => ({ type, hits });

describe("hitTarget", () => {
  it("opens signals and goals directly, navigates the rest to their screen", () => {
    expect(hitTarget("signal", "s1")).toEqual({ command: "mind.signal.open", args: ["s1"] });
    expect(hitTarget("goal", "g1")).toEqual({ command: "mind.goal.open", args: ["g1"] });
    expect(hitTarget("direction", "d1")).toEqual({ command: "mind.directions", args: [] });
    expect(hitTarget("question", "q1")).toEqual({ command: "mind.queue", args: [] });
    expect(hitTarget("action", "a1")).toEqual({ command: "mind.queue", args: [] });
    expect(hitTarget("note", "n1")).toEqual({ command: "mind.journal", args: [] });
  });
});

describe("searchResultsHtml", () => {
  it("renders nothing for no groups", () => {
    expect(searchResultsHtml([])).toBe("");
  });

  it("renders each group under its label, in the order given", () => {
    const html = searchResultsHtml([group("goal", [hit("g1")]), group("signal", [hit("s1")])]);
    expect(html.indexOf("Goals")).toBeLessThan(html.indexOf("Signals"));
    expect(html).toContain("Title g1");
    expect(html).toContain("Title s1");
  });

  it("marks matched terms and escapes the rest of the snippet", () => {
    const html = searchResultsHtml([
      group("signal", [
        hit("s1", { snippet: "a <mark>deploy</mark> of <script>alert(1)</script>" }),
      ]),
    ]);
    expect(html).toContain("<mark>deploy</mark>");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("carries the entity type and id on each hit for the open action", () => {
    const html = searchResultsHtml([group("signal", [hit("s1")])]);
    expect(html).toContain('data-action="open"');
    expect(html).toContain('data-type="signal"');
    expect(html).toContain('data-id="s1"');
  });
});
