/**
 * Drizzle schema — five tables, enums stored as text.
 */

import { sql } from "drizzle-orm";
import { index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

// ── directions ───────────────────────────────────────────────────────────────

export const directions = sqliteTable("directions", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  scopeKind: text("scope_kind").notNull(), // ScopeKind
  scopeValue: text("scope_value").notNull(),
  posture: text("posture").notNull(), // DirectionPosture
  standard: text("standard").notNull(),
  autonomy: text("autonomy").notNull().default("observe"), // DirectionAutonomy
  confidenceMin: real("confidence_min").notNull().default(0.7),
  guards: text("guards"), // JSON blob of DirectionGuards
  matchPrompt: text("match_prompt"), // how to recognize a match, beyond scope
  responsePrompt: text("response_prompt"), // how to actually respond, alongside standard
  // How to rewrite a matched signal's display summary into something
  // shorter/clearer, without changing its disposition or routing — e.g.
  // "A new sign-in on..." emails rewritten to name the platform and account
  // plainly. Optional; when unset, nothing is transformed and the original
  // body/subject are what's shown, same as before this field existed.
  transformPrompt: text("transform_prompt"),
  // JSON array of SignalAction: buttons the extension shows on matched
  // signals (acknowledge, open a link found in the message). Null for none.
  signalActions: text("signal_actions"),
  // JSON array of ResolveRule, copied from the Direction file when it loads.
  // Only ingest reads it (to skip drafting a reply for an `on_absorb` rule);
  // the resolution pass reads the files. Null for none.
  resolveRules: text("resolve_rules"),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  version: integer("version").notNull().default(1),
  createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
  updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
});

// ── signals ──────────────────────────────────────────────────────────────────

export const signals = sqliteTable(
  "signals",
  {
    id: text("id").primaryKey(),
    adapter: text("adapter").notNull(),
    /** Which account of the adapter produced this signal (`work`, `default`). */
    account: text("account"),
    externalId: text("external_id").notNull(),
    threadId: text("thread_id"),
    sender: text("sender").notNull(),
    recipients: text("recipients").notNull(), // JSON string[]
    /** Mail only, JSON string[]: Cc addresses. */
    cc: text("cc"),
    /** Mail only, JSON string[]: Bcc addresses, when visible to this account. */
    bcc: text("bcc"),
    kind: text("kind").notNull(),
    /** Mail only: the original subject line. */
    subject: text("subject"),
    body: text("body").notNull(),
    /** Mail only: the original HTML body, for native rendering alongside the plain-text extract in `body`. */
    htmlBody: text("html_body"),
    // AI-rewritten display summary from a direction's transformPrompt, when
    // one matched and produced one. The original `body`/`subject` are
    // never overwritten — this is purely what's shown by default; the
    // original is always one click away.
    transformedSummary: text("transformed_summary"),
    receivedAt: text("received_at").notNull(),
    urgencyHint: real("urgency_hint"),
    disposition: text("disposition").notNull().default("new"), // SignalDisposition
    thoughtId: text("thought_id").references(() => thoughts.id),
    directionId: text("direction_id").references(() => directions.id),
    signalKind: text("signal_kind"), // SignalKind from classifier
    // What the classifier says it is: action, meeting, news, newsletter, advert, other (migration 0016).
    category: text("category"),
    escalateBy: text("escalate_by"), // ISO-8601, computed at ingest
    dedupeKey: text("dedupe_key").notNull(),
    // Two-sided reply tracking: set when a reply to this thread went out,
    // cleared by replyReceivedAt when the other side answers.
    awaitingReplyAt: text("awaiting_reply_at"),
    replyReceivedAt: text("reply_received_at"),
    // Set when the operator marks a no-response-needed signal as reviewed
    // (acknowledgement/information signals with no action to approve or
    // discard) — a lightweight "I've seen this" marker, distinct from a
    // Thought's own state and from an action's status, since there may be
    // neither for a signal like this.
    reviewedAt: text("reviewed_at"),
  },
  (t) => [
    uniqueIndex("signals_dedupe_key_idx").on(t.dedupeKey),
    index("signals_received_at_idx").on(t.receivedAt),
    index("signals_thread_id_idx").on(t.threadId),
    index("signals_account_idx").on(t.account),
  ],
);

// ── thoughts ─────────────────────────────────────────────────────────────────

export const thoughts = sqliteTable("thoughts", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  body: text("body").notNull().default(""),
  state: text("state").notNull().default("seedling"), // ThoughtState
  directionId: text("direction_id").references(() => directions.id),
  // A sub-goal points at its parent goal (migration 0013 adds the foreign key).
  // Not declared with .references() here because a table cannot reference
  // itself in a typed drizzle schema.
  parentId: text("parent_id"),
  nextAction: text("next_action"),
  reviewAt: text("review_at"),
  // Set when a Goal is in the operator's focus set (migration 0016); null means Later.
  focusedAt: text("focused_at"),
  escalateBy: text("escalate_by"), // deadline; checker promotes thought when this passes
  // Commitment JSON (packages/core/src/commitments.ts). States are replaced,
  // previousStates is append-only, so a changed promise keeps its history.
  commitment: text("commitment"),
  // Set when state = disputed: the one thing blocking a safe answer.
  disputedReason: text("disputed_reason"),
  // Set when an outbound reply went out and we are waiting on the other side.
  awaitingReplyAt: text("awaiting_reply_at"),
  createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
  updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
});

// ── actions ──────────────────────────────────────────────────────────────────

// ── charters (goal scope, migration 0015) ───────────────────────────────────
// A charter is a child of one Thought, never stored in `thoughts.body`: body is
// the operator's own notes and is rendered verbatim, so mixing model turns into
// it would destroy provenance. Cascade delete keeps the lifecycle simple — no
// charter outlives its goal.

export const charters = sqliteTable(
  "charters",
  {
    id: text("id").primaryKey(),
    thoughtId: text("thought_id")
      .notNull()
      .references(() => thoughts.id, { onDelete: "cascade" }),
    // Reserved: v1 only writes "goal". A per-message charter is a later
    // behaviour change, not a second migration.
    scope: text("scope").notNull().default("goal"),
    signalId: text("signal_id").references(() => signals.id),
    status: text("status").notNull().default("collecting"), // CharterStatus
    questionCount: integer("question_count").notNull().default(0),
    turns: text("turns").notNull().default("[]"), // JSON CharterTurn[]
    // The drafted Direction as JSON. Stored on the row, not in panel state, so
    // closing the editor loses nothing (requirement 4).
    draft: text("draft"),
    acceptedDirectionId: text("accepted_direction_id"),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
  },
  (t) => [index("charters_thought_id_idx").on(t.thoughtId)],
);

// ── goal_questions (clarifications, migration 0017) ─────────────────────────
// Open questions on one goal: what the operator needs answered before the work
// can start. Spec: .kiro/specs/clarifications. Kept apart from `thoughts.body`
// (the operator's own notes) and from charters (which produce a Direction).
// Deleting a goal deletes its questions.

export const goalQuestions = sqliteTable(
  "goal_questions",
  {
    id: text("id").primaryKey(),
    thoughtId: text("thought_id")
      .notNull()
      .references(() => thoughts.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    author: text("author").notNull().default("operator"), // QuestionAuthor
    status: text("status").notNull().default("open"), // QuestionStatus
    position: integer("position").notNull().default(0),
    // The outbound action that carried the question, once asked.
    actionId: text("action_id"),
    answerSignalId: text("answer_signal_id"),
    // A reply the agent judged to answer this question, waiting for that message to be
    // sent. Sending it confirms the answer; discarding it clears this (spec: conversations).
    answeredByActionId: text("answered_by_action_id"),
    askedAt: text("asked_at"),
    answeredAt: text("answered_at"),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
  },
  (t) => [index("goal_questions_thought_id_idx").on(t.thoughtId)],
);

// ── time_blocks (migration 0023) ─────────────────────────────────────────────
// Operator-planned calendar time against one open goal: "Tuesday 9–11 is for
// the billing migration". Concrete UTC ISO datetimes, no recurrence. Blocks
// are plan data, never signals, and nothing reminds or notifies about them —
// a missed block does not resurface the goal (spec: .kiro/specs/time-blocks).
// They belong to open goals only: the goal close paths delete them, and the
// FK cascade covers a hard delete.

export const timeBlocks = sqliteTable(
  "time_blocks",
  {
    id: text("id").primaryKey(),
    thoughtId: text("thought_id")
      .notNull()
      .references(() => thoughts.id, { onDelete: "cascade" }),
    startsAt: text("starts_at").notNull(),
    endsAt: text("ends_at").notNull(),
    note: text("note"),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
  },
  (t) => [index("time_blocks_thought_id_idx").on(t.thoughtId)],
);

// ── goal_conversations (migration 0018) ─────────────────────────────────────
// One conversation per Ask that was sent: the thread, the person asked, and who is
// driving it. `state` is auto (the agent replies, within limits), manual (the operator
// took over or the agent handed back), stopped, done, or expired. Spec: conversations.

export const goalConversations = sqliteTable(
  "goal_conversations",
  {
    id: text("id").primaryKey(),
    thoughtId: text("thought_id")
      .notNull()
      .references(() => thoughts.id, { onDelete: "cascade" }),
    adapter: text("adapter").notNull(),
    account: text("account"),
    threadId: text("thread_id").notNull(),
    /** The person asked. Only their replies belong to the conversation. */
    counterpart: text("counterpart").notNull(),
    /** The signal the first message replied to. */
    anchorSignalId: text("anchor_signal_id"),
    state: text("state").notNull().default("auto"), // ConversationState
    /** Why the state is not auto: `taken_over`, `stopped`, `unexpected_reply`, `limit`, `expired`. */
    stateReason: text("state_reason"),
    agentMessages: integer("agent_messages").notNull().default(0),
    lastMessageAt: text("last_message_at"),
    expiresAt: text("expires_at"),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
  },
  (t) => [index("goal_conversations_thread_idx").on(t.adapter, t.threadId)],
);

export const actions = sqliteTable(
  "actions",
  {
    id: text("id").primaryKey(),
    thoughtId: text("thought_id").references(() => thoughts.id),
    signalId: text("signal_id").references(() => signals.id),
    kind: text("kind").notNull(), // "reply" | "draft"
    payload: text("payload").notNull(), // JSON OutboundDraft
    status: text("status").notNull().default("proposed"), // ActionStatus
    adapter: text("adapter").notNull(),
    /** Account the reply will be sent from; mirrors signals.account. */
    account: text("account"),
    /** JSON `{ classify, draft }`: the prompt versions in force when the draft was made. Null when no model was involved. */
    promptVersions: text("prompt_versions"),
    /** The model that wrote the draft (an id, never content). Null when no model wrote it. */
    modelId: text("model_id"),
    /**
     * The draft as mind wrote it, kept the first time the operator edits it, so the learning
     * loop can see what was changed. Null when the draft was never edited. Not part of what is sent.
     */
    originalBody: text("original_body"),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
    sentAt: text("sent_at"),
  },
  (t) => [index("actions_status_idx").on(t.status)],
);

// ── queue_order ──────────────────────────────────────────────────────────────
// The operator's drag-and-drop order of Queue items. `item_id` is the queue
// item id ("action:<id>" or "signal:<id>"), not a foreign key, because items
// come from two tables. Rows for resolved items are dropped on the next save.

export const queueOrder = sqliteTable("queue_order", {
  itemId: text("item_id").primaryKey(),
  position: integer("position").notNull(),
});

// ── queue_plan ───────────────────────────────────────────────────────────────
// Which day the operator plans to deal with a Queue item. `planned_date` is a
// calendar date (YYYY-MM-DD) in the operator's own timezone, chosen in the
// extension, so the server never has to know the timezone. No row means the
// item is in the backlog.

export const queuePlan = sqliteTable("queue_plan", {
  itemId: text("item_id").primaryKey(),
  plannedDate: text("planned_date").notNull(),
});

// ── devices (paired clients, one operator) ───────────────────────────────────
// Each row is one client paired from the editor: the VS Code extension's own
// master token lives in a file, not here. `token_hash` is SHA-256, never the
// token itself; `scopes` is a JSON array validated by DEVICE_SCOPES. Revoking
// sets `revoked_at` so the audit trail survives and the next request fails.

export const devices = sqliteTable(
  "devices",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    kind: text("kind").notNull(), // "android" | "editor" | "other"
    tokenHash: text("token_hash").notNull(),
    scopes: text("scopes").notNull(), // JSON DeviceScope[]
    pairedAt: text("paired_at").notNull(),
    lastSeenAt: text("last_seen_at"),
    revokedAt: text("revoked_at"),
  },
  (t) => [uniqueIndex("devices_token_hash_idx").on(t.tokenHash)],
);

// ── pairing codes (short-lived, single use) ──────────────────────────────────
// The code shown in the editor is stored as a hash, with the name, kind and
// scopes chosen there. Completing pairing marks `used_at`; five wrong tries
// exhaust the row. Pairing is the only unauthenticated write route.

export const pairingCodes = sqliteTable(
  "pairing_codes",
  {
    id: text("id").primaryKey(),
    codeHash: text("code_hash").notNull(),
    name: text("name").notNull(),
    kind: text("kind").notNull(),
    scopes: text("scopes").notNull(), // JSON DeviceScope[]
    createdAt: text("created_at").notNull(),
    expiresAt: text("expires_at").notNull(),
    usedAt: text("used_at"),
    attempts: integer("attempts").notNull().default(0),
  },
  (t) => [index("pairing_codes_expires_at_idx").on(t.expiresAt)],
);

// ── events (append-only audit log) ───────────────────────────────────────────

export const events = sqliteTable(
  "events",
  {
    id: text("id").primaryKey(),
    at: text("at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
    actor: text("actor").notNull(), // "system" | "user"
    kind: text("kind").notNull(),
    payload: text("payload").notNull(), // JSON
  },
  // Most reads pick events by kind, newest first (migration 0022).
  (t) => [index("events_kind_at_idx").on(t.kind, t.at)],
);
