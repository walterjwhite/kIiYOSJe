---

## inclusion: auto

# Observability

Everything stays local. There is no telemetry, no remote error reporting, and no
analytics. The operator's tools are logs, the `events` and `actions` tables,
`/health`, and `/metrics`.

## Logging (pino)

- JSON, written to `mind.log` in the data directory, when `NODE_ENV=production` or
  `MIND_LOG_JSON=true`; level from `MIND_LOG_LEVEL` (or `LOG_LEVEL`). Otherwise pretty output
  on stdout at `debug`, and `MIND_LOG_LEVEL` does not apply.
- Fields in use: `component` or `module` (from a child logger), `adapter`, `account`
  (a label, not an address), `durationMs`, `errorType`. A per-signal `correlationId` and a
  `stage` field are not built.
- Never log message bodies, subjects, addresses, prompts, model output text,
  tokens, or credentials. If a field might hold any of these, do not log it. Never
  log an error object from a model call: it carries the prompt. Use `describeModelError`.
- `error` level means something needs the operator. A single unreachable provider
  is `warn` with backoff, not a stream of errors.
- Use child loggers per module; do not construct new pino instances.

## Decisions are the audit trail

Every business decision writes one `actions` row and one `events` row, including
"did nothing and why". Sends must be reconstructible from `events` alone. Record
the Direction, posture, gate results, model id, and prompt version, not content.

## Endpoints

| Route          | Purpose                                                                                                                                                                |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /health`  | `ok`, uptime, per adapter: id, account label, `canSend`, `canStream`, `state` (`not configured`, `observe`, `ok`, `failing`, `disabled`), `lastSuccessAt`, `reason` (no message text); `model`: circuit state, calls running and queued, `deferred` (signals held); `resolution`: the last pull request pass |
| `GET /metrics` | for a `?window=` (default 7d): signals, Thoughts, `ratio` (signals ÷ Thoughts), absorbed and `absorbRate`, `overrideRate`, `avgTimeToDecisionMs`, `sendsWithoutRevert`, `autoLink` corrections, per Direction and per channel counts, daily volume. `GET /metrics/coverage` gives the weekly absorb rate against Directions in force; `/metrics/signals` and `/metrics/flow` feed Analytics |

Both require the bearer token. Neither exposes content. Model latency and token counts are
read from the `ai.call.*` events and the per-signal trace (Model Trace), not from `/metrics`.

## Metrics that matter

1. **Signals ÷ Thoughts per week.** The product metric. It must rise as Direction
   coverage grows. If it does not, change the model, not the prompts.
2. Direction coverage: share of signals matched by an authored Direction rather
   than the catch-all (`/metrics/coverage`).
3. False-absorb rate from review (things the operator reopened or corrected). Today the
   inputs are events (`signal.reclassified`, `signal.unfiled`) and `overrideRate`; there is no
   single metric.
4. Stage latency and model latency, p50/p95. Model Trace shows per-call latency; percentiles
   are not computed.
5. Send gate refusals by gate: the `action.send_refused` and `action.send_blocked` events name
   the closed gates; there is no counter.

## Rules

- No badge counts, status-bar counters, or notifications. Metrics are pulled on
  demand through the CLI and the `/metrics` route.
- Each model call writes an `ai.call.started` and an `ai.call.finished` event (about two
  rows per call) with allowlisted fields only: call and signal ids, operation, provider, model id, transport,
  priority, duration, outcome, error type and status. Never the prompt or the reply.
- A failing adapter changes `/health` state and logs once per backoff window.
- Add a metric only with a question it answers. Remove one nobody reads.
