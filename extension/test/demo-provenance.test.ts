import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  auditSources,
  formatAge,
  readProvenance,
  recordProvenance,
} from "../../scripts/demo-video/lib/provenance.mjs";

const dirs: string[] = [];
const tmp = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "provenance-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const NOW = Date.parse("2026-11-30T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW - n * 86_400_000).toISOString();

describe("auditSources", () => {
  const video = (id: string) => ({ id, file: `/frames/masked/${id}.mp4`, kind: "video" });
  const image = (id: string) => ({ id, file: `/frames/masked/${id}.png`, kind: "image" });

  it("flags every video in a sample run, whatever its provenance", () => {
    const problems = auditSources([video("02-queue"), video("03-link")], {}, { expect: "sample" });
    expect(problems).toHaveLength(2);
    expect(problems.every((p) => p.severity === "error")).toBe(true);
  });

  it("names a --real recording and an unprovenanced clip differently", () => {
    const provenance = {
      "02-queue.mp4": { mode: "real", at: daysAgo(3) },
    };
    const problems = auditSources([video("02-queue"), video("03-link")], provenance, {
      expect: "sample",
      now: NOW,
    });
    expect(problems.map((p) => p.reason)).toEqual([
      "real-mode recording",
      "video with no provenance record",
    ]);
    expect(problems[0]?.age).toBe("3d");
  });

  it("accepts real-provenance video in a --real run and warns on the rest", () => {
    const provenance = {
      "02-queue.mp4": { mode: "real", at: daysAgo(1) },
      "03-link.mp4": { mode: "sample", at: daysAgo(2) },
    };
    const problems = auditSources(
      [video("02-queue"), video("03-link"), video("04-focus")],
      provenance,
      {
        expect: "real",
      },
    );
    expect(problems.map((p) => [p.id, p.severity])).toEqual([
      ["03-link", "warn"],
      ["04-focus", "warn"],
    ]);
  });

  it("never flags stills, in either mode", () => {
    expect(auditSources([image("01-title")], {}, { expect: "sample" })).toEqual([]);
    expect(auditSources([image("01-title")], {}, { expect: "real" })).toEqual([]);
  });

  it("does not gate when no mode is expected", () => {
    const provenance = { "02-queue.mp4": { mode: "real", at: daysAgo(9) } };
    expect(auditSources([video("02-queue")], provenance, {})).toEqual([]);
    expect(auditSources([video("02-queue")], provenance, { expect: null })).toEqual([]);
  });
});

describe("readProvenance / recordProvenance", () => {
  it("returns an empty map for a missing or corrupt file", () => {
    const dir = tmp();
    expect(readProvenance(dir)).toEqual({});
    writeFileSync(path.join(dir, ".provenance.json"), "not json");
    expect(readProvenance(dir)).toEqual({});
  });

  it("round-trips entries and merges later records", () => {
    const dir = tmp();
    recordProvenance(dir, "real", ["02-queue.mp4"], new Date("2026-11-20T00:00:00Z"));
    recordProvenance(dir, "sample", ["01-title.png"], new Date("2026-11-21T00:00:00Z"));
    const map = readProvenance(dir);
    expect(map["02-queue.mp4"]).toEqual({ mode: "real", at: "2026-11-20T00:00:00.000Z" });
    expect(map["01-title.png"]).toEqual({ mode: "sample", at: "2026-11-21T00:00:00.000Z" });
    const raw = JSON.parse(readFileSync(path.join(dir, ".provenance.json"), "utf8"));
    expect(raw.version).toBe(1);
  });
});

describe("formatAge", () => {
  it("renders minutes, hours and days", () => {
    expect(formatAge(new Date(NOW - 30_000).toISOString(), NOW)).toBe("just now");
    expect(formatAge(new Date(NOW - 5 * 60_000).toISOString(), NOW)).toBe("5m");
    expect(formatAge(new Date(NOW - 3 * 3_600_000).toISOString(), NOW)).toBe("3h");
    expect(formatAge(new Date(NOW - 12 * 86_400_000).toISOString(), NOW)).toBe("12d");
    expect(formatAge("not a date", NOW)).toBe("unknown age");
  });
});
