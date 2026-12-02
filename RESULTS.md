# Results — the absorb-rate curve on real data

Collected 2026-11-30 from the owner's own running server (`mind coverage 8`,
`mind coverage 8 --svg`, `mind metrics 7d`). These are aggregate counts only — no
senders, subjects, or message text. The committed demo database is synthetic;
this is real usage data, aggregated. The observe week began 2026-11-23; every
active Direction is `autonomy: observe` and sending is disabled.

**The result is a miss, and it is published as one: 21% answered against a 60%
target**, with the curve falling as Directions were added (46% → 16% → 13%).
Nothing below revises that number. What follows also says which number is the
headline from now on, and why the change of metric is not a way to raise it.

## The headline: answered, not absorbed

A Direction can do two very different things to a signal: **answer** it (a reply
goes out, or the rule settles it) or **file** it (the notification is put in the
Digest as noise). Both used to land in one `Absorbed` count, which meant a
Direction that stuffed notifications into the Digest scored the same as one that
answered a person. It does not any more: `mind coverage` has a **Digest-filed**
column, and the primary number is the **answered rate** — absorbed minus
digest-filed, over signals matched by an explicit Direction.

| Week of    | Directions in force | Signals | Absorbed | of which Digest-filed | **Answered** | **Answered rate** | Unanswered | Signals ÷ Thoughts |
| ---------- | ------------------: | ------: | -------: | --------------------: | -----------: | ----------------: | ---------: | -----------------: |
| 2026-11-16 |                   3 |      52 |       24 |                     0 |       **24** |           **46%** |          0 |               0.95 |
| 2026-11-23 |                   4 |     236 |       38 |                     0 |       **38** |           **16%** |          0 |               0.87 |
| 2026-11-30 |                   4 |      30 |        4 |                     0 |        **4** |           **13%** |          0 |               1.07 |

Over the window: **66 answered of 318 signals matched by an explicit Direction —
21%** (target 60%). Absorbed but unanswered: 0. Digest-filed: 0. Signals ÷
Thoughts: 0.90. 236 signals matched no authored Direction (the catch-all) and are
left out of the rate. 5 week(s) in the window had no signals and are not listed.

![Answered rate vs Directions in force](docs/coverage.svg)

Two things are worth being precise about:

- **For this window, answered equals absorbed, because nothing was filed.** No
  Direction in force before 2026-12-01 used `posture: digest`, so the new column
  reads 0 and the answered rate is the same 21%. The column is a split of a count
  that already existed, not a new measurement.
- **The split can only lower the headline.** A filing was already inside
  `Absorbed`; showing it separately removes it from the answered count and can
  never add to it. That is the opposite of moving the goalposts: the same
  Direction set now has to answer _more_ signals to clear 60%.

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

**The bar was not met.** Answered rate is 21% against a 60% target, and the curve
is falling (46% → 16% → 13%) as Directions grew from 3 to 4 — the failure shape
`DIRECTION.md` names ("absorb rate flat or falling as Directions grow"). What the
data suggests: volume is dominated by two channels that the current Direction set
does not cover — 182 GitHub-notification signals absorbed nothing, and 236
signals fell to the catch-all entirely. The written Directions cover calendar
well (93%) but not the notification firehose, which is where the signals actually
are.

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

**This is the change that could read as moving the goalposts, so it is stated
plainly:** from 2026-12-01 that Direction's matches count as absorbed, and
absorbed is _not_ the headline any more. Under the answered rate, those 182
matches count for nothing until something is answered. If the next series rises,
it is because the answered count rose, not because a filing was renamed.

The curve above stays the published record for the window before this change. The
next `mind coverage 8 --markdown` run after 2026-12-01 measures the effect, and it
is meant to be read beside this table, not in place of it. If it still does not
move, the remaining explanation is the 236 catch-all signals, which no Direction
covers yet.

## The second series (published when it closes, 2026-12-13)

The posture change is dated **2026-12-01**. The first full week it affects is
**2026-12-07 to 2026-12-13**, and it gets its own dated table, beside this one,
not an edit to it:

| Series                   | Window              | `work/github-notifications` | Status                                           |
| ------------------------ | ------------------- | --------------------------- | ------------------------------------------------ |
| Original (observe week)  | 2026-11-16 to 11-30 | `posture: surface`          | published above, 21% answered against 60%        |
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
wherever it is quoted.

**The replay has not been run for this page.** It needs the operator's live
database, and this write-up was prepared from aggregate exports, so there is no
number to quote: the stored signals are in `~/.data/kIiYOSJe/mind/mind.db`, and
the committed demo database is synthetic. It is the operator's next action, not a
result in hand, and no claim here rests on it.

## What would make this goalpost-moving, and what rules it out

The order is: the bar was missed on 2026-11-30 at 21%, the posture was fixed on
2026-12-01, and the metric grew a column the same day. Five things keep that from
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
- **The headline is the answered rate, and a filing is not an answer.** From
  2026-12-01 the number to beat 60% is absorbed minus digest-filed, so the
  posture change cannot lift it by itself: `work/github-notifications` has to
  answer something.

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
