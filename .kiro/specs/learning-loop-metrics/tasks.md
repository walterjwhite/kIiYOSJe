# Tasks — learning loop and metrics

- [x] 1. Learning loop and insight modules exist with tests; acceptance returns a YAML edit
- [x] 2. `/metrics` route exists (contents to be verified against this spec)
- [ ] 3. Weekly ratio with null on zero Thoughts, 4-week series (issue: "Expose the weekly signals-to-thoughts ratio") (partial: weeklyCoverage in packages/pipeline/src/coverage.ts and GET /metrics/coverage give ratio = null on zero thoughts; coverage.test.ts asserts null only when there is no traffic at all, and the route is not GET /metrics with a 4-week default)
- [ ] 4. Direction coverage figure (partial: GET /metrics/coverage reports absorb rate over explicit Directions plus an excludedFallback count; not the share matched by an authored Direction, no route test)
- [ ] 5. `correction` events and false-absorb rate (open: no correction events; link-quality.ts covers link corrections only)
- [ ] 6. Warning when ratio and false-absorb rate rise together (open: no warning in metrics output)
- [x] 7. Rejected proposals are not re-proposed within the period (fixed 30 days; configurable period is open, see `learnings-files` task 12)
- [ ] 8. Dated series kept for the write-up; negative findings recorded in STATUS.md (open: no dated series stored)
- [x] 10. A suggested new Direction is a drafted Direction built from how the sender's messages were handled (requirement 4.5); model wording with a rule-based fallback, observe-only. Not yet run against a live model.
- [x] 9. Labelled evaluation set and harness with recorded model output (`.kiro/specs/eval-harness`). A live-model run is still to do (eval-harness task 9).
