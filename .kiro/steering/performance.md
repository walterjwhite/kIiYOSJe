---

## inclusion: auto

# Performance and resource use

`mind` is one process and one SQLite file on the operator's machine, running next
to an editor and possibly a local model. It must stay quiet on CPU, memory, and
disk. Performance work is driven by numbers, not guesses: measure, change, measure.

## Budgets (initial targets; replace with measured values once a benchmark exists)

None of these is measured yet: there is no benchmark script, so each is a target.

| Measure                                             | Budget                                      |
| --------------------------------------------------- | ------------------------------------------- |
| Idle RSS of the server                              | under 150 MB                                |
| Dedupe + normalize + match per signal               | p95 under 20 ms                             |
| Queue, Thoughts, Signals list query at 100k signals | p95 under 50 ms                             |
| Ingest throughput excluding model calls             | at least 200 signals per second             |
| Database growth                                     | under 5 KB per stored signal excluding body |
| Startup to `/health`                                | under 3 s                                   |

Model latency is outside these budgets but is bounded (below).

## SQLite

- Open with WAL, `foreign_keys=ON`, `synchronous=NORMAL`, and `busy_timeout=5000`
  (`db/client.ts`). `PRAGMA optimize` runs once, at clean
  shutdown, together with a `wal_checkpoint(TRUNCATE)` (`closeDb`); there is no daily run.
- List endpoints cap their rows (events 1000, digest 300, resolutions 100, queue a fixed maximum),
  but `GET /thoughts` and `GET /actions` return every row. Cap them before adding a new list.
- Index for the queries that exist; check with `EXPLAIN QUERY PLAN`. Indexes
  ship as new migrations.
- Wrap each signal's writes in one transaction. better-sqlite3 is synchronous:
  keep transactions short and never await inside one.
- Retention (`MIND_RETENTION_DAYS`, default 30) replaces old text with a redaction marker
  every 6 hours in one synchronous pass. It does not delete rows, batch, or checkpoint.
  There is no `VACUUM` command.

## Model calls

- Concurrency cap (default 1), at most 20 calls a minute, per-call timeout (default 120 s),
  bounded retry with exponential backoff (default 2), and a circuit breaker (5 failures in a
  row, 60 s). Implemented in `resilience.ts` with `cockatiel`; the operator changes
  them in Settings (`resilience.yml`). Defer, never drop, a signal when the provider
  is unavailable (`deferral.ts`).
- Dedupe and match before inference; never call the model for a duplicate or for
  a signal a Direction absorbs without needing classification.
- Truncate and strip quoted history before building prompts, and fit the message to the
  context window. Token counts the provider reports are kept in the per-signal trace.
- A daily token ceiling for cloud providers is not built. Local Ollama is the default.
- Cache nothing that contains message content outside SQLite.

## Process

- No work on the event loop that scales with history. Retention currently updates stale rows
  in one synchronous pass; batching with yields (`setImmediate`) is not built.
- Adapters poll with backoff and respect provider rate limits and `Retry-After`.
- Hot-reload of config and directions is mtime-based; do not re-read unchanged files.
- The extension asks the server for what it displays and caches nothing private.
  The extension holds one `kindsOnly` event stream and reloads a panel only when an
  event it shows arrives, debounced, and only while the panel is visible. A page never
  redraws under the operator's input.

## How to change performance-sensitive code

State the metric, the before and after numbers, how you measured them (`scripts/bench.mjs`
does not exist yet), and the dataset size in the PR. A change that regresses a budget by more than 2x needs a
stated reason.
