/**
 * The end-of-day digest. See `.kiro/specs/focus-and-triage` requirement 5.
 *
 * `buildDigest` is pure: it groups filed signals and puts the ones that match the
 * operator's interests first. Nothing is removed: a muted item goes to the end of
 * its group, never out of the digest. `summarizeForDigest` asks the model for a
 * two-sentence summary of an item, on request, and returns text only.
 */

import type { DigestPreferences } from "@mind/core";
import { aiConfigured, contextTokens, logger } from "@mind/core";
import { bodyBudget, fitToTokens } from "./fit.js";
import { generateReply } from "./model.js";
import { DATA_RULE, untrusted } from "./prompt-data.js";
import { describeModelError } from "./resilience.js";
import { containsStems, stemWords } from "./text-match.js";

/** Characters of a message searched for interests. */
const SEARCH_CHARS = 2_000;

export interface DigestSignal {
  readonly id: string;
  readonly sender: string;
  readonly subject: string | null;
  readonly body: string;
  readonly category: string | null;
  readonly receivedAt: string;
  readonly summary: string | null;
}

export interface DigestItem {
  readonly id: string;
  readonly sender: string;
  readonly subject: string | null;
  readonly category: string;
  readonly receivedAt: string;
  readonly summary: string | null;
  /** Interests that matched. Empty for an item not under For you. */
  readonly matched: string[];
  readonly muted: boolean;
}

export interface Digest {
  readonly forYou: DigestItem[];
  /** News and newsletters, muted items last. */
  readonly news: DigestItem[];
  /** Adverts, muted items last. */
  readonly adverts: DigestItem[];
  readonly total: number;
}

const matches = (haystack: readonly string[], phrases: readonly string[]): string[] =>
  phrases.filter((p) => containsStems(haystack, stemWords(p)));

export function buildDigest(signals: readonly DigestSignal[], prefs: DigestPreferences): Digest {
  const items: DigestItem[] = signals.map((s) => {
    const stems = stemWords(`${s.subject ?? ""}\n${s.body.slice(0, SEARCH_CHARS)}`);
    const muted = matches(stems, prefs.mute).length > 0;
    return {
      id: s.id,
      sender: s.sender,
      subject: s.subject,
      category: s.category ?? "news",
      receivedAt: s.receivedAt,
      summary: s.summary,
      matched: muted ? [] : matches(stems, prefs.interests),
      muted,
    };
  });

  const newest = (a: DigestItem, b: DigestItem) => b.receivedAt.localeCompare(a.receivedAt);
  const mutedLast = (a: DigestItem, b: DigestItem) =>
    Number(a.muted) - Number(b.muted) || newest(a, b);

  const forYou = items.filter((i) => i.matched.length > 0).sort(newest);
  const rest = items.filter((i) => i.matched.length === 0);
  return {
    forYou,
    news: rest.filter((i) => i.category !== "advert").sort(mutedLast),
    adverts: rest.filter((i) => i.category === "advert").sort(mutedLast),
    total: items.length,
  };
}

const SUMMARY_SYSTEM = `You summarize one message for someone scanning many.
Write at most two plain sentences: what is new, and anything that needs attention. Leave out marketing language and greetings.
If the message has nothing relevant to the listed interests, say only: Nothing relevant.

${DATA_RULE}`;

/** Room kept for the summary itself. */
const SUMMARY_ANSWER_TOKENS = 150;

export interface SummaryInput {
  readonly body: string;
  readonly subject: string | null;
  readonly interests: readonly string[];
}

/**
 * A short summary, or null when no model is configured or the call fails. A
 * failure is logged without the message and never stops the digest.
 */
export async function summarizeForDigest(input: SummaryInput): Promise<string | null> {
  if (!aiConfigured()) return null;
  try {
    const interests = input.interests.length > 0 ? input.interests.join(", ") : "none listed";
    const frame = (body: string) =>
      `Interests: ${interests}\n${input.subject ? `Subject: ${input.subject}\n` : ""}${untrusted(body)}\n\nSummarize this message.`;
    const budget = bodyBudget(contextTokens(), SUMMARY_SYSTEM + frame(""), SUMMARY_ANSWER_TOKENS);
    const body = fitToTokens(input.body, budget);
    const text = await generateReply({
      system: SUMMARY_SYSTEM,
      prompt: frame(body.text),
      operation: "digest",
    });
    return text.trim() === "" ? null : text.trim().slice(0, 600);
  } catch (err) {
    logger.warn({ error: describeModelError(err) }, "digest: summary failed");
    return null;
  }
}
