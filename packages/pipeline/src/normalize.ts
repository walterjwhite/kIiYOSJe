/**
 * Step 2 — Normalize.
 * Removes quoted earlier messages and signatures so the classifier reads only
 * what the sender just wrote. Deadlines and commitments are not extracted here
 * (deadlines.ts and the classifier do that).
 *
 * Quote and signature detection uses `email-reply-parser` (MIT, no
 * dependencies), which understands Gmail, Apple Mail, and Outlook headers in
 * several languages, "-----Original Message-----", and signatures. On a
 * 15-case set of synthetic message shapes it matched 13 against 6 for the earlier
 * hand-written stripper and 9 for `planer` (`.kiro/specs/build-vs-buy`).
 *
 * A forwarded message is still read: the note above it, then the forwarded sender's
 * name, date and subject, then at most MAX_FORWARDED_CHARS of its text. Legal
 * disclaimers are removed. The result says whether either was found (`forwarded`,
 * `disclaimer`), so a disclaimer's "confidential, legal" wording cannot trip a sensitive
 * topic, and the trace can say what was cut. The stored signal body is never changed.
 *
 * Nothing is ever lost silently: when the parser leaves nothing visible, the
 * earlier line-based stripper decides, and if that also leaves nothing, the
 * original text is kept.
 */

import EmailReplyParser from "email-reply-parser";

export interface Normalized {
  body: string;
  deadlines: string[];
  commitments: string[];
  /** The message forwards another one. */
  forwarded: boolean;
  /** A legal or confidentiality disclaimer was removed from the text. */
  disclaimer: boolean;
}

/** How much of a forwarded message the classifier reads. */
export const MAX_FORWARDED_CHARS = 1500;

/** Gmail, Thunderbird, and Apple Mail forward markers. A quoted marker (starting ">") is not one. */
const FORWARD_MARKER_RE =
  /^[ \t]*(?:-{3,}\s*Forwarded message\s*-{3,}|Begin forwarded message:)[ \t]*$/im;

/** A paragraph that announces itself as a notice: "CONFIDENTIALITY NOTICE:", "Disclaimer:". */
const DISCLAIMER_HEADING_RE =
  /^\s*(?:(?:confidentiality|privileged|privilege|legal|e-?mail)\s+(?:notice|disclaimer)|disclaimer|confidential(?:ity)?(?:\s+notice)?)\s*[:.-]/i;

/** Wording typical of the legal and confidentiality boilerplate mail systems append. */
const DISCLAIMER_PHRASES: readonly RegExp[] = [
  /\b(?:this|the) (?:e-?mail|message|communication)\b[^.]{0,80}\b(?:is|are|may be|may contain|contains)\s+(?:confidential|privileged)/i,
  /\bif you (?:are not the intended|have received (?:this|it) [^.]{0,40}in error|received (?:this|it) [^.]{0,40}in error)/i,
  /\bintended (?:solely |only )?for the (?:use of the )?(?:individual|addressee|recipient|named)/i,
  /\bunauthori[sz]ed (?:use|review|disclosure|distribution|copying)\b/i,
  /\bnotify the sender\b[^.]{0,60}\bdelete\b/i,
];
/** A footer line that is boilerplate on its own. */
const STANDALONE_FOOTER_RE = /\bplease (?:consider|think of) the environment before printing\b/i;
/** Longer than this, a paragraph is someone's text, not a footer. */
const MAX_DISCLAIMER_CHARS = 1200;

function isDisclaimer(paragraph: string): boolean {
  if (paragraph.length > MAX_DISCLAIMER_CHARS) return false;
  if (DISCLAIMER_HEADING_RE.test(paragraph) || STANDALONE_FOOTER_RE.test(paragraph)) return true;
  // One legal-sounding phrase is not enough: "please send the legal notice by Friday" is a request.
  return DISCLAIMER_PHRASES.filter((re) => re.test(paragraph)).length >= 2;
}

/**
 * Drops the boilerplate disclaimers at the END of a text, and only those: a paragraph in the
 * middle of a message is the sender's, whatever words it uses. If nothing but disclaimer would
 * be left, the text is returned as it was, so a message is never emptied.
 */
function stripDisclaimers(text: string): { text: string; found: boolean } {
  const paragraphs = text.split(/\n\s*\n/);
  let end = paragraphs.length;
  while (end > 0 && isDisclaimer(paragraphs[end - 1] ?? "")) end--;
  if (end === paragraphs.length || end === 0) return { text, found: false };
  return { text: paragraphs.slice(0, end).join("\n\n").trim(), found: true };
}

/** Text cut to `max` characters, keeping its start and its end, where a deadline often sits. */
function headAndTail(text: string, max: number): string {
  if (text.length <= max) return text;
  const tail = Math.floor(max / 4);
  return `${text.slice(0, max - tail).trimEnd()}\n[…]\n${text.slice(-tail).trimStart()}`;
}

/** Markers of an earlier message quoted below a reply. A forward marker after one is history. */
const REPLY_MARKER_RES: readonly RegExp[] = [
  /^[ \t]*-{3,}\s*Original Message\s*-{3,}[ \t]*$/im,
  /^On .+ wrote:\s*$/im,
  /^[ \t]*>/m,
];

function firstReplyMarker(rawBody: string): number {
  let first = Number.POSITIVE_INFINITY;
  for (const re of REPLY_MARKER_RES) {
    const m = re.exec(rawBody);
    if (m && m.index < first) first = m.index;
  }
  return first;
}

/** A name without the address: "Pat Example <pat@example.com>" becomes "Pat Example". */
function displayName(value: string): string {
  const name = value
    .replace(/<[^>]*>/g, "")
    .replace(/["']/g, "")
    .trim();
  return name === "" ? "(unknown sender)" : name;
}

/**
 * The part after a forward marker: its From, Date, and Subject lines (not To or Cc,
 * which carry other people's addresses) and its text, cut to MAX_FORWARDED_CHARS keeping both
 * its start and its end.
 */
function readForwarded(raw: string): { text: string; disclaimer: boolean } {
  const lines = raw.split("\n").map((line) => line.replace(/^[ \t]*>[ >\t]*/, ""));
  const header: string[] = [];
  let i = 0;
  // Skip blank lines between the marker and the header, then read "Name: value" lines.
  while (i < lines.length && (lines[i] ?? "").trim() === "") i++;
  for (; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const m = /^(From|Date|Sent|Subject|To|Cc|Bcc|Reply-To):\s*(.*)$/i.exec(line);
    if (!m) break;
    const field = (m[1] ?? "").toLowerCase();
    const value = m[2] ?? "";
    if (field === "from") header.push(`From: ${displayName(value)}`);
    else if (field === "date" || field === "sent") header.push(`Date: ${value.trim()}`);
    else if (field === "subject") header.push(`Subject: ${value.trim()}`);
  }
  const content = lines.slice(i).join("\n").trim();
  const stripped = stripDisclaimers(content);
  const text = [...header, "", headAndTail(stripped.text, MAX_FORWARDED_CHARS)].join("\n").trim();
  return { text, disclaimer: stripped.found };
}

const QUOTE_LINE_RE = /^>/;
const ON_DATE_WROTE_RE = /^On .+? wrote:\s*$/;

/** The earlier, line-based stripper: ">" quote lines and a one-line "On ... wrote:". */
function stripQuoteLines(rawBody: string): string {
  const cleaned: string[] = [];
  let skipNextQuotedBlock = false;
  let inQuotedBlock = false;

  for (const line of rawBody.split("\n")) {
    if (ON_DATE_WROTE_RE.test(line)) {
      skipNextQuotedBlock = true;
      continue;
    }
    if (skipNextQuotedBlock && QUOTE_LINE_RE.test(line)) {
      inQuotedBlock = true;
      continue;
    }
    if (inQuotedBlock && QUOTE_LINE_RE.test(line)) continue;
    if (inQuotedBlock) {
      inQuotedBlock = false;
      skipNextQuotedBlock = false;
    }
    if (QUOTE_LINE_RE.test(line)) continue;
    cleaned.push(line);
  }
  return cleaned.join("\n").trim();
}

/** A subject that says the message is a forward. */
const FORWARD_SUBJECT_RE = /^\s*(?:fw|fwd)\s*:/i;

/**
 * Outlook forwards with no marker line: an optional row of underscores, then a header block
 * that starts with From: and continues with Sent:, Date:, To:, Cc:, or Subject:. Outlook writes
 * the same block above a quoted reply, so it counts as a forward only when the subject says so.
 */
const HEADER_BLOCK_RE =
  /^[ \t]*(?:_{10,}[ \t]*\r?\n)?[ \t]*From:[^\n]*\r?\n(?:[ \t]*(?:Sent|Date|To|Cc|Subject):[^\n]*\r?\n?){1,5}/im;

/** Where the forwarded part starts and where its header begins, or null for no forward. */
function findForward(
  rawBody: string,
  subject: string | null,
): { start: number; header: number } | null {
  const marker = FORWARD_MARKER_RE.exec(rawBody);
  // A forward inside a quoted reply chain is part of the history, not what this message forwards.
  if (marker && marker.index < firstReplyMarker(rawBody)) {
    return { start: marker.index, header: marker.index + marker[0].length };
  }
  if (subject === null || !FORWARD_SUBJECT_RE.test(subject)) return null;
  const block = HEADER_BLOCK_RE.exec(rawBody);
  if (!block) return null;
  return { start: block.index, header: block.index + block[0].indexOf("From:") };
}

/**
 * `subject` is used only to tell an Outlook forward (subject "FW: ...") from a reply, which
 * Outlook marks the same way.
 */
export function normalize(rawBody: string, subject: string | null = null): Normalized {
  const marker = findForward(rawBody, subject);
  if (marker) {
    const note = normalizeText(rawBody.slice(0, marker.start));
    const forwarded = readForwarded(rawBody.slice(marker.header));
    const noteStripped = stripDisclaimers(note);
    const body = [noteStripped.text, "[Forwarded message]", forwarded.text]
      .filter((part) => part !== "")
      .join("\n\n");
    return {
      body,
      deadlines: [],
      commitments: [],
      forwarded: true,
      disclaimer: noteStripped.found || forwarded.disclaimer,
    };
  }
  const stripped = stripDisclaimers(normalizeText(rawBody));
  return {
    body: stripped.text,
    deadlines: [],
    commitments: [],
    forwarded: false,
    disclaimer: stripped.found,
  };
}

/** Quoted earlier messages and signatures removed. */
function normalizeText(rawBody: string): string {
  let body = "";
  try {
    body = new EmailReplyParser().read(rawBody).getVisibleText().trim();
  } catch {
    // A parser failure must not stop a signal from being processed.
    body = "";
  }
  if (body === "") body = stripQuoteLines(rawBody);
  if (body === "") body = rawBody.trim();
  return body;
}
