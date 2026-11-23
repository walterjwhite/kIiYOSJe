/**
 * Presentation mode: hide the operator's real data while keeping the screens real.
 *
 * Applied to every API response the extension receives (api-client.ts), so every
 * panel renders the same structure, counts, states, and timings, but with stand-in
 * text. Pure and deterministic: the same input always gives the same stand-in, so
 * a person keeps one pseudonym across screens and the video stays coherent.
 *
 * Two layers:
 *   1. Content fields (bodies, subjects, titles, prompts, notes) are replaced
 *      whole with neutral filler of a similar length.
 *   2. Every other string has email addresses, phone numbers, URLs, and long
 *      tokens replaced, wherever they appear, including inside JSON event payloads.
 *
 * Ids are kept, because the panels send them back in requests; a Direction id
 * such as `work/alice` is therefore shown as is. Name Directions neutrally, or
 * mask them, before recording.
 *
 * This is a display filter only. The data on disk and on the server is unchanged.
 * It is a strong default, not a proof: review the recording, and the demo-video
 * OCR gate runs on the frames as a second check.
 */

/** Fields whose whole value is message content or the operator's own text. */
const CONTENT_KEYS: ReadonlySet<string> = new Set([
  "body",
  "htmlBody",
  "subject",
  "title",
  "transformedSummary",
  "summary",
  "nextAction",
  "intent",
  "text",
  "insight",
  "rationale",
  "reason",
  "answerBlocker",
  "disputedReason",
  "commitment",
  "standard",
  "responsePrompt",
  "transformPrompt",
  "matchPrompt",
  "preview",
  "draft",
  "content",
  "description",
  "location",
  "note",
  "transcript",
]);

/** Fields that hold one address or a list of addresses or people. */
const PERSON_KEYS: ReadonlySet<string> = new Set([
  "sender",
  "from",
  "to",
  "recipients",
  "cc",
  "bcc",
  "organizer",
  "attendees",
  "replyReceivedFrom",
]);

/** Fields that name an account, a device, or a host, not content. */
const LABEL_KEYS: ReadonlySet<string> = new Set([
  "account",
  "accountLabel",
  "deviceName",
  "hostname",
  "host",
  "endpoint",
  "baseUrl",
]);

const FILLER = [
  "update",
  "review",
  "plan",
  "notes",
  "draft",
  "status",
  "project",
  "weekly",
  "follow",
  "up",
  "item",
  "details",
  "request",
  "summary",
  "schedule",
  "team",
  "report",
  "change",
  "question",
  "agenda",
  "budget",
  "release",
  "design",
  "meeting",
  "thanks",
  "next",
  "steps",
  "proposal",
  "timeline",
  "check",
];

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE = /\+?\d[\d ().-]{7,}\d/g;
const URL = /\bhttps?:\/\/[^\s"'<>)]+/gi;
/** A home directory in a path names the operator's account on this machine. */
const HOME = /(?:\/home|\/Users)\/[^/\s"']+/g;
/** Long opaque strings: tokens, keys, hashes. Ids are kept elsewhere by key. */
const TOKEN = /\b[A-Za-z0-9_-]{32,}\b/g;

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export class Redactor {
  private readonly people = new Map<string, string>();

  /** A stable stand-in address for a real one: person-3@example.test. */
  address(real: string): string {
    const key = real.trim().toLowerCase();
    let alias = this.people.get(key);
    if (!alias) {
      alias = `person-${this.people.size + 1}@example.test`;
      this.people.set(key, alias);
    }
    return alias;
  }

  /** Neutral filler with about the same number of words, never longer than 40. */
  filler(real: string): string {
    const words = real.trim().split(/\s+/).filter(Boolean).length;
    if (words === 0) return real;
    const seed = hash(real);
    const out: string[] = [];
    for (let i = 0; i < Math.min(words, 40); i++) {
      out.push(FILLER[(seed + i * 7) % FILLER.length] as string);
    }
    const text = out.join(" ");
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  /** Replace addresses, phone numbers, URLs, and long tokens inside free text. */
  scrub(text: string): string {
    return text
      .replace(EMAIL, (m) => this.address(m))
      .replace(URL, "https://example.test/…")
      .replace(HOME, "~")
      .replace(PHONE, (m) => (m.replace(/\D/g, "").length >= 9 ? "555-0100" : m))
      .replace(TOKEN, "••••••");
  }

  private person(value: string): string {
    // "Jane Doe <jane@corp.com>" and bare addresses both become one alias.
    const address = value.match(EMAIL)?.[0];
    return this.address(address ?? value);
  }

  private field(key: string, value: string): string {
    if (CONTENT_KEYS.has(key)) return this.filler(value);
    if (PERSON_KEYS.has(key)) return this.person(value);
    if (LABEL_KEYS.has(key)) return value === "" ? value : `account-${(hash(value) % 90) + 10}`;
    if (key === "payload" || key === "recipients" || key === "cc" || key === "bcc") {
      // JSON stored as a string: redact what is inside it, keep it valid JSON.
      try {
        return JSON.stringify(this.value(JSON.parse(value)));
      } catch {
        return this.scrub(value);
      }
    }
    return this.scrub(value);
  }

  /** Redact any JSON value. Keys, numbers, booleans, and ids are kept. */
  value(input: unknown, key = ""): unknown {
    if (typeof input === "string") return this.field(key, input);
    if (Array.isArray(input)) {
      return input.map((v) =>
        typeof v === "string" && PERSON_KEYS.has(key) ? this.person(v) : this.value(v, key),
      );
    }
    if (input && typeof input === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
        out[k] = this.value(v, k);
      }
      return out;
    }
    return input;
  }
}

/** One shared redactor per window, so a person keeps one alias on every screen. */
let shared = new Redactor();

export function redact<T>(value: T): T {
  return shared.value(value) as T;
}

/** Forget the aliases. Called when presentation mode is turned off. */
export function resetRedaction(): void {
  shared = new Redactor();
}
