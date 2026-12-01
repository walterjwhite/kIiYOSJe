/**
 * Render the coverage curve (`GET /metrics/coverage`) as Markdown or SVG, so the
 * number that can fail can be pasted into a README, a write-up, or a pull request.
 *
 * Pure functions: nothing here reads the network or the disk. The shapes are
 * structural copies of `CoverageReport` in `@mind/pipeline`, which the CLI does
 * not depend on.
 */

export interface CoverageBucketLike {
  weekStart: string;
  signals: number;
  absorbed: number;
  /** Part of `absorbed` filed by a digest-posture Direction, not answered. */
  absorbedDigest: number;
  absorbedUnanswered: number;
  absorbRate: number | null;
  thoughts: number;
  ratio: number | null;
  directions: number;
  meetsTarget: boolean;
}

export interface CoverageReportLike {
  weeks: number;
  target: number;
  buckets: CoverageBucketLike[];
  totals: {
    signals: number;
    absorbed: number;
    absorbedDigest: number;
    absorbedUnanswered: number;
    absorbRate: number | null;
    thoughts: number;
    ratio: number | null;
    meetsTarget: boolean;
  };
  /** Present on the API response: signals no authored Direction covered. */
  excludedFallback?: number;
}

export function pct(value: number | null): string {
  return value === null ? "n/a" : `${Math.round(value * 100)}%`;
}

function ratio(value: number | null): string {
  return value === null ? "n/a" : value.toFixed(2);
}

/** Weeks with no signals say nothing; keep them out of the table but say how many. */
function activeBuckets(report: CoverageReportLike): CoverageBucketLike[] {
  return report.buckets.filter((bucket) => bucket.signals > 0);
}

export function coverageMarkdown(report: CoverageReportLike): string {
  const rows = activeBuckets(report);
  const lines: string[] = [];
  lines.push(
    "| Week of | Directions in force | Signals | Absorbed | Digest-filed | Absorb rate | Unanswered | Signals ÷ Thoughts |",
  );
  lines.push("| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const b of rows) {
    lines.push(
      `| ${b.weekStart} | ${b.directions} | ${b.signals} | ${b.absorbed} | ${b.absorbedDigest} | ${pct(b.absorbRate)}${
        b.meetsTarget ? " ✓" : ""
      } | ${b.absorbedUnanswered} | ${ratio(b.ratio)} |`,
    );
  }
  if (rows.length === 0) lines.push("| _no signals in this window_ | | | | | | | |");

  const t = report.totals;
  const quiet = report.buckets.length - rows.length;
  lines.push("");
  lines.push(
    `Absorb rate over the window: **${pct(t.absorbRate)}** (${t.absorbed} of ${t.signals} signals matched by an explicit Direction; target ${pct(report.target)}). ` +
      `Absorbed but unanswered: ${t.absorbedUnanswered}. Signals ÷ Thoughts: ${ratio(t.ratio)}.`,
  );
  lines.push(
    `Of the ${t.absorbed} absorbed, ${t.absorbedDigest} were filed by a digest-posture Direction and never answered; the other ${t.absorbed - t.absorbedDigest} were answered.`,
  );
  if (report.excludedFallback !== undefined) {
    lines.push(
      `${report.excludedFallback} signals matched no authored Direction (the catch-all) and are left out of the rate.`,
    );
  }
  if (quiet > 0) lines.push(`${quiet} week(s) in the window had no signals and are not listed.`);
  return `${lines.join("\n")}\n`;
}

function esc(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * A self-contained SVG: bars are Directions in force, the line is absorb rate,
 * the dashed line is the target. White background so it reads on a dark README.
 * A week with no absorb rate leaves a gap in the line rather than a zero.
 */
export function coverageSvg(report: CoverageReportLike): string {
  const buckets = report.buckets;
  const width = 720;
  const height = 340;
  const left = 56;
  const right = 56;
  const top = 48;
  const bottom = 64;
  const plotW = width - left - right;
  const plotH = height - top - bottom;
  const n = Math.max(buckets.length, 1);
  const slot = plotW / n;
  const maxDirections = Math.max(1, ...buckets.map((b) => b.directions));
  const x = (i: number) => left + slot * i + slot / 2;
  const yRate = (v: number) => top + plotH * (1 - v);
  const yDir = (v: number) => top + plotH * (1 - v / maxDirections);

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Absorb rate by week against Directions in force">`,
  );
  parts.push(`<rect width="${width}" height="${height}" fill="#ffffff"/>`);
  parts.push(
    `<text x="${left}" y="28" font-family="sans-serif" font-size="16" font-weight="600" fill="#111">Absorb rate vs. Directions in force</text>`,
  );

  // Gridlines and the left (rate) axis.
  for (const tick of [0, 0.25, 0.5, 0.75, 1]) {
    const y = yRate(tick);
    parts.push(`<line x1="${left}" y1="${y}" x2="${width - right}" y2="${y}" stroke="#e5e7eb"/>`);
    parts.push(
      `<text x="${left - 8}" y="${y + 4}" text-anchor="end" font-family="sans-serif" font-size="11" fill="#555">${Math.round(tick * 100)}%</text>`,
    );
  }
  // Right (Directions) axis.
  parts.push(
    `<text x="${width - right + 8}" y="${yDir(maxDirections) + 4}" font-family="sans-serif" font-size="11" fill="#555">${maxDirections}</text>`,
  );
  parts.push(
    `<text x="${width - right + 8}" y="${yDir(0) + 4}" font-family="sans-serif" font-size="11" fill="#555">0</text>`,
  );

  // Bars: Directions in force.
  buckets.forEach((b, i) => {
    const barW = Math.min(slot * 0.5, 40);
    const y = yDir(b.directions);
    parts.push(
      `<rect x="${x(i) - barW / 2}" y="${y}" width="${barW}" height="${top + plotH - y}" fill="#c7d2fe"><title>${esc(b.weekStart)}: ${b.directions} Directions in force</title></rect>`,
    );
  });

  // Target.
  const yTarget = yRate(report.target);
  parts.push(
    `<line x1="${left}" y1="${yTarget}" x2="${width - right}" y2="${yTarget}" stroke="#dc2626" stroke-dasharray="6 4"/>`,
  );
  parts.push(
    `<text x="${left + 4}" y="${yTarget - 6}" font-family="sans-serif" font-size="11" fill="#dc2626">target ${Math.round(report.target * 100)}%</text>`,
  );

  // Absorb-rate line, broken at weeks with no rate.
  let path = "";
  let pen = false;
  buckets.forEach((b, i) => {
    if (b.absorbRate === null) {
      pen = false;
      return;
    }
    path += `${pen ? "L" : "M"}${x(i).toFixed(1)} ${yRate(b.absorbRate).toFixed(1)} `;
    pen = true;
  });
  if (path)
    parts.push(`<path d="${path.trim()}" fill="none" stroke="#1d4ed8" stroke-width="2.5"/>`);
  buckets.forEach((b, i) => {
    if (b.absorbRate === null) return;
    parts.push(
      `<circle cx="${x(i).toFixed(1)}" cy="${yRate(b.absorbRate).toFixed(1)}" r="4" fill="#1d4ed8"><title>${esc(b.weekStart)}: ${pct(b.absorbRate)} absorbed (${b.absorbed} of ${b.signals}, ${b.absorbedDigest} digest-filed)</title></circle>`,
    );
  });

  // Week labels: thin out so they never overlap.
  const every = Math.ceil(n / 8);
  buckets.forEach((b, i) => {
    if (i % every !== 0 && i !== n - 1) return;
    parts.push(
      `<text x="${x(i).toFixed(1)}" y="${height - bottom + 18}" text-anchor="middle" font-family="sans-serif" font-size="11" fill="#555">${esc(b.weekStart.slice(5))}</text>`,
    );
  });

  // Legend.
  const ly = height - 16;
  parts.push(`<rect x="${left}" y="${ly - 9}" width="12" height="12" fill="#c7d2fe"/>`);
  parts.push(
    `<text x="${left + 18}" y="${ly + 1}" font-family="sans-serif" font-size="12" fill="#333">Directions in force (right axis)</text>`,
  );
  parts.push(
    `<line x1="${left + 230}" y1="${ly - 3}" x2="${left + 254}" y2="${ly - 3}" stroke="#1d4ed8" stroke-width="2.5"/>`,
  );
  parts.push(
    `<text x="${left + 260}" y="${ly + 1}" font-family="sans-serif" font-size="12" fill="#333">Absorb rate, explicit Directions only (left axis)</text>`,
  );
  parts.push("</svg>");
  return `${parts.join("\n")}\n`;
}
