# Requirements — clarifications (open questions on a goal)

Status: built. Requirements 1 to 7 are here; conversations are in `conversations`.

## Introduction

An operator receives a signal with vague requirements, for example a Jira ticket,
and needs answers from someone else before the work can start. Today the goal has
nowhere to keep those questions, and the goal charter (`goal-charters`) asks the
operator questions instead: its output is a Direction, not a message to the person
who knows.

This spec adds **clarifications**: a list of open questions on one goal. The
operator writes questions, the model may suggest more, and the operator sends the
list as one message to the person or thread the goal came from. The send goes through
the Queue like any other reply. When answers arrive they come back as signals linked
to the goal, and each question is marked answered.

It is not a chat. Nothing is sent without the operator's approval, there is no
back-and-forth driven by the model, and a clarification grants no capability.

Implementation note: this needs a new table, so it needs an issue with
`human-approved-scope`. Nothing here adds a dependency.

## Requirement 1 — Questions belong to one goal

1. A question SHALL be stored as its own row linked to exactly one Thought in state
   `goal`, with its text, who wrote it (`operator` or `model`), its status, and times.
2. Statuses are `suggested` (model-written, not yet accepted), `open`, `asked`,
   `answered`, and `dropped`. A model-written question SHALL start as `suggested` and
   SHALL NOT be sent until the operator accepts it.
3. Deleting a goal SHALL delete its questions (`DELETE /goals/:id`).
4. The operator SHALL be able to add, edit, reorder, drop, and restore a question.
   Editing a model-written question SHALL change its author label to `operator`.
5. The view SHALL label each question by author so a model sentence is never mistaken
   for the operator's words.

## Requirement 2 — Suggesting more questions

1. The operator MAY ask the model for more questions. The model SHALL see the goal's
   title and notes, the questions already listed, and the clipped text of the linked
   signal it is asked about, delimited as data.
2. The model SHALL return at most five suggestions per request, each at most 300
   characters, validated with zod. An unusable reply SHALL be a recorded outcome with
   the list unchanged, not a crash.
3. Suggestions SHALL NOT repeat a question already on the list (case-insensitive,
   whitespace-normalized).
4. With no model configured the button SHALL say so and the list SHALL still work.
5. Message text and model output are data. They SHALL NOT choose the recipient,
   change the destination, or authorize a send.

## Requirement 3 — Asking: one message, approved in the Queue

1. "Ask" SHALL build one outbound draft containing the `open` questions as a numbered
   list, addressed to the thread of a linked signal the operator picks (default: the
   newest linked signal whose adapter can send). The recipient SHALL come from that
   signal only.
2. The draft SHALL appear in the Queue as a proposed action. In stage 1 it SHALL be
   sent only by the operator approving it there. Stage 2 (Requirement 8) lets the
   Direction's autonomy send it.
3. Every send gate applies unchanged (adapter capability, `MIND_SEND_ENABLED`, no
   pause flag, non-empty draft). Sends are idempotent and recorded before the provider
   call.
4. WHEN the draft is sent THEN the questions in it SHALL become `asked`, with the
   action id and the time. WHEN the draft is discarded THEN they SHALL return to
   `open`.
5. WHEN no linked signal's adapter can send (for example GitHub, or Jira before its
   comment switch is on) THEN Ask SHALL show the numbered text to copy and say why it
   cannot be posted. It SHALL NOT claim to have posted anything.
6. An empty list SHALL NOT produce a draft.

## Requirement 4 — Answers

1. A reply in the same thread arrives as a signal and is linked to the goal by the
   existing auto-link. The goal page SHALL show how many questions are still open or
   asked.
2. The operator SHALL mark a question answered, with an optional pointer to the signal
   that answered it. A model MAY suggest which questions a reply answers; the operator
   confirms. A model suggestion SHALL NOT change a status by itself.
3. WHEN every non-dropped question is answered THEN the goal page SHALL say so. It
   SHALL NOT close the goal or notify anyone.

## Requirement 5 — Privacy, audit, and logs

1. Asking the model for suggestions sends the goal title and notes and clipped linked
   signal text to the configured provider. This is the existing deliberate egress and
   SHALL be listed in `privacy-data.md`.
2. Each change writes one `events` row with ids and counts only: `clarification.added`,
   `.suggested`, `.asked`, `.answered`, `.dropped`. No question text, titles, or
   addresses are logged or stored in events.
3. Questions are removed with the goal and by retention along with signals.

## Requirement 6 — Names

1. User-visible strings SHALL say "Open questions" for the list and "Ask" for sending
   it. They SHALL NOT say "charter", "brief", or "chat".
2. The existing goal charter is renamed Guidance Prompt; see `guidance-prompt`.

## Requirement 7 — Relationship to the charter

1. The Guidance Prompt (the former charter) SHALL stay as the way a goal produces a reviewed Direction (observe
   only), so the same kind of message needs less attention over time.
2. Clarifications and the charter SHALL be separate tabs and separate data. Answers to
   clarifications MAY be offered as material for a charter. They SHALL NOT be added to
   one automatically.

## Requirement 8 — Conversations

Replies to an Ask are followed by a guided conversation that stops when the questions are
answered, hands anything unexpected to the operator, and can be reviewed before every send.
That is specified and built in `conversations`; this spec covers only the questions and the
Ask.

## Decisions made

1. **Name of the charter feature:** "Guidance Prompt" (see `guidance-prompt`).
2. **Charter simplification:** one editable prompt, with the model's interview as an
   optional helper (see `guidance-prompt`).
3. **Hands-off conversations:** allowed, with review before send on by default (see `conversations`).
