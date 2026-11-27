# Design — learning loop and metrics

## Computation

As designed: a pure function over rows, `weeklyMetrics(rows, tz, now)`, returning the week, a
4-week series and warnings. **Not built in that form.** What exists: `GET /metrics?window=`
counts inline in `routes/metrics.ts` and returns `signals`, `thoughts`, `ratio`, `absorbed`,
`absorbRate`, `overrideRate`, per Direction and per channel counts, and daily volume. The weekly
arithmetic is `coverage.ts`, behind `GET /metrics/coverage` (absorb rate against Directions in
force, with `absorbedUnanswered`). There is no `falseAbsorbRate`, `series` or `warnings` field.

## Corrections

As designed: operator actions that reverse an absorb write a `correction` event, the only source
for false-absorb rate. **Not built.** The reversals are recorded as separate events:
`action.discarded`, `action.edited`, `signal.reclassified`, `signal.unfiled`, `signal.undone`.
`overrideRate` counts discarded drafts. Drafts corrected three or more times for one Direction in
30 days feed the notes the loop drafts (`learning-from-corrections.ts`).

## Learning loop

`learning-loop.ts` and `learning-insight.ts` produce proposals as data. Proposals
are stored as `direction.proposal` events, and their answers as
`direction.proposal.resolved` events; the status shown is `pending`, `accepted`, `rejected` or
`superseded`. Acceptance returns a YAML patch; it does not write to the directions
directory or the database.

## Drafted Directions

`learning-draft.ts` turns a "this sender has no Direction" finding into a Direction to
review. `gatherHandling` reads, for one sender, the catch-all messages in the 7-day window
(newest 8) and how each ended: a sent reply, a discarded draft, acknowledged, linked to a
goal, or waiting. `draftDirectionFromHandling` asks the configured model for wording only
(`name`, `posture`, `standard`, `matchPrompt`, `responsePrompt`); `toDirection` then sets
the scope to the sender and `autonomy: observe`, so neither can come from model output.
Message text and the operator's replies are clipped, wrapped in `<messages>`, and stripped
of the closing delimiter. With no model, or an unusable reply, `ruleDraft` builds a
Direction from the counts. `draftNewDirections` (learning-cycle.ts) does this for at most
three senders per run before the proposals are stored. A proposal's identity for a new
Direction is the sender, so a drafted one and the older sender-only form suppress each
other, and storing a drafted one marks a pending sender-only one superseded.
`POST /proposals/:id/accept` returns `directionYaml` for the extension to open as an
unsaved document.

## Reading the result

The metric is a trend, not a target. Compare weekly values against Direction
count and coverage in the same window. Record findings, including negative ones,
in STATUS.md.

## Tests

- Zero-thought week, week boundaries, time zones, duplicate exclusion.
- A correction raises false-absorb rate and triggers the warning.
- Accepting a proposal changes no rows other than the proposal status.
