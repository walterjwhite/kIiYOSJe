# Results — the absorb-rate curve on real data

Collected 2026-11-30 from the owner's own running server (`mind coverage 8`,
`mind coverage 8 --svg`, `mind metrics 7d`). These are aggregate counts only — no
senders, subjects, or message text. The committed demo database is synthetic;
this is real usage data, aggregated. The observe week began 2026-11-23; every
active Direction is `autonomy: observe` and sending is disabled.

## The curve

| Week of    | Directions in force | Signals | Absorbed | Absorb rate | Unanswered | Signals ÷ Thoughts |
| ---------- | ------------------: | ------: | -------: | ----------: | ---------: | -----------------: |
| 2026-11-16 |                   3 |      52 |       24 |         46% |          0 |               0.95 |
| 2026-11-23 |                   4 |     236 |       38 |         16% |          0 |               0.87 |
| 2026-11-30 |                   4 |      30 |        4 |         13% |          0 |               1.07 |

Absorb rate over the window: **21%** (66 of 318 signals matched by an explicit
Direction; target 60%). Absorbed but unanswered: 0. Signals ÷ Thoughts: 0.90.
236 signals matched no authored Direction (the catch-all) and are left out of
the rate. 5 week(s) in the window had no signals and are not listed.

![Absorb rate vs Directions in force](docs/coverage.svg)

Absorb rate counts signals matched by an **explicit** Direction only — the
catch-all is excluded, because "the catch-all matched everything" is not
coverage. `mind coverage 8 --markdown` reproduces the table; `--svg` the chart.

## Override rate

`mind metrics 7d` reports **42.9%** over the last 7 days, computed as
discarded ÷ (proposed + sent + discarded) actions (`routes/metrics.ts`). The
sample is small — 7 decided actions — so the number is noisy, but it is above
the 20% line.

Per Direction over the same window: `calendar/events` absorbed 39 of 42 signals
(93%, 0 overrides); `work/github-notifications` matched 182 signals and
absorbed none; the catch-all absorbed 62 of 104 with 3 discards.

## The bar

From `DIRECTION.md` §4:

> **What success looks like by 2026-12-04:** an explicit-Direction absorb rate at
> or above 60% on at least one real channel, with an override rate under 20%, and
> a published curve — even if the curve is flat.

**The bar was not met.** Explicit-Direction absorb rate is 21% against a 60%
target, and the curve is falling (46% → 16% → 13%) as Directions grew from 3 to
4 — the failure shape `DIRECTION.md` names ("absorb rate flat or falling as
Directions grow"). What the data suggests: volume is dominated by two channels
that the current Direction set does not cover — 182 GitHub-notification signals
absorbed nothing, and 236 signals fell to the catch-all entirely. The written
Directions cover calendar well (93%) but not the notification firehose, which
is where the signals actually are.

Everything above is the curve as recorded for the window, and it is not edited.

## Why `work/github-notifications` absorbed nothing (2026-12-01)

The per-Direction line is the largest single cause of the falling curve, and it
is a policy mistake, not a model failure:

- `directions/work/github-notifications.yaml` had `posture: surface`. In
  `packages/pipeline/src/decide.ts` the `surface` arm returns disposition
  `promoted`, never `absorbed`, so a `surface` Direction can match any number of
  signals and add exactly nothing to absorb rate by construction. 182 matches,
  0 absorbed, no matter what the model said.
- `confidenceMin: 0.6` was not the cause: confidence decides whether a matched
  signal is let through, not which disposition its posture produces. It is
  unchanged.
- Changing the YAML cannot re-score the past. `mind coverage` reads the stored
  `signals.disposition`; the observe week's rows were written under the old
  posture, so recomputing them is not possible and inventing a number would be
  worse than publishing 21%.

Changed: `posture: surface` → `posture: digest`. A digest-posture match is
absorbed and is eligible for the end-of-day digest instead of a Queue card,
which is what the Direction's own comment says a notification is: a pointer to
work, not a message to answer. The `resolve` rules that move closed pull
requests and issues to Trash keep working.

The curve above stays the published record for the window before this change. The
next `mind coverage 8 --markdown` run after 2026-12-01 measures the effect, and it
is meant to be read beside this table, not in place of it. If it still does not
move, the remaining explanation is the 236 catch-all signals, which no Direction
covers yet.
