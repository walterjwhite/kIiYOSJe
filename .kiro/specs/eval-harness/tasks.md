# Tasks — evaluation harness

- [x] 1. Fixture schema and loader (`src/eval/fixtures.ts`), invalid file fails with its path
- [x] 2. Pure metrics with empty-denominator cases (`src/eval/metrics.ts`)
- [x] 3. Eval Directions and the first labelled fixtures (`packages/pipeline/eval/`)
- [x] 4. Runner over `ingest()` with per-fixture database and counting adapter (`src/eval/runner.ts`)
- [x] 5. Text and JSON report with model id, prompt versions, date (`src/eval/report.ts`)
- [x] 6. CLI with `--live` and `--json` (`src/eval/cli.ts`)
- [x] 7. CI guard test asserting the floors (`src/eval/eval.test.ts`)
- [x] 8. Docs: README commands, `ai-quality.md` commands, `STATUS.md`, `CHANGELOG.md`, `learning-loop-metrics` task 9
- [ ] 9. Live-model run on the default model, report recorded in the PR (manual, needs a running model). Not run.
- [x] 10. Candidate fixtures are written automatically for each signal pulled out of the digest (`eval-candidates.ts`, nightly and idle, invented text unless `MIND_DEV_REAL_FIXTURES` in development; `eval/cli.ts --fixtures`). Other kinds of misclassification (a wrongly absorbed signal the operator reopens) need `correction` events (`learning-loop-metrics` task 5) and are not covered.
- [ ] 10a. Review the first real candidates and promote the ones you agree with into `fixtures.json`
- [ ] 11. Compare a run with and without a learning (`learnings-files` task 10) (open: runner in packages/pipeline/src/eval has no learning on/off option)
- [x] 12. Fixture coverage expansion (issue #25): automated notifications Direction, out-of-office and calendar invites, thread follow-ups, commitments, deadline-carrying information, borderline confidence, sensitive-adjacent routine mail — 14 new fixtures, 59 total
