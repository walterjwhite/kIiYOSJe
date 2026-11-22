# Tasks — goal charters

Status: the charter is a working exchange on the server. `POST .../ask` asks the
model for the next step — one question, a drafted Direction at `observe`, or an
insufficient answer naming what is missing — and stores it on the row. Nothing is
in the extension yet: the panel (task 10) and the confirmations (task 8) are the
next visible work, and without them the API is only reachable with `curl`.

- [x] 1. Migration `0015_goal_charters.sql`: `charters` (thought FK cascade,
      `scope`, nullable `signal_id`, status, question count, turns JSON, draft JSON),
      the drizzle table, the zod schemas, and the naming rule from Requirement 8.
- [x] 2. `POST /thoughts/:id/charters` (goal-only, 422 naming the state otherwise),
      `GET` by Thought and by id; events `charter.created` with ids only. Landed
      without a general `PATCH`: status moves through `turns`, `accept` and
      `abandon` so no caller can jump `collecting` to `accepted`. A second charter
      is allowed and the previous one stays readable; "one active charter" is a
      panel rule, not a constraint.
- [x] 3. Question budget: three questions maximum, `question_count` persisted, a
      fourth refused by the route rather than by prompt wording. The model's own
      questions now come from `POST .../ask` (`packages/pipeline/src/charter.ts`):
      at the cap the request must be a proposal or `insufficient`, and a fourth
      question is turned into `insufficient` in code, whatever the model returns.
      `insufficient` is stored as a model note so the panel can show it; the event
      carries ids and the count, never the text.
- [x] 4. Proposal builder: the draft is validated by `DirectionConfigSchema`, refused
      unless `autonomy: observe`, stored on the charter as `draft`, and emitted as a
      `DirectionProposal` (`kind: "new"`, `field: "direction"`, `source: "charter"`).
      The model never supplies `autonomy`: `toDirection` sets `observe` by
      construction, and `/propose` still refuses anything else. Recipients need no
      check: a Direction config has no recipients field.
- [x] 5. Proposal reuse: charter proposals carry `charterId`; accepting, abandoning or
      editing the charter resolves the pending one (`accepted`, `rejected`,
      `superseded`) with no 30-day cooldown, and `/proposals` reports
      `source: "charter"` with zeroed evidence.
- [x] 6. `POST /directions/preview` accepts exactly one of `directionId` or `draft`;
      the draft is matched in memory by the same scope rules as a stored Direction,
      writes no `directions` row and no file, and records `direction.previewed` with
      `source: "charter"` and no draft text. Both-given and neither-given are 400.
- [ ] 7. Charter turns in prompts: `charterForPrompt` produces the delimited
      `<charter>` block, strips the closing delimiter and keeps to the budget it is
      given. It is used by the charter's own call. It is NOT yet wired into
      `classify()`/`draft()`: that needs a draft regenerated for a goal-linked
      signal, which arrives with steering (task 9). Do not claim this is done.
- [ ] 8. Confirmation before discarding: preview close asks and keeps the draft;
      abandon and new-charter-over-unaccepted-draft ask with "keep for later" and
      "discard". The storage half is done (the draft lives on the row, so closing
      loses nothing); the confirmations are extension work.
- [ ] 9. Per-message steer: regenerate one pending action with an operator note,
      recorded as an event; not carried to the next signal; second identical steer
      offers promotion to a goal charter. No route regenerates a draft today, so
      this is the next server task before the panel can steer anything.
- [ ] 10. Goal panel tab: current question or proposal, answers labelled by author,
      preview, accept, abandon. No free-form history. `goal-detail-panel.ts` already
      has `details`/`signals` tabs to add a third beside.
- [x] 11. Retention: charter turns and the unaccepted draft age out under the same
      setting as signal bodies (`runRetention`). The row, status, authors and times
      stay; the text becomes `[redacted after Nd]` and the event records the count.
- [ ] 12. Docs: README, `CHANGELOG.md` (user-visible), `structure.md`,
      `privacy-data.md` retention note, and the goal panel section of the demo script.
      `CHANGELOG.md` has the charter API; the rest waits for the panel.
- [ ] 13. Live-model check that a charter changes what the Direction proposes without
      granting a capability. Unit tests show the text reaches the prompt, not that a
      model follows it.
- [ ] 14. Eval: run the labelled set against a charter-derived Direction before the
      feature is recommended (`eval-harness`). Not runnable today; the harness is not
      built.
- [ ] 15. Decision, not yet scheduled: convert the goal panel to a custom editor so the
      editor tab's close button can prompt on an unaccepted draft
      (`CustomEditorProvider` with `isDirty`). Only worth doing if task 8's
      keep-for-later proves insufficient in use.
