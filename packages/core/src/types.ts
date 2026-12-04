/**
 * Shared value types for the entire mind system.
 * Plain TypeScript — no runtime dependencies.
 */

import type { ImpactTag } from "./policies.js";
import type { ResolveRule } from "./schemas.js";

// ── Enums ────────────────────────────────────────────────────────────────────

export const DirectionPosture = {
  absorb: "absorb",
  /** Absorb, but eligible for the end-of-day digest when the filing rules pass. */
  digest: "digest",
  draft: "draft",
  surface: "surface",
  escalate: "escalate",
} as const;
export type DirectionPosture = (typeof DirectionPosture)[keyof typeof DirectionPosture];

export const DirectionAutonomy = {
  observe: "observe",
  draft: "draft",
  send: "send",
} as const;
export type DirectionAutonomy = (typeof DirectionAutonomy)[keyof typeof DirectionAutonomy];

export const SignalDisposition = {
  new: "new",
  absorbed: "absorbed",
  filed: "filed",
  promoted: "promoted",
  escalated: "escalated",
} as const;
export type SignalDisposition = (typeof SignalDisposition)[keyof typeof SignalDisposition];

export const ThoughtState = {
  seedling: "seedling",
  active: "active",
  /** A Goal: a Thought the operator is focusing on. Signals are linked to it in the Queue. */
  goal: "goal",
  /** Conflicting or missing information: needs me to settle it, not a draft. */
  disputed: "disputed",
  parked: "parked",
  closed: "closed",
} as const;
export type ThoughtState = (typeof ThoughtState)[keyof typeof ThoughtState];

export const ActionStatus = {
  proposed: "proposed",
  /** Claimed for sending and handed to the adapter; becomes sent or failed. Never retried by itself. */
  sending: "sending",
  sent: "sent",
  discarded: "discarded",
  /** Closed by acknowledging the signal. Not a rejection of the draft, so it is excluded from override-rate statistics. */
  dismissed: "dismissed",
  failed: "failed",
} as const;
export type ActionStatus = (typeof ActionStatus)[keyof typeof ActionStatus];

/**
 * Where an open question on a goal stands (spec: clarifications). `suggested` is
 * model-written and never sent until the operator accepts it into `open`.
 */
export const QuestionStatus = {
  suggested: "suggested",
  open: "open",
  asked: "asked",
  answered: "answered",
  dropped: "dropped",
} as const;
export type QuestionStatus = (typeof QuestionStatus)[keyof typeof QuestionStatus];

/** Who is driving a conversation (spec: conversations). */
export const ConversationState = {
  auto: "auto",
  manual: "manual",
  stopped: "stopped",
  done: "done",
  expired: "expired",
} as const;
export type ConversationState = (typeof ConversationState)[keyof typeof ConversationState];

/** Most questions one goal may hold, and the longest one. Keeps a message and a prompt small. */
export const MAX_GOAL_QUESTIONS = 50;
export const MAX_QUESTION_CHARS = 300;

export const ScopeKind = {
  person: "person",
  project: "project",
  topic: "topic",
  thread: "thread",
} as const;
export type ScopeKind = (typeof ScopeKind)[keyof typeof ScopeKind];

export type SignalKind =
  | "question"
  | "task"
  | "acknowledgement"
  | "information"
  | "event"
  | "other";

// ── Signals and outbound work ────────────────────────────────────────────────

export interface NewSignal {
  adapter: string;
  /** Which account of that adapter produced this signal (`work`, `personal`, `default`). */
  account?: string | null | undefined;
  externalId: string;
  /**
   * Provider-independent identity, when the source has one (mail `Message-ID`).
   * Two copies of the same message delivered to two mailboxes must collapse to
   * one signal, so this takes precedence over `adapter:externalId` for dedupe.
   */
  dedupeId?: string | undefined;
  threadId: string | null;
  sender: string;
  recipients: string[];
  /** Mail only: addresses on the Cc line, if any. Empty array when absent, never undefined, so callers don't need an extra null check. */
  cc?: string[] | undefined;
  /** Mail only: addresses on the Bcc line, when visible to this account (rarely, since Bcc is normally stripped before delivery to anyone but the sender). */
  bcc?: string[] | undefined;
  kind: string;
  /** Mail only: the original subject, used to build "Re:" replies. */
  subject?: string | undefined;
  body: string;
  /** Mail only: the original HTML body, when the source provides one, for native rendering instead of the plain-text extract. */
  htmlBody?: string | undefined;
  receivedAt: Date;
  urgencyHint: number | null;
}

export interface OutboundDraft {
  threadId: string | null;
  to: string[];
  /** Present for mail-shaped sources (Gmail, Outlook); ignored by chat. */
  subject?: string | undefined;
  body: string;
  replyToExternalId: string | null;
}

export interface SendResult {
  externalId: string;
}

export interface TimeRange {
  from: Date;
  to: Date;
}

/**
 * What the calendar adapter saw on its last poll, so a meeting that was moved or cancelled can be
 * told apart from one that is still on. Ids only, no titles or text.
 */
export interface CalendarSnapshot {
  /** When the poll finished. */
  readonly at: string;
  /** The window the poll asked for. Only meetings starting inside it can be judged. */
  readonly from: string;
  readonly to: string;
  /** `<account>:<calendarId>` of every source that answered in full. A failed source proves nothing. */
  readonly sources: readonly string[];
  /** The signal external id of every event those sources returned. */
  readonly eventKeys: readonly string[];
}

export interface CalendarEvent {
  /** Source-stable identifier: iCal UID or Google event id. */
  id: string;
  calendarId: string;
  /** Which configured account this calendar belongs to. */
  account?: string | undefined;
  title: string;
  description: string;
  startsAt: Date;
  endsAt: Date | null;
  allDay: boolean;
  location: string | null;
  organizer: string | null;
  attendees: string[];
}

export interface OutboundEvent {
  calendarId?: string | undefined;
  title: string;
  description?: string | undefined;
  startsAt: Date;
  endsAt?: Date | undefined;
  attendees?: string[] | undefined;
  location?: string | undefined;
}

// ── Adapter contract ─────────────────────────────────────────────────────────

export interface AdapterCapabilities {
  canSend: boolean;
  canStream: boolean;
  canReadCalendar?: boolean | undefined;
  canWriteCalendar?: boolean | undefined;
  /** Can move a message to the provider's Trash, and back (pr-resolution spec). */
  canTrash?: boolean | undefined;
}

/** A GitHub pull request or issue's state, by key (`pr:owner/repo#1`). Unknown when it cannot be read. */
export type GitHubItemState = "open" | "closed" | "merged" | "unknown";

/** What `/health` and Settings show for an adapter. Reasons carry no message text. */
export interface AdapterStatus {
  readonly state: "not configured" | "observe" | "ok" | "failing" | "disabled";
  readonly lastSuccessAt?: string | null | undefined;
  readonly reason?: string | undefined;
  /** For an adapter pack: who wrote it. */
  readonly version?: string | undefined;
  readonly publisher?: string | undefined;
}

export interface Adapter {
  /** Unique per configured account: `gmail`, `gmail:work`, … */
  readonly id: string;
  /** Account label this instance reads, when the source is per-account. */
  readonly account?: string | undefined;
  readonly capabilities: AdapterCapabilities;
  start(sink: (signal: NewSignal) => void): Promise<void>;
  stop(): Promise<void>;
  send?(draft: OutboundDraft): Promise<SendResult>;
  /** Optional: the adapter's own view of its state, for `/health` and Settings. */
  describe?(): AdapterStatus;
  listEvents?(range: TimeRange): Promise<CalendarEvent[]>;
  /** The calendar adapter's last poll, or null before the first one. */
  calendarSnapshot?(): CalendarSnapshot | null;
  createEvent?(event: OutboundEvent): Promise<SendResult>;
  /** Move a message (by its provider id) to Trash. Only with `canTrash`. */
  trash?(externalId: string): Promise<void>;
  /** Take a message back out of Trash. */
  untrash?(externalId: string): Promise<void>;
  /** States of GitHub pull requests and issues by key. Reads only. */
  githubStates?(keys: readonly string[]): Promise<Map<string, GitHubItemState>>;
}

// ── Direction config (loaded from YAML) ─────────────────────────────────────

export interface DirectionGuards {
  maxPerThreadPerHour?: number | undefined;
  escalateOn?: string[] | undefined;
}

export type SignalAction =
  | { id: string; label: string; kind: "acknowledge" }
  | {
      id: string;
      label: string;
      kind: "openLink";
      linkPrefix: string;
      confirm?: string | undefined;
    };

export interface DirectionConfig {
  name: string;
  scope: { kind: ScopeKind; value: string };
  posture: DirectionPosture;
  autonomy: DirectionAutonomy;
  confidenceMin?: number | undefined;
  standard: string;
  guards?: DirectionGuards | undefined;
  /**
   * Optional free-text description of how to recognize a match, used to
   * assist the classifier's directionId choice when scope's literal
   * substring match misses real phrasing. Falls back
   * to scope-only matching when absent.
   */
  matchPrompt?: string | undefined;
  /**
   * Optional free-text description of how to actually handle a match,
   * passed to the drafter alongside `standard`. When absent, `standard`
   * alone still drives drafting, same as before this field existed.
   */
  responsePrompt?: string | undefined;
  /**
   * Optional free-text description of how to rewrite a matched signal's
   * display summary into something shorter/clearer — e.g. "A new sign-in
   * on..." rewritten to name the platform and account plainly. Never
   * changes disposition, routing, or the stored body/subject; only what
   * the extension shows by default, with the original always reachable.
   */
  transformPrompt?: string | undefined;
  /** Buttons the extension shows on matched signals. Validated by SignalActionSchema. */
  signalActions?: SignalAction[] | undefined;
  /** What to do when a pull request or issue closes, or when an email is absorbed. Validated by ResolveRuleSchema. */
  resolve?: ResolveRule[] | undefined;
  /**
   * Operator-declared stakes ceilings (policies-effectors spec). Every tag
   * caps effective autonomy at `draft`; `irreversible` also makes
   * irreversible-class capabilities unreachable. Never set by the classifier.
   */
  impact?: ImpactTag[] | undefined;
  /** Effector ids this Direction may run, bound only through the Direction. */
  effectors?: string[] | undefined;
}
