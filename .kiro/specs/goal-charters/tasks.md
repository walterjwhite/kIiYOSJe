# Tasks — goal charters

Status: tasks 1–6 landed on `agent/7-goal-charters` as server and core work.
Tasks 7–15 are not started. What exists is the API; a charter cannot ask its own
questions yet, because the model call that produces turns is task 7 and is not
wired. Nothing here is in the extension.

- [x] 1. Migration `0015_goal_charters.sql`: `charters` (thought FK cascade,
      `scope`, nullable `signal_id`, status, question count, turns JSON, draft JSON),
      the drizzle table, the zod schemas, and the naming rule from Requirement 8.
- [ ] 2. `POST /thoughts/:id/charters` (goal-only, 422 naming the state otherwise),
      `GET` by Thought and by id; events `charter.created` with ids only. Landed
      without a general `PATCH`: status moves through `turns`, `accept` and
      `abandon` so no caller can jump `collecting` to `accepted`. A second charter
      is allowed and the previous one stays readable; "one active charter" is a
      panel rule, not a constraint.
- [ ] 3. Question budget: three questions maximum, `question_count` persisted, a
      fourth refused by the route rather than by prompt wording. Landed the count and
      the refusal (`422 { error: "question cap reached", max: 3 }`). Not landed: the
      model-produced questions and the `insufficient` answer naming what is missing.
- [x] 4. Proposal builder: the draft is validated by `DirectionConfigSchema`, refused
      unless `autonomy: observe`, stored on the charter as `draft`, and emitted as a
      `DirectionProposal` (`kind: "new"`, `field: "direction"`, `source: "charter"`).
      Recipients need no check: a Direction config has no recipients field.
- [x] 5. Proposal reuse: charter proposals carry `charterId`; accepting, abandoning or
      editing the charter resolves the pending one (`accepted`, `rejected`,
      `superseded`) with no 30-day cooldown, and `/proposals` reports
      `source: "charter"` with zeroed evidence.
- [x] 6. `POST /directions/preview` accepts exactly one of `directionId` or `draft`;
      the draft is matched in memory by the same scope rules as a stored Direction,
      writes no `directions` row and no file, and records `direction.previewed` with
      `source: "charter"` and no draft text. Both-given and neither-given are 400.
- [ ] 7. Charter turns in prompts: delimited, delimiters stripped, charged against the
      existing 4,000-character budget; prompt unchanged when there is no charter.
- [ ] 8. Confirmation before discarding: preview close asks and keeps the draft;
      abandon and new-charter-over-unaccepted-draft ask with "keep for later" and
      "discard". The storage half is done (the draft lives on the row, so closing
      loses nothing); the confirmations are extension work.
- [ ] 9. Per-message steer: regenerate one pending action with an operator note,
      recorded as an event; not carried to the next signal; second identical steer
      offers promotion to a goal charter.
- [ ] 10. Goal panel tab: current question or proposal, answers labelled by author,
      preview, accept, abandon. No free-form history.
- [ ] 11. Retention: charter turns age out under the existing setting; after acceptance
      only the files and the event remain.
- [ ] 12. Docs: README, `CHANGELOG.md` (user-visible), `structure.md`,
      `privacy-data.md` retention note, and the goal panel section of the demo script.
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
