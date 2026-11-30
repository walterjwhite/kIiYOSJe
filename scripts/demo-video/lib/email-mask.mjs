/**
 * The generic email rule for the demo video: find anything on screen that looks
 * like an email address and blur it, wherever and whenever it appears.
 *
 * mask.mjs OCRs each frame (and samples each recording) with tesseract's TSV
 * output, which gives a box per word. These functions are pure so they can be
 * tested without tesseract or ffmpeg.
 *
 * This is a safety net, not the fix for a leak: a real address on screen means
 * something outside the sample data was recorded. mask.mjs --check still runs
 * afterwards and fails if OCR can read an address in the masked output.
 */

/**
 * True for a word that is, or is part of, an email address. OCR often splits an
 * address ("someone@example" + ".test"), so a word with text before an "@" counts.
 */
export function looksLikeEmail(text) {
  return /[A-Za-z0-9._%+-]@/.test(text ?? "");
}

const joins = (left, right) => /[@.]$/.test(left) || /^[@.]/.test(right);

/**
 * True for OCR text that can only be a fictitious address: the staged demo data
 * uses the reserved example.test domain. Tesseract often splits the TLD into
 * the next word, leaving a candidate that ends at "@example" — that form is
 * only fictitious when the following word on the line is the "test" TLD, so a
 * real "name@example" + ".com" split is still blurred.
 *
 * @param {string} text     the address-like OCR word
 * @param {string} [next]   the next word on the same line, when known
 */
export function isFictitiousAddress(text, next) {
  const t = (text ?? "").trim();
  if (/@(?:[a-z0-9-]+\.)*example\.test\b/i.test(t)) return true;
  return /@example[^\w]*$/i.test(t) && /^\.?test\b/i.test((next ?? "").trim());
}

/**
 * Boxes (source pixels) around every address-like word in tesseract TSV output.
 * A fragment on the same line that continues the address is joined into its box.
 *
 * @param {string} tsv   output of `tesseract <image> stdout tsv`
 * @param {{ pad?: number, width?: number, height?: number, skip?: (text: string, next?: string) => boolean }} [options]
 */
export function emailBoxes(tsv, { pad = 10, width = Infinity, height = Infinity, skip } = {}) {
  const words = [];
  for (const line of (tsv ?? "").split("\n").slice(1)) {
    const cols = line.split("\t");
    if (cols.length < 12 || cols[0] !== "5") continue;
    const [left, top, w, h] = cols.slice(6, 10).map(Number);
    const text = cols.slice(11).join("\t").trim();
    if (![left, top, w, h].every(Number.isFinite) || !text) continue;
    words.push({
      key: cols.slice(1, 5).join("."),
      left,
      top,
      right: left + w,
      bottom: top + h,
      text,
    });
  }

  const boxes = [];
  for (let i = 0; i < words.length; i++) {
    if (!looksLikeEmail(words[i].text)) continue;
    const next = words[i + 1] && words[i + 1].key === words[i].key ? words[i + 1].text : undefined;
    if (skip?.(words[i].text, next)) continue;
    const box = { ...words[i] };
    while (
      i + 1 < words.length &&
      words[i + 1].key === box.key &&
      joins(words[i].text, words[i + 1].text)
    ) {
      i += 1;
      box.right = Math.max(box.right, words[i].right);
      box.top = Math.min(box.top, words[i].top);
      box.bottom = Math.max(box.bottom, words[i].bottom);
    }
    const x = Math.max(0, box.left - pad);
    const y = Math.max(0, box.top - pad);
    const right = Math.min(width, box.right + pad);
    const bottom = Math.min(height, box.bottom + pad);
    if (right > x && bottom > y) boxes.push({ x, y, w: right - x, h: bottom - y });
  }
  return boxes;
}

const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

const union = (a, b) => {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    w: Math.max(a.x + a.w, b.x + b.w) - x,
    h: Math.max(a.y + a.h, b.y + b.h) - y,
  };
};

/**
 * Turns per-sample boxes from a recording into timed regions. Each box is shown
 * blurred from `margin` seconds before its sample to `margin` after, so the gap
 * between samples is covered; the same box in consecutive samples is one region.
 *
 * @param {Array<{ t: number, boxes: Array<{x:number,y:number,w:number,h:number}> }>} samples
 * @param {{ margin?: number }} [options]
 */
export function mergeTimed(samples, { margin = 0.75 } = {}) {
  const regions = [];
  for (const { t, boxes } of [...samples].sort((a, b) => a.t - b.t)) {
    const from = Math.max(0, t - margin);
    const to = t + margin;
    for (const box of boxes) {
      const open = regions.find((r) => r.to >= from && overlaps(r, box));
      if (open) {
        Object.assign(open, union(open, box));
        open.to = Math.max(open.to, to);
      } else {
        regions.push({ ...box, from, to });
      }
    }
  }
  return regions;
}

/** The ffmpeg `enable` option for a timed region; empty for a fixed mask. */
export function enableFor(mask) {
  if (typeof mask.from !== "number" || typeof mask.to !== "number") return "";
  const n = (v) => String(Math.round(v * 1000) / 1000);
  return `:enable='between(t,${n(mask.from)},${n(mask.to)})'`;
}

/** Media files for shots in shots.json, and leftovers from an older shot list. */
export function splitByShot(names, ids) {
  const known = new Set(ids);
  const media = names.filter((n) => /\.(png|mp4|mkv|webm)$/.test(n));
  const id = (n) => n.replace(/\.(png|mp4|mkv|webm)$/, "");
  return {
    current: media.filter((n) => known.has(id(n))),
    stale: media.filter((n) => !known.has(id(n))),
  };
}
