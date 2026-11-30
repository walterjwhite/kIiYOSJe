# Tasks — time blocks

- [x] 1. Migration 0023: `time_blocks` table (`thought_id` FK `ON DELETE CASCADE`, `starts_at`/`ends_at`, `note`), schema entry, journal
- [x] 2. Request schema `CreateTimeBlockRequestSchema` (ISO datetimes, optional note)
- [x] 3. Routes: `GET/POST /thoughts/:id/blocks`, `DELETE /thoughts/:id/blocks/:blockId`; `block.created`/`block.deleted` events (ids only); blocks deleted on PATCH out of `goal` state
- [x] 4. Close paths: blocks deleted on `/goals/:id/done` (same transaction, sub-goals included), `/goals/:id/prune` drop; hard delete covered by the FK cascade
- [x] 5. Extension: `time-blocks.ts` pure helpers (datetime-local → ISO, range validation, local range formatting) + unit tests
- [x] 6. Goal detail panel: Time blocks section on Details — list, add form, delete per block; host tests through the real routes
- [x] 7. `CHANGELOG.md` entry
