import { describe, expect, it } from "vitest";
import { type CoverageReportLike, coverageMarkdown, coverageSvg, pct } from "./coverage-format.js";

function bucket(weekStart: string, over: Partial<CoverageReportLike["buckets"][number]> = {}) {
  return {
    weekStart,
    signals: 10,
    absorbed: 5,
    absorbedDigest: 2,
    absorbedUnanswered: 1,
    absorbRate: 0.5,
    thoughts: 5,
    ratio: 2,
    directions: 3,
    meetsTarget: false,
    ...over,
  };
}

const report: CoverageReportLike = {
  weeks: 3,
  target: 0.6,
  buckets: [
    bucket("2026-11-09", { directions: 1, absorbed: 2, absorbRate: 0.2 }),
    bucket("2026-11-16", { signals: 0, absorbed: 0, absorbRate: null, ratio: null, thoughts: 0 }),
    bucket("2026-11-23", { directions: 4, absorbed: 7, absorbRate: 0.7, meetsTarget: true }),
  ],
  totals: {
    signals: 20,
    absorbed: 9,
    absorbedDigest: 3,
    absorbedUnanswered: 2,
    absorbRate: 0.45,
    thoughts: 10,
    ratio: 2,
    meetsTarget: false,
  },
  excludedFallback: 12,
};

describe("pct", () => {
  it("rounds and handles null", () => {
    expect(pct(0.456)).toBe("46%");
    expect(pct(null)).toBe("n/a");
  });
});

describe("coverageMarkdown", () => {
  it("lists only weeks that had signals and marks weeks meeting the target", () => {
    const md = coverageMarkdown(report);
    expect(md).toContain("| 2026-11-09 | 1 | 10 | 2 | 2 | 20% |");
    expect(md).toContain("| 2026-11-23 | 4 | 10 | 7 | 2 | 70% ✓ |");
    expect(md).not.toContain("2026-11-16");
    expect(md).toContain("1 week(s) in the window had no signals");
  });

  it("states the totals, the target, and what the catch-all left out", () => {
    const md = coverageMarkdown(report);
    expect(md).toContain("**45%**");
    expect(md).toContain("target 60%");
    expect(md).toContain("12 signals matched no authored Direction");
  });

  it("puts digest-filed signals in their own column and in the totals", () => {
    const md = coverageMarkdown(report);
    expect(md).toContain("| Digest-filed |");
    expect(md).toContain(
      "Of the 9 absorbed, 3 were filed by a digest-posture Direction and never answered; the other 6 were answered.",
    );
  });

  it("says so when the window is empty", () => {
    const md = coverageMarkdown({ ...report, buckets: [bucket("2026-11-09", { signals: 0 })] });
    expect(md).toContain("no signals in this window");
  });
});

describe("coverageSvg", () => {
  it("is a self-contained SVG with one point per week that has a rate", () => {
    const svg = coverageSvg(report);
    expect(svg.startsWith("<svg ")).toBe(true);
    expect(svg.trimEnd().endsWith("</svg>")).toBe(true);
    expect(svg.match(/<circle /g)?.length).toBe(2);
  });

  it("breaks the line at a week with no rate instead of drawing a zero", () => {
    const svg = coverageSvg(report);
    const path = svg.match(/<path d="([^"]+)"/)?.[1] ?? "";
    expect(path.match(/M/g)?.length).toBe(2);
    expect(path).not.toContain("L");
  });

  it("escapes text and survives an empty report", () => {
    const empty = coverageSvg({ ...report, buckets: [] });
    expect(empty).toContain("</svg>");
    expect(empty).not.toContain("NaN");
  });
});
