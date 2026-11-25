# Tasks — conversations

Status: built and unit-tested with fake adapters and a stubbed model. Not run against a real
mailbox or model.

- [x] 1. Migration `0018`, drizzle tables, `ConversationState`, `clarify.yml` settings and `/admin/clarify`.
- [x] 2. `conversation.ts`: start, find, classify, answer, closing, hand back, limits, expiry.
- [x] 3. Seam in `ingest` (after dedupe, before match).
- [x] 4. Hooks on send and discard; pending answers confirmed on send.
- [x] 5. Review before send, and automatic send only under every gate; fixed text and accepted questions only.
- [x] 6. Trust threshold for suggested questions, from the operator's own decisions.
- [x] 7. Routes: `GET` and `PATCH /thoughts/:id/conversation`.
- [x] 8. Extension: conversation box with Take over, Resume, Stop; Settings section.
- [x] 9. `privacy-data.md`, `CHANGELOG.md`.
- [x] 10. Injection corpus cases for replies (`conversation-injection.test.ts`), tripwire before the model, and plain-text-only follow-ups.
- [x] 11. A Settings panel host test for "Questions and conversations".
- [ ] 12. Run against a real mailbox with review before send on, then off for one thread.
- [x] 13. Surface an expired conversation once, in the Digest under Time-sensitive (not the Queue), until dismissed or 14 days pass (`time-sensitive.ts`, `digest-time-sensitive.test.ts`).
