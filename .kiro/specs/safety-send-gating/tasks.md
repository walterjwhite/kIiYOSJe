# Tasks — safety and send gating

Source of truth for open work is GitHub Issues (`safety-gate` label). Items below
are checked only when shipped and tested.

- [x] 1. Gates and pause exist and are tested with a fake adapter (STATUS.md P4)
- [x] 2. One-gate-off matrix test (issue: "Prove each send gate blocks a send on its own") (done: `send-gates.test.ts` closes each of the five gates alone and checks that only it blocks)
- [x] 3. Gates re-checked at send time with a test that flips a gate in between (done: `send-gates.ts` reads every gate again just before the claim, re-reading the Direction from the database; `autosend.test.ts` pauses, moves the Direction off `send`, and turns the Sending switch off while the draft is written)
- [x] 4. `send_intent` table, idempotency key, and crash-recovery test (issue: "Make sends idempotent and recoverable") (done without a separate table: the action row moves `proposed` to `sending` in one atomic update with an `action.send_intent` event carrying the key `mind-send-<id>`, before the provider call; at start an interrupted send becomes `failed` with `action.send_interrupted` and is never retried by itself. `send-intent.ts`, `send-intent.test.ts`, `action-send-routes.test.ts`. The providers take no idempotency key, so the claim is what prevents a duplicate)
- [ ] 5. Injection corpus of at least 20 fixtures (issue: "Add a prompt-injection regression corpus") (partial: scanForInjection in packages/pipeline/src/injection.ts, injection.test.ts, conversation-injection.test.ts; fewer than 20 fixtures)
- [x] 6. Model failure defers, never absorbs or sends (see model-bounds issue) (done: packages/pipeline/src/ingest.ts, deferred-retry.test.ts "stored, not absorbed, and not judged": no thought, no action, signal stays new)
- [ ] 7. Demo data cannot reach a real adapter (issue: "Demo data can never reach a real adapter") (partial: liveAdaptersAllowed refuses live adapters on demo.db, packages/server/src/index.ts, index.test.ts; demo replay uses a no-op adapter in packages/demo-data/src/replay.ts but no test asserts it cannot reach a real one)
- [x] 8. Audit rows carry gate results, model id, prompt version (done: gate results on `action.send_intent`, `action.send_blocked`, `action.send_refused`, and `signal.processed` (`sendGates`); prompt versions and model on the action row for pipeline, conversation, and question drafts)
- [x] 9. Approve-after-edit requires fresh approval (done: an approval carries the fingerprint of the draft on screen (`bodyHash`); a different current text is refused with `draft_changed`, and an edited draft approved without one with `approval_required`. Steering a draft counts as an edit. `action-send-routes.test.ts`)
- [ ] 10. No real adapter can send yet; verify one end to end against a live account in observe, then send (blocked on live-account verification)
