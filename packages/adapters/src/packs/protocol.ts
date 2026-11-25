/**
 * The adapter pack protocol, version 1 (spec: .kiro/specs/adapter-packs, requirement 5).
 *
 * Newline-delimited JSON over the pack's standard input and output, one message per line,
 * at most 1 MiB. Everything a pack sends is untrusted: each line is parsed and validated with
 * zod, a bad or oversized line is dropped and counted, and a pack cannot set `adapter` or
 * `account` on a signal (unknown fields are stripped, and the server fills those in).
 */

import type { NewSignal, OutboundDraft } from "@mind/core";
import { z } from "zod";

export const PROTOCOL_VERSION = 1;
export const MAX_LINE_CHARS = 1024 * 1024;

const Text = (max: number) => z.string().max(max);

/** A signal as a pack may describe it. `adapter` and `account` are not here on purpose. */
export const PackSignalSchema = z.object({
  externalId: Text(500).min(1),
  dedupeId: Text(500).min(1).optional(),
  threadId: Text(500).nullable().default(null),
  sender: Text(500).min(1),
  recipients: z.array(Text(500)).max(200).default([]),
  cc: z.array(Text(500)).max(200).optional(),
  bcc: z.array(Text(500)).max(200).optional(),
  kind: Text(60).min(1),
  subject: Text(1000).optional(),
  body: Text(200_000),
  receivedAt: z.string().datetime({ offset: true }),
  urgencyHint: z.number().min(0).max(1).nullable().default(null),
});

export const FromPackSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ready") }),
  z.object({ type: z.literal("signal"), signal: PackSignalSchema }),
  z.object({
    type: z.literal("state"),
    state: z.enum(["ok", "not_configured", "failing"]),
    /** Shown to the operator as untrusted text. It must not carry message text. */
    reason: Text(200).optional(),
  }),
  z.object({ type: z.literal("sent"), id: Text(80), externalId: Text(500) }),
  z.object({ type: z.literal("error"), id: Text(80).optional(), reason: Text(200) }),
]);
export type FromPack = z.infer<typeof FromPackSchema>;

/** What the server sends a pack, as one line of text (with its newline). */
export type ToPack =
  | {
      type: "start";
      protocol: 1;
      credentials: Record<string, string>;
      settings: Record<string, unknown>;
    }
  | { type: "send"; id: string; draft: OutboundDraft }
  | { type: "stop" };

export function encode(message: ToPack): string {
  return `${JSON.stringify(message)}\n`;
}

/** The signal the pipeline gets: the server sets who it came from. */
export function toNewSignal(
  signal: z.infer<typeof PackSignalSchema>,
  adapter: string,
  account: string,
): NewSignal {
  return {
    adapter,
    account,
    externalId: signal.externalId,
    ...(signal.dedupeId ? { dedupeId: signal.dedupeId } : {}),
    threadId: signal.threadId,
    sender: signal.sender,
    recipients: signal.recipients,
    ...(signal.cc ? { cc: signal.cc } : {}),
    ...(signal.bcc ? { bcc: signal.bcc } : {}),
    kind: signal.kind,
    ...(signal.subject !== undefined ? { subject: signal.subject } : {}),
    body: signal.body,
    receivedAt: new Date(signal.receivedAt),
    urgencyHint: signal.urgencyHint,
  };
}

export type LineResult = { kind: "message"; message: FromPack } | { kind: "bad"; reason: string };

/** Parses one line. Never throws: a bad line is a result the caller counts. */
export function parseLine(line: string): LineResult {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return { kind: "bad", reason: "not JSON" };
  }
  const parsed = FromPackSchema.safeParse(raw);
  return parsed.success
    ? { kind: "message", message: parsed.data }
    : { kind: "bad", reason: "not a protocol message" };
}

/**
 * Splits a stream of text into lines. Accepts `\n` and `\r\n`. A line longer than the
 * limit is dropped whole, up to its newline, and counted, so one oversized message cannot
 * grow memory or desynchronize the lines after it.
 */
export class LineSplitter {
  private buffer = "";
  private discarding = false;

  constructor(private readonly maxChars = MAX_LINE_CHARS) {}

  push(chunk: string): { lines: string[]; dropped: number } {
    const lines: string[] = [];
    let dropped = 0;
    let text = this.buffer + chunk;
    this.buffer = "";
    for (;;) {
      const at = text.indexOf("\n");
      if (at === -1) break;
      const line = text.slice(0, at).replace(/\r$/, "");
      text = text.slice(at + 1);
      if (this.discarding) {
        this.discarding = false;
        continue;
      }
      if (line.length > this.maxChars) {
        dropped += 1;
        continue;
      }
      if (line.trim() !== "") lines.push(line);
    }
    if (text.length > this.maxChars) {
      // The line so far is already too long: drop it and skip to the next newline.
      if (!this.discarding) dropped += 1;
      this.discarding = true;
    } else if (!this.discarding) {
      this.buffer = text;
    }
    return { lines, dropped };
  }
}
