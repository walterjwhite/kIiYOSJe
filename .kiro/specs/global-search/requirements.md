# Requirements — global search

Issue #69. Recall across the ledger: the Queue's client-side filter only covers
what a card shows, and every other screen had no way to find anything. FTS5
(migration 0023) indexes six entity types; `GET /search` answers grouped,
bm25-ranked hits; the extension's Search panel renders them.

## Requirement 1 — The index

1. Migration `0023_search_fts` SHALL create `search_fts` as an FTS5 table with
   columns `entity_type UNINDEXED`, `entity_id UNINDEXED`, `title`,
   `at UNINDEXED`, `body`, backfill every covered row, and install sync
   triggers on the source tables.
2. Triggers SHALL cover `AFTER INSERT`, `AFTER DELETE`, and
   `AFTER UPDATE OF <searchable columns>` for `signals`, `thoughts`,
   `directions`, `goal_questions`, `actions`, and `events`. The `events`
   triggers SHALL index only `kind = 'journal.note'` rows.
3. `UPDATE OF` column lists SHALL name only the columns the index reads, so
   unrelated writes do not reindex.
4. The corpus SHALL be: signals (title = subject, fallback sender), goals
   (thoughts), directions, goal questions, actions, and journal notes.
   Learnings (`*.md` files) SHALL NOT be indexed.

## Requirement 2 — Reconcile

1. `reconcileSearchIndex(db)` in `@mind/core` SHALL delete `search_fts` rows
   whose `(entity_type, entity_id)` no longer exists in the source table —
   for notes, rows whose event is no longer `journal.note` — and SHALL run
   once at server startup after migrations. Foreign-key cascades do not fire
   DELETE triggers, so this is the safety net.

## Requirement 3 — Querying

1. `buildMatchQuery` SHALL split `q` on whitespace, double-quote each term
   (inner `"` escaped), join with `OR`, and drop terms with no letters or
   digits. Empty or punctuation-only queries SHALL return empty groups
   without querying.
2. `search(db, q, limit)` SHALL run `search_fts MATCH ?` ordered by
   `bm25(search_fts)` then `at` desc, and SHALL return
   `snippet(search_fts, 4, '<mark>', '</mark>', '…', 48)` excerpts.
3. Results SHALL be grouped in the fixed order signal, goal, direction,
   question, action, note; hits SHALL carry only `id`, `title`, `snippet`,
   `at`; each group SHALL be capped at `limit` (default 20).

## Requirement 4 — The route

1. `GET /search?q=&limit=` SHALL return `{ groups: [{ type, hits }] }`,
   omitting empty groups. `limit` SHALL default to 20 and clamp at 50.
2. The route SHALL require the `read` device scope (GET needs no
   `deviceAccess` entry).

## Requirement 5 — The extension

1. A Search item SHALL appear in `nav-items.ts` (`NAV_ITEMS` + `ORDER`), and a
   search input SHALL be pinned at the top of the nav sidebar, opening the
   Search panel with the query after a ~250 ms debounce (Enter sends at once).
2. `mind.search` SHALL open `search-panel.ts`, a `SectionPanel` that queries
   `GET /search` and renders grouped results.
3. Hit activation SHALL be: `signal` → `mind.signal.open`, `goal` →
   `mind.goal.open`; `direction`, `note`, `question`, `action` navigate to
   `mind.directions`, `mind.journal`, `mind.queue` respectively.
4. Snippets SHALL be HTML-escaped with only the `<mark>` tags restored.

## Requirement 6 — Docs

`DIRECTION.md` SHALL record that FTS5 now exists for operator recall while
agent-side retrieval stays a non-goal; `CHANGELOG.md` SHALL carry the entry.
