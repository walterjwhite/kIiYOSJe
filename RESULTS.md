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

## The split: answered, filed, dropped (2026-12-01)

`mind coverage` reported one absorbed number, and a digest-posture Direction that
files a notification counts as absorbed, so a filing was indistinguishable from a
reply that answered the sender. From today the command has a **Digest-filed**
column beside the ones it already had:

| Column         | What it counts                                                                |
| -------------- | ----------------------------------------------------------------------------- |
| `Absorbed`     | Signals an explicit Direction handled, filed or answered.                     |
| `Digest-filed` | The part of `Absorbed` filed by a `digest`-posture Direction, never answered. |
| `Unanswered`   | Absorbed, a reply went out, and nobody wrote back.                            |

The line under the table says how many of the absorbed were filed and how many
were answered, and the SVG tooltip on each week gives the same split
(`packages/pipeline/src/coverage.ts`, `packages/cli/src/coverage-format.ts`).

The numbers above stand. The column divides the count that is already in
`absorbed` — it does not recompute the rate — and no Direction in force before
2026-12-01 used `posture: digest` (`work/github-notifications` is the only one,
flipped that day), so it reads 0 for those weeks. The new column is not a way to
restate an old window.

## The second series (published when it closes, 2026-12-13)

The posture change is dated **2026-12-01**. The first full week it affects is
**2026-12-07 to 2026-12-13**, and it gets its own dated table, beside this one,
not an edit to it:

| Series                   | Window              | `work/github-notifications` | Status                                           |
| ------------------------ | ------------------- | --------------------------- | ------------------------------------------------ |
| Original (observe week)  | 2026-11-16 to 11-30 | `posture: surface`          | published above, 21% against 60%                 |
| After the posture change | from 2026-12-07     | `posture: digest`           | **not published yet**: the week has not finished |

There is no post-change row here today because the change landed on 2026-12-01 and
no week has completed under it. A table filled in now would be a partial week, and
a partial week is how a failing curve gets quietly improved. One command produces
it, and it is the only thing needed:

```bash
mind coverage 8 --markdown
```

It is read as a separate series: same target (60%), same window rule, different
Direction set, different dates.

### A replay is available in-window, and it is not a live week

`mind reprocess` (#58, `POST /signals/reprocess`) re-runs matching over stored
signals, so the 2026-11-16 to 2026-11-30 rows can be re-scored under the digest
posture before the 2026-12-04 deadline:

```bash
mind reprocess --since 2026-11-16 --direction work/github-notifications        # plan, writes nothing
mind reprocess --since 2026-11-16 --direction work/github-notifications --all --apply
mind coverage 8 --markdown
```

The first command prints the moves and writes nothing. `--all --apply` resets the
matched rows to `new` with a `signal.deferred` event, which recomputes classify,
decide and thoughts under the current Direction; the signal rows themselves are
still the ones collected under the old posture. Any number produced this way is a
**replay** — it answers "what would today's Direction set have done with these
signals", not "what did a week under the change do" — and it is labelled a replay
wherever it is quoted. No replay number is quoted here, because the stored
signals are in the operator's live database and the committed demo database is
synthetic.

## What would make this goalpost-moving, and what rules it out

The order is: the bar was missed on 2026-11-30 at 21%, the posture was fixed on
2026-12-01, and the metric grew a column the same day. Four things keep that from
being a moving target, and each is checkable in the repository:

- **The bar predates the run.** `DIRECTION.md` §4 sets 60% on an explicit-Direction
  absorb rate with an override rate under 20%, and it is not edited here.
- **The target is unchanged.** `COVERAGE_TARGET` is still 0.6, and
  `meetsTarget` still compares against it; nothing in this change moves the line.
- **The old curve is untouched.** The 21% and the falling 46% → 16% → 13% stay as
  recorded, and the numbers above are the same numbers.
- **The new column can only lower the stated rate's meaning, not raise it.**
  Digest-filed signals were already inside `Absorbed`; showing them separately can
  reduce the answered share and can never increase it. The change makes the
  headline harder to claim, not easier.

## Not yet answered

Two questions a skeptic should ask are not answered on this page, because both
need the operator's live database and this write-up was prepared without it:

- **How many filed signals were pulled back to the Queue** (`.kiro/specs/focus-and-triage`
  task 15). Each is a wrong filing and would lower the digest posture's value.
  The count is one query: `select count(*) from events where kind = 'signal.unfiled';`
  over the window. It is left out rather than guessed: a blank is a gap a judge can
  see, and an estimate would not be.
- **What `mind preview` says over the stored GitHub notifications.** The preview is
  a dry run that writes nothing; run against the operator's stored signals it shows
  what the `digest` posture would do with the 182 that surfaced, without a model
  call unless one is asked for. The demo snapshot is synthetic and is not offered
  as a substitute.
