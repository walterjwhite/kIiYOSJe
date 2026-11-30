/**
 * Global search over the ledger: an FTS5 index (`search_fts`, migration 0023)
 * kept in sync by SQL triggers, queried here for operator recall.
 *
 * The index covers signals, goals (thoughts), directions, goal questions,
 * actions, and journal notes — the six entity types the issue names.
 * Learnings are `*.md` files, not rows, and stay out.
 *
 * Privacy: query text and results stay on this machine. Nothing here logs,
 * and nothing here calls a model.
 *
 * See `.kiro/specs/global-search` and issue #69.
 */

import { type SQL, sql } from "drizzle-orm";
import type { Db } from "./db/client.js";

export type SearchEntityType = "signal" | "goal" | "direction" | "question" | "action" | "note";

/** The order groups are returned and shown, fixed by the issue. */
export const SEARCH_TYPES: readonly SearchEntityType[] = [
  "signal",
  "goal",
  "direction",
  "question",
  "action",
  "note",
];

export const SEARCH_TYPE_LABELS: Record<SearchEntityType, string> = {
  signal: "Signals",
  goal: "Goals",
  direction: "Directions",
  question: "Questions",
  action: "Actions",
  note: "Journal",
};

export interface SearchHit {
  readonly id: string;
  readonly title: string;
  /** Body excerpt with `<mark>…</mark>` around matches; may contain HTML. */
  readonly snippet: string;
  readonly at: string;
}

export interface SearchGroup {
  readonly type: SearchEntityType;
  readonly hits: SearchHit[];
}

export interface SearchResults {
  readonly groups: SearchGroup[];
}

/** One row as the FTS query returns it. */
export interface SearchHitRow {
  readonly entity_type: string;
  readonly entity_id: string;
  readonly title: string | null;
  readonly snippet: string | null;
  readonly at: string | null;
  readonly rank: number;
}

/** `body` is the fifth column of search_fts (entity_type, entity_id, title, at, body). */
const SNIPPET_COLUMN = 4;

/**
 * Turns free text into an FTS5 MATCH expression: each whitespace-separated
 * term becomes a double-quoted phrase (inner quotes doubled), joined with OR.
 * Terms with no letters or digits are dropped — the unicode61 tokenizer never
 * indexed them, so they can only produce an "fts5: syntax error". Returns
 * null when nothing searchable remains.
 */
export function buildMatchQuery(q: string): string | null {
  const terms = q
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => /[\p{L}\p{N}]/u.test(t));
  if (terms.length === 0) return null;
  return terms.map((t) => `"${t.replaceAll('"', '""')}"`).join(" OR ");
}

/**
 * Groups already-ranked FTS rows into the fixed type order, capping each
 * group at `limit`. Pure: the SQL ordering (bm25, then at desc) is preserved
 * inside each group.
 */
export function groupSearchHits(rows: readonly SearchHitRow[], limit: number): SearchResults {
  const groups = new Map<SearchEntityType, SearchHit[]>();
  for (const row of rows) {
    if (!(SEARCH_TYPES as readonly string[]).includes(row.entity_type)) continue;
    const type = row.entity_type as SearchEntityType;
    const hits = groups.get(type) ?? [];
    if (hits.length < limit) {
      hits.push({
        id: row.entity_id,
        title: row.title ?? "",
        snippet: row.snippet ?? "",
        at: row.at ?? "",
      });
      groups.set(type, hits);
    }
  }
  return {
    groups: SEARCH_TYPES.filter((t) => groups.has(t)).map((t) => ({
      type: t,
      hits: groups.get(t) ?? [],
    })),
  };
}

/**
 * Runs the search. Empty or punctuation-only queries return empty groups
 * without touching the index. `limit` is per group.
 */
export function search(db: Db, q: string, limit = 20): SearchResults {
  const match = buildMatchQuery(q);
  if (!match) return { groups: [] };
  const rows = db.all<SearchHitRow>(
    sql`select entity_type, entity_id, title,
        snippet(search_fts, ${SNIPPET_COLUMN}, '<mark>', '</mark>', '…', 48) as snippet,
        at, bm25(search_fts) as rank
      from search_fts
      where search_fts match ${match}
      order by rank, at desc`,
  );
  return groupSearchHits(rows, limit);
}

/**
 * The existence check each entity type must pass to stay in the index.
 * `note` additionally requires the event to still be a journal.note — an
 * event whose kind changed keeps its row in `events` but leaves the corpus.
 */
const SOURCE_EXISTS: Record<SearchEntityType, SQL> = {
  signal: sql`exists (select 1 from signals s where s.id = search_fts.entity_id)`,
  goal: sql`exists (select 1 from thoughts t where t.id = search_fts.entity_id)`,
  direction: sql`exists (select 1 from directions d where d.id = search_fts.entity_id)`,
  question: sql`exists (select 1 from goal_questions q where q.id = search_fts.entity_id)`,
  action: sql`exists (select 1 from actions a where a.id = search_fts.entity_id)`,
  note: sql`exists (select 1 from events e where e.id = search_fts.entity_id and e.kind = 'journal.note')`,
};

/**
 * Deletes index rows whose source row no longer exists (or, for notes, is no
 * longer a journal note). The triggers cannot see foreign-key cascades —
 * SQLite does not fire DELETE triggers for them — so this runs once at
 * startup after migrations as the safety net. Returns rows removed.
 */
export function reconcileSearchIndex(db: Db): number {
  let removed = 0;
  for (const type of SEARCH_TYPES) {
    removed += db.run(
      sql`delete from search_fts where entity_type = ${type} and not (${SOURCE_EXISTS[type]})`,
    ).changes;
  }
  return removed;
}
