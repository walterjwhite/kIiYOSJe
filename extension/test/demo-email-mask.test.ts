import { describe, expect, it } from "vitest";
import {
  emailBoxes,
  enableFor,
  isFictitiousAddress,
  looksLikeEmail,
  mergeTimed,
  splitByShot,
} from "../../scripts/demo-video/lib/email-mask.mjs";

const HEADER =
  "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext";
const word = (left: number, top: number, width: number, height: number, text: string) =>
  `5\t1\t1\t1\t1\t1\t${left}\t${top}\t${width}\t${height}\t91.5\t${text}`;
const tsv = (...rows: string[]) => [HEADER, ...rows].join("\n");

describe("looksLikeEmail", () => {
  it("matches whole addresses and OCR fragments around an @", () => {
    expect(looksLikeEmail("someone@example.test")).toBe(true);
    expect(looksLikeEmail("(someone@example.test),")).toBe(true);
    // Tesseract often splits the domain off: the local part is still blurred.
    expect(looksLikeEmail("someone@example")).toBe(true);
    expect(looksLikeEmail("<someone@")).toBe(true);
  });

  it("leaves ordinary words, handles, and times alone", () => {
    expect(looksLikeEmail("received")).toBe(false);
    expect(looksLikeEmail("@0s")).toBe(false);
    expect(looksLikeEmail("@")).toBe(false);
    expect(looksLikeEmail("")).toBe(false);
  });
});

describe("emailBoxes", () => {
  it("returns a padded box for each address-like word", () => {
    const boxes = emailBoxes(
      tsv(word(1627, 18, 198, 20, "someone@example.test"), word(1627, 41, 90, 20, "received")),
      { pad: 6 },
    );
    expect(boxes).toEqual([{ x: 1621, y: 12, w: 210, h: 32 }]);
  });

  it("joins a domain fragment on the same line into the box", () => {
    const boxes = emailBoxes(
      tsv(word(100, 50, 80, 20, "someone@example"), word(182, 50, 40, 20, ".test")),
      { pad: 0 },
    );
    expect(boxes).toEqual([{ x: 100, y: 50, w: 122, h: 20 }]);
  });

  it("clamps to the frame and ignores non-word rows and bad numbers", () => {
    const rows = tsv(
      "4\t1\t1\t1\t1\t0\t0\t0\t1920\t30\t-1\t",
      word(2, 2, 100, 20, "a@b.test"),
      word(1900, 1070, 50, 20, "c@d.test"),
      "5\t1\t1\t1\t1\t1\tx\t0\t10\t10\t90\te@f.test",
    );
    const boxes = emailBoxes(rows, { pad: 6, width: 1920, height: 1080 });
    expect(boxes).toEqual([
      { x: 0, y: 0, w: 108, h: 28 },
      { x: 1894, y: 1064, w: 26, h: 16 },
    ]);
  });

  it("finds nothing in a frame without addresses", () => {
    expect(emailBoxes(tsv(word(0, 0, 10, 10, "Queue")))).toEqual([]);
    expect(emailBoxes("")).toEqual([]);
  });

  it("skips fictitious example.test addresses when asked", () => {
    const rows = tsv(
      word(100, 50, 80, 20, "dana@example"),
      word(182, 50, 40, 20, "test"),
      word(100, 90, 120, 20, "real@corp.io"),
    );
    const skip = isFictitiousAddress;
    expect(emailBoxes(rows, { pad: 0, skip })).toEqual([{ x: 100, y: 90, w: 120, h: 20 }]);
    // Without the skip every address-like word is boxed, fictitious or not.
    expect(emailBoxes(rows, { pad: 0 })).toHaveLength(2);
  });
});

describe("isFictitiousAddress", () => {
  it("matches reserved example.test addresses, whole or split by OCR", () => {
    expect(isFictitiousAddress("someone@example.test")).toBe(true);
    expect(isFictitiousAddress("weekly@newsletter.example.test")).toBe(true);
    // Tesseract splits the TLD into the next word, leaving "@example" behind.
    expect(isFictitiousAddress("dana@example", "test")).toBe(true);
    expect(isFictitiousAddress("(marcus@example),", ".test")).toBe(true);
  });

  it("still flags a split address whose TLD is not test", () => {
    expect(isFictitiousAddress("dana@example", "com")).toBe(false);
    expect(isFictitiousAddress("dana@example")).toBe(false);
  });

  it("does not match real-looking domains", () => {
    expect(isFictitiousAddress("someone@example.com")).toBe(false);
    expect(isFictitiousAddress("someone@example.org")).toBe(false);
    expect(isFictitiousAddress("real@corp.io")).toBe(false);
    expect(isFictitiousAddress("received")).toBe(false);
    expect(isFictitiousAddress("")).toBe(false);
  });
});

describe("mergeTimed", () => {
  it("keeps one region while the same box stays on screen, plus a margin", () => {
    const box = { x: 10, y: 10, w: 100, h: 20 };
    const regions = mergeTimed(
      [
        { t: 0, boxes: [box] },
        { t: 0.5, boxes: [{ ...box, x: 12 }] },
        { t: 1, boxes: [box] },
        { t: 1.5, boxes: [] },
      ],
      { margin: 0.75 },
    );
    expect(regions).toEqual([{ x: 10, y: 10, w: 102, h: 20, from: 0, to: 1.75 }]);
  });

  it("starts a new region when the box comes back later or elsewhere", () => {
    const a = { x: 0, y: 0, w: 50, h: 10 };
    const b = { x: 500, y: 500, w: 50, h: 10 };
    const regions = mergeTimed(
      [
        { t: 1, boxes: [a] },
        { t: 5, boxes: [a, b] },
      ],
      { margin: 0.5 },
    );
    expect(regions).toEqual([
      { ...a, from: 0.5, to: 1.5 },
      { ...a, from: 4.5, to: 5.5 },
      { ...b, from: 4.5, to: 5.5 },
    ]);
  });
});

describe("enableFor", () => {
  it("limits a timed region to its seconds and leaves a fixed one always on", () => {
    expect(enableFor({ from: 1.25, to: 3 })).toBe(":enable='between(t,1.25,3)'");
    expect(enableFor({})).toBe("");
  });
});

describe("splitByShot", () => {
  it("checks only shots in shots.json and reports the rest as stale", () => {
    const result = splitByShot(
      ["01-title.png", "03-link.mp4", "07-signals.png", "notes.txt"],
      ["01-title", "03-link"],
    );
    expect(result).toEqual({ current: ["01-title.png", "03-link.mp4"], stale: ["07-signals.png"] });
  });
});
