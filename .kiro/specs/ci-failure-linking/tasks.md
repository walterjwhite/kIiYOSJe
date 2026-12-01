# Tasks — link CI and build-failure signals to the Goal or PR they belong to

Status: not started here. The spec was opened as issue #55 and the design landed;
a pull request implements this list, so the boxes stay unchecked until it merges.
Nothing in this repository's source does this work yet (`extractWorkContext` does
not exist), which is why a judge looking for the code finds none.

- [ ] 1. `extractWorkContext()` in `packages/pipeline/src/work-context.ts` with fixture tests (GitHub notification, CircleCI, GitHub Actions shapes; negative cases)
- [ ] 2. `work-link.ts`: Goal-by-githubKey lookup, repo-slug fallback with auto-vs-suggest decision, `signal.link_suggested` event kind
- [ ] 3. Ingest phase wiring: run extraction + linking after the existing link step; respect `autolinkSettings` for auto-links only
- [ ] 4. API: `POST /signals/:id/link-suggestion` confirm, dismiss endpoint, `workContext`/`linkSuggestion` on signal detail
- [ ] 5. Extension: work-context line on signal detail and Queue; confirm/dismiss affordance beside the link picker
- [ ] 6. Docs: README signal/link section, `privacy-data.md` (work data stays local), CHANGELOG, DIRECTION.md if Direction behaviour is described
- [ ] 7. `npm run lint && npm run test:coverage && npm run license:check && node scripts/check-secrets.mjs`
