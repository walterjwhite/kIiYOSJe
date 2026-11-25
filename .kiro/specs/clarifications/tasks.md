# Tasks — clarifications

Status: built and tested: the table, the routes, model suggestions, Ask into
the Queue, the sent and discarded hook, and the Questions tab. Not yet run against a real
model or a real mailbox. Conversations are in `conversations`.

- [x] 1. Decide the open questions: name (Guidance Prompt), simplification, hands-off sends.
- [x] 2. Migration `0017_goal_questions.sql`, drizzle table, cascade test.
- [x] 3. Routes: list, add, edit, drop and restore, answered, reorder; illegal moves refused.
- [x] 4. `clarify.ts`: suggest more questions (delimited input, zod output, dedupe, failure as a
      recorded outcome); `"clarify"` added to `ModelOperation`.
- [x] 5. `POST .../ask`: one proposed outbound action from the open questions; copyable text
      when the adapter cannot send; empty list refused; no double ask while one waits.
- [x] 6. Hook: a sent or discarded action updates its questions.
- [x] 7. Extension: Questions tab on the goal page.
- [x] 8. Docs: `privacy-data.md` row, `CHANGELOG.md`.
- [ ] 9. Injection corpus cases for question suggestion (the delimiter test exists; the corpus does not yet). (open: clarify.test.ts has the delimiter test; no injection corpus for suggestions)
- [ ] 10. Mark questions answered from a reply (operator confirms) and show "3 open, 1 asked" on Details. (open: no mark-answered-from-reply or "3 open, 1 asked" display found)
- [x] 11. Conversations (see `conversations`).
