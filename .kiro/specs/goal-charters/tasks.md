# Tasks — goal charters

Status: the charter works end to end for one goal at a time. `POST .../ask` asks
the model for the next step — one question, a drafted Direction at `observe`, or
an insufficient answer naming what is missing — and the goal panel's **Charter**
tab drives it: question, answers by author, preview, accept, abandon, and
confirmations before discarding. Charter answers reach classify and draft for
messages already linked to the goal, and a queue reply can be steered with one
note. A host test drives the panel through the real server and a live local model
checked the prompt behaviour (`scripts/smoke-charter.mjs`). Left: the labelled
eval (14).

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
- [x] 7. Charter turns in prompts: `charterForPrompt` produces the delimited
      `<charter>` block, strips the closing delimiter and keeps to the budget it is
      given. `charter-context.ts` reads the newest charter for a goal, and for a
      thread it reads the newest charter among the goals an earlier message in that
      thread was linked to (a new thread has no link yet, so no block). `classify()`
      and `draft()` carry it; a redaction marker is never sent. Steering adds the
      same block for the action's goal.
- [x] 8. Confirmation before discarding: abandon asks, and starting a new charter
      over an unaccepted draft offers "Keep for later" or "Discard draft". The draft
      lives on the row, so closing the panel loses nothing; the preview is a computed
      result and keeps the draft by design. The tab's own close button still cannot
      prompt (task 15).
- [x] 9. Per-message steer: `POST /actions/:id/steer` regenerates one proposed
      reply with an operator note, records `action.steer` with a note fingerprint
      (never the text), and leaves the action proposed. The note reaches only that
      call. A second identical note returns `repeatSteers` and the goal id, and the
      Queue detail offers to carry it into the goal charter.
- [x] 10. Goal panel tab: current question or proposal, answers labelled by author,
      preview, accept, abandon, start over. No free-form history: one answer box and
      the decision buttons. The derived state lives in `charter-view.ts`, tested
      without a webview.
- [x] 11. Retention: charter turns and the unaccepted draft age out under the same
      setting as signal bodies (`runRetention`). The row, status, authors and times
      stay; the text becomes `[redacted after Nd]` and the event records the count.
- [x] 12. Docs: `CHANGELOG.md`, `USAGE.md`, README (Queue and API), `structure.md`,
      the `privacy-data.md` charter row and prompt cap, and the demo script's goal
      panel beat.
- [x] 13. Live-model check: `node scripts/smoke-charter.mjs` runs two synthetic
      drafts against a throwaway Ollama config. Passed 2026-11-22 with qwen3:8b — the
      chartered reply changed and quoted the requested reference, and `decide()` for
      the same Direction at `observe` returned `shouldSend=false`. Not part of
      `vitest`, because tests must not call a real provider.
- [ ] 14. Eval: run the labelled set against a charter-derived Direction before the
      feature is recommended (`eval-harness`). Not runnable today; the harness is not
      built.
- [ ] 15. Decision, not yet scheduled: convert the goal panel to a custom editor so the
      editor tab's close button can prompt on an unaccepted draft
      (`CustomEditorProvider` with `isDirty`). Only worth doing if task 8's
      keep-for-later proves insufficient in use.
