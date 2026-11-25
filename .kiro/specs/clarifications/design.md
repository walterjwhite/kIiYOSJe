# Design — clarifications

Status: built.

## Data

New table `goal_questions` (migration `0017_goal_questions.sql`, or the next number):

| Column | Notes |
| --- | --- |
| `id` | text primary key |
| `thought_id` | FK to `thoughts`, `ON DELETE CASCADE`, indexed |
| `text` | the question, at most 300 characters |
| `author` | `operator` or `model` |
| `status` | `suggested`, `open`, `asked`, `answered`, `dropped` |
| `position` | integer, the operator's order |
| `action_id` | the outbound action that carried it, nullable |
| `answer_signal_id` | the signal that answered it, nullable |
| `created_at`, `updated_at`, `asked_at`, `answered_at` | ISO-8601 UTC |

`DELETE /goals/:id` already lists the ids it removes. Cascade handles the questions;
the delete test gains a case.

## Routes (all need the bearer token, bodies validated with zod)

```
GET    /thoughts/:id/questions              list, by position
POST   /thoughts/:id/questions              add one (operator)
PATCH  /thoughts/:id/questions/:qid         edit text, status (open|dropped|answered), position
POST   /thoughts/:id/questions/suggest      model suggestions, body { signalId? }
POST   /thoughts/:id/questions/ask          body { signalId }; creates the outbound draft
```

`suggest` returns the stored `suggested` rows. `ask` returns the action id, or
`{ postable: false, text, reason }` when the chosen signal's adapter cannot send.

## Asking uses the existing reply path

`ask` creates an `actions` row exactly as a drafted reply does: `kind: "reply"`,
`status: "proposed"`, payload `OutboundDraft` with `to`, `threadId`, and
`replyToExternalId` taken from the chosen signal and `body` as the numbered list.
Approval, gates, idempotency, and the "recorded before the provider call" rule are the
existing code. Nothing new can send.

Linking questions to the action: `goal_questions.action_id`. A small hook where an
action becomes `sent` or `discarded` updates the linked questions (`asked` or back to
`open`). The hook is a pure function over the action id, so it is unit-tested alone.

## Suggesting

`clarify.ts` in `@mind/pipeline`, modelled on `charter.ts`:

- Input: goal title and notes, current questions, the clipped text of one linked
  signal.
- Prompt wraps the signal text in `<signal>` and strips the closing delimiter, as the
  charter and learning-draft modules do.
- Output schema: `{ questions: string[] }`, at most 5 items of at most 300 characters.
  Duplicates against the list are dropped in code.
- `generateStructured` with `operation: "clarify"` (add to `ModelOperation`).
- Failure is a recorded outcome: the route answers 502 with the error class and status
  code only, like the charter route.

## Marking answered

v1: the operator marks a question answered from the list. A later step may add "this
reply seems to answer questions 2 and 3" from the model, which the operator confirms.
The model cannot change a status.

## Extension

A new **Questions** tab on the goal page, next to Details, Signals and Charter. Rows
show the question, an author badge, and a status. Controls: add, edit in place, drop,
Suggest more, Ask (with a picker for which linked signal to reply to). The goal's
Details tab shows "3 open, 1 asked" with no badge elsewhere.

## Safety review

- Recipient is derived from a signal row, never from model output or question text.
- The send needs the operator's approval in the Queue and all gates. A Direction's
  `autonomy: send` is not consulted.
- Model output is parsed with zod, delimited on input, and cannot set a status.
- Logs and events hold ids and counts only.

## Tests

- Table, cascade on goal delete, ordering, status transitions (illegal ones refused).
- `suggest`: stub model returns duplicates, an over-long item, and hostile text; only
  clean new items are stored as `suggested`. A failing model leaves the list unchanged.
- `ask`: creates one proposed action with the numbered body and the signal's recipient;
  an empty list refuses; a non-sending adapter returns the copyable text and creates no
  action; a hostile question cannot change the recipient.
- Sent and discarded hooks move questions to `asked` and back to `open`.
- Extension host test: add, suggest, ask, and the Queue shows the draft.
- Privacy: no question text in events or logs.

## Conversations

See `conversations`. An Ask starts one, and sending or discarding its message updates both the questions and the conversation.

## Not in this spec

Free-form model-written messages; closing a goal when everything is answered.
