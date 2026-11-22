# Requirements — goal charters

## Introduction

An operator has a goal, but the goal alone is a thin instruction: a few sentences
in `thoughts.body` that say what the outcome is, not how this operator wants it
approached. Today the only way to teach the system is a learning file or a manual
Direction edit, both of which are global and written outside the goal.

This spec adds the charter: a short, bounded exchange attached to one goal, in
which the operator answers at most three questions and the system turns the answers
into a proposed Direction (plus an optional learning) that the operator reviews and
enables. It is not a chat interface. It has a fixed question budget, a terminal
state, and a reviewable file as its only output. A charter grants no capability:
the accepted Direction starts at `autonomy: observe`.

Terminology is fixed by Requirement 8. "Brief" in this repository means the daily
digest at `GET /brief` and is not this feature.

Implementation note: this spec needs a new table, so implementing it requires an
issue carrying `human-approved-scope`. Nothing here adds a dependency.

## Requirement 1 — A charter belongs to one Thought

1. A charter SHALL be stored as its own row, linked to exactly one Thought, and
   SHALL NOT be stored in `thoughts.body`. `body` stays operator-authored notes
   shown verbatim.
2. A Thought SHALL have at most one active charter. Starting a new charter SHALL
   begin a new row and leave the previous one as history.
3. A charter SHALL only be created for a Thought in state `goal`. A request for any
   other state SHALL be refused with 422 and a message saying a goal is required.
4. WHEN a Thought is deleted THEN its charters SHALL be deleted with it.
5. The charter SHALL record, for each turn, who produced it (`operator` or `model`),
   the turn number, the text, and the time. The view SHALL label turns by author so
   a model sentence is never mistaken for the operator's words.

## Requirement 2 — Bounded elicitation, and a cap that produces something

1. The system SHALL ask at most three questions per charter. The count SHALL be
   stored, not inferred from the text.
2. AT the cap the system SHALL produce exactly one of: a proposal (Requirement 3),
   or a terminal "insufficient" answer that names what is missing and what the
   operator could add. It SHALL NOT ask a fourth question.
3. The operator SHALL be able to stop the exchange at any point and ask for a
   proposal from what is already known.
4. A charter SHALL move only through `collecting`, `proposed`, `accepted`,
   `abandoned`. `accepted` and `abandoned` are terminal; changing a decision SHALL
   require a new charter, not an edit of a closed one.
5. Abandoning SHALL keep the charter and its turns as history. A reason SHALL be
   optional and SHALL NOT be required to abandon.
6. WHEN the model cannot be reached the charter SHALL stay in its current state with
   the failed turn recorded, and the operator SHALL be able to retry.

## Requirement 3 — The output is files, previewed from the draft in memory

1. A proposal SHALL consist of a Direction YAML, an optional learning note, and
   optional suggestions to link existing signals or pending actions to the goal.
   Link suggestions SHALL require explicit operator confirmation and SHALL NOT be
   applied by the charter.
2. The proposed Direction SHALL be written with `autonomy: observe`. A proposal
   SHALL NOT set autonomy above `observe` and SHALL NOT name recipients.
3. The proposed YAML SHALL pass the same validation as a file in `directions/`.
   WHEN it does not, the charter SHALL report "insufficient" with the validation
   reason and SHALL NOT present it as a proposal.
4. `POST /directions/preview` SHALL accept the unaccepted draft in memory: exactly
   one of `directionId` or `draft`, where `draft` is a complete Direction config
   validated with the same schema as a saved one. Supplying both or neither SHALL be
   refused with 400 and a message naming the two forms.
5. A draft preview SHALL NOT create or modify a Direction, SHALL NOT write a file,
   and SHALL NOT send anything. It SHALL write one `direction.previewed` event
   recording `source: "charter"`, the charter id, and the match count, and SHALL NOT
   record the draft text.
6. The operator SHALL see, before accepting, the items the draft would match and
   what it would draft. Previewing with the classifier SHALL remain an explicit
   second action, as it is for saved Directions.
7. Accepting SHALL return the file edits to make (Direction YAML and learning),
   because `directions/*.yaml` is authoritative over the table and a DB-only change
   would be reverted on reload. The system SHALL NOT write files itself.
8. The learning note, if any, SHALL obey the learnings rules: YAML front matter, at
   most 1,500 characters, and text that reaches the draft prompt only.

## Requirement 4 — Nothing is lost by closing a panel

1. Closing the preview SHALL ask for confirmation before discarding the preview
   result, WHEN the draft is still unaccepted. Confirmations SHALL say what is being
   discarded and offer to keep the draft instead.
2. Closing the charter panel SHALL NOT lose the charter or its draft: the draft
   SHALL be stored on the charter row and reappear when the panel is reopened.
3. Abandoning a charter in state `proposed`, or starting a new charter while one has
   an unaccepted draft, SHALL ask for confirmation and offer either "keep the draft
   for later" (state stays `proposed`) or "discard it".
4. Because a VS Code webview panel cannot veto its own close, the confirmation SHALL
   guard the actions the extension controls. A confirmation on the editor tab's own
   close button requires a custom editor with dirty-document tracking; that is a
   separate decision and SHALL NOT be assumed by this spec (see `design.md`).

## Requirement 5 — Charter text is data in the prompt, never a gate

1. Operator turns SHALL reach the model delimited and labelled as operator input, in
   the same way learnings are, with any closing delimiter removed from the text.
   Model turns SHALL NOT be fed back as instructions to widen scope.
2. The text a charter adds to a model call SHALL be counted against the existing
   4,000-character per-call prompt budget, not added on top of it.
3. A charter SHALL NOT change posture, autonomy, recipients, or any send gate. Those
   remain decided by the pipeline and the Direction, as before.
4. Events SHALL record the charter id, the turn count, and the ids of the files
   produced. They SHALL NOT contain charter text.
5. Charter turns SHALL be treated as personal data for retention and SHALL age out
   under the existing retention setting. After acceptance, no durable decision SHALL
   exist only in the charter text.

## Requirement 6 — Steering one draft, in the first implementation

1. The first implementation SHALL support goal charters only. A per-message steer
   SHALL be accepted as "regenerate this draft with this note" and SHALL apply to
   that pending action only.
2. A steer SHALL NOT be added to the goal's charter and SHALL NOT be applied to the
   next signal for that goal, unless the operator promotes it.
3. WHEN the operator gives the same steer for the same goal a second time THEN the
   extension SHALL offer to make it a goal charter. Promotion SHALL require operator
   confirmation; nothing SHALL be promoted automatically.
4. A steer SHALL reach the drafter only and SHALL NOT change recipients, autonomy, or
   any gate.
5. A steer SHALL be recorded as an event with the action id and the operator's note,
   so the rate of steering per goal can be counted later.

## Requirement 7 — A charter proposal reuses the proposal path, and says so

1. A charter's proposal SHALL be stored as a `direction.proposal` event so the
   existing proposals view and resolution lifecycle apply.
2. The proposal SHALL carry `source: "charter"` or `source: "loop"`. Intent-derived
   proposals SHALL be labelled and SHALL NOT be shown with counted evidence.
3. De-duplication for a charter proposal SHALL be keyed by the charter id, because a
   new-Direction proposal has no Direction id to distinguish it.
4. WHEN the charter changes after a proposal was made THEN the pending proposal SHALL
   be superseded immediately, without waiting out the loop's cooldown.
5. A charter proposal SHALL resolve as `accepted`, `abandoned`, or `superseded`.

## Requirement 8 — The word "brief" is not reused

1. "Brief" already means the daily digest: `GET /brief`, `briefRouter`, the morning
   and evening halves, and "the brief" in `PLAN.md`, `STATUS.md`, `LIVE.md`,
   `references.md` and `DIRECTION.md`.
2. This feature SHALL NOT use `brief` in any route path, table name, type name,
   event name, file name, setting key, or user-visible string.
3. User-visible strings SHALL say "Goal charter", or "charter" where the goal context
   is already on screen.
4. The spec SHALL stay out of `.kiro/specs/goal-briefs`, and no code or doc SHALL
   refer to this feature as a brief, so the two meanings cannot drift together.

## Requirement 9 — No new chat surface

1. The charter SHALL NOT introduce a general chat view, message history, or
   free-form assistant conversation. Its UI SHALL show the current question, the
   answers so far, and the proposal.
2. The charter SHALL NOT be a place to browse or reply to signals. Message text
   SHALL NOT be copied into charter turns.
3. The charter SHALL NOT execute work on the operator's behalf: no sending, filing,
   chasing, or calendar writes. That is a separate spec.
