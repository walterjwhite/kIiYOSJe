# Tasks — link CI and build-failure signals to the Goal or PR they belong to

Status: implemented on `agent/87-implement-ci-build-failure-signal-linkin` (PR #97,
refs #87). The spec was opened as issue #55 and the design landed; this list is
checked because the code and its tests are on that branch and pass there. Merge
order matters: until PR #97 merges, `main` has no `extractWorkContext` and the
boxes below describe the branch, not the default branch.

- [x] 1. `extractWorkContext()` in `packages/pipeline/src/work-context.ts` with fixture tests (GitHub notification, CircleCI, GitHub Actions shapes; negative cases)
- [x] 2. `work-link.ts`: Goal-by-githubKey lookup, repo-slug fallback with auto-vs-suggest decision, `signal.link_suggested` event kind
- [x] 3. Ingest phase wiring: run extraction + linking after the existing link step; respect `autolinkSettings` for auto-links only
- [x] 4. API: `POST /signals/:id/link-suggestion` confirm, dismiss endpoint, `workContext`/`linkSuggestion` on signal detail
- [x] 5. Extension: work-context line on signal detail and Queue; confirm/dismiss affordance beside the link picker
- [ ] 6. Docs: README and CHANGELOG are done; `privacy-data.md` is not updated.
      That file is policy steering, so it needs `human-approved-scope` on the issue.
      DIRECTION.md needs no change: linking adds no Direction behaviour.
- [x] 7. `npm run lint && npm run test:coverage && npm run license:check && node scripts/check-secrets.mjs`
