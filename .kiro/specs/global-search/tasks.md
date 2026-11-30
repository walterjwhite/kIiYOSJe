# Tasks — global search

- [x] 1. Migration 0023 `search_fts`: FTS5 table, backfill, sync triggers (`packages/core/migrations/0023_search_fts.sql`)
- [x] 2. `packages/core/src/search.ts`: `buildMatchQuery`, `groupSearchHits`, `search`, `reconcileSearchIndex`; export from `index.ts`; reconcile at `openDb` startup
- [x] 3. `GET /search` route (`packages/server/src/routes/search.ts`), mounted in `app.ts`
- [x] 4. Extension: `search-view.ts` (pure render + `hitTarget`), `search-panel.ts`, Search nav item, sidebar search input (250 ms debounce), `mind.search` command + package.json entry
- [x] 5. Tests: migration/trigger coverage (`db/search-fts.test.ts`), query/grouping/reconcile (`search.test.ts`), route (`search-routes.test.ts` incl. paired-device read scope), view (`search-view.test.ts`)
- [x] 6. Docs: `DIRECTION.md` deferral note, this spec, `CHANGELOG.md`
- [ ] 7. Follow-up (not this issue): per-item open commands for directions/questions/actions/notes
