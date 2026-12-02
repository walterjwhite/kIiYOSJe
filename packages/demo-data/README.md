# @mind/demo-data

Fake signals, real decisions. Four personas worth of synthetic email
traffic, replayed through the real pipeline — dedupe, match, **classify
(a real model call)**, **draft (a real model call)**, decide, record, the
escalation checker, auto-disable, and the learning loop all run exactly as
they would in production. Nothing about how the system responds to a given
signal is scripted or looked up from a table. The only fake things are the
signal data itself and the outbound side effect (no email actually leaves
the machine).

This runs against a dedicated SQLite file at
`~/.data/kIiYOSJe/mind/demo/demo.db` — the demo's own data dir, so its
`status.json`, snapshots, and backups never mix with the real ones either.
It is never the real `mind.db`, and the demo never reads or writes real
directions outside `directions/demo/`.

## Requirements

A snapshot of a real seed is committed under `snapshot/`, so `demo:serve`
restores it and the demo as shipped needs no model; the seeding instructions
below are for replacing it.

An AI provider must be configured before seeding — otherwise `classify()`/
`draft()` fall back to a zero-confidence stub and every signal just
escalates, which proves nothing. The demo uses its own config: `demo/ai.yml`
in the repo is copied to `<data dir>/demo/config/ai.yml` on first use and
`MIND_AI_CONFIG` points at the copy, so your real `ai.yml` is never read.
`MIND_DATA_DIR` points at `<data dir>/demo` and `MIND_CONFIG_DIR` at
`<data dir>/demo/config`, so the demo also gets its own API token,
`sensitive.yml`, and settings instead of reading the operator's.
The default provider is **ollama**, local and free:

```bash
ollama serve                        # if not already running
ollama pull qwen2.5:3b-instruct      # ~2GB, first time only
```

For a faster, higher-quality seed use Cerebras: set `CEREBRAS_API_KEY` and run
`MIND_DEMO_AI=cerebras npm run demo:seed` (template: `demo/ai.cerebras.yml`; about two
minutes, and `BENCHMARKS.md` shows it classifying the hard fixtures that a 3B model
misses). The demo's signals are synthetic, but this does send them to a cloud provider,
which is why it is opt-in. The choice replaces the demo's `ai.yml`.

To seed against any other provider, edit `<data dir>/demo/config/ai.yml` or set
`MIND_AI_CONFIG` to any other `ai.yml` before running `demo:seed`.

Seeding calls a real model once per signal for classification and again for
any drafted reply — expect roughly 40–55 real model round-trips across all
four personas. On a 3B model running locally on a laptop CPU, that's on
the order of a few minutes, not seconds. This is the real cost of using a
real, probabilistic model instead of a script, and it's the thing being
demonstrated.

## Before and after

The claim the demo has to show is that the share of signals Directions absorb rises as
more Directions are in force. One week cannot draw a curve, so `demo:seed` first replays
each persona's earlier traffic over the three weeks before the current one while its
Directions are adopted a batch at a time (a quarter, a half, three quarters, then all of
them in the current week). Directions are dated to the week they were adopted, and the
replayed Thoughts are dated to their signals and closed so they stay out of the Queue.
Analytics' coverage curve and `mind-demo summary` then show the weeks side by side.

Nothing decides the outcome but the model: if more Directions do not raise the absorb
rate, the curve shows that. This adds up to five signals per persona per week, so seeding
takes about four times as many model calls as before; `--no-adoption` (or
`MIND_DEMO_ADOPTION=0`) skips it.

## Personas

| Persona                              | Directions it exercises                                                                                                                                                                                                                                   |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Software Engineer** (`engineer`)   | Answerable technical questions, CI noise filed as evidence rather than replied to, a paging alert against an `escalateOn` guard.                                                                                                                          |
| **Project Manager** (`pm`)           | Scheduling and status requests drafted for approval; a deliberately loosely-authored `vendor-noise` direction expected to accumulate overrides; a `digest`-posture `platform-newsletters` direction that files newsletter traffic instead of drafting it. |
| **DevSecOps Engineer** (`devsecops`) | A `posture: escalate` direction for genuine security incidents; `posture: absorb, autonomy: send` directions with `escalateOn` guards on dependency and scanner alerts.                                                                                   |
| **Engineering Manager** (`manager`)  | Approval traffic a Direction can absorb — expense reports, 1:1 scheduling, PR notifications, status deadlines — next to a skip-level request, an HR-flavoured question that must stay a Thought, and a live injection attempt the tripwire holds.         |

Each persona file (`src/personas/*.ts`) splits its signals into two eras:

- **historical** — replayed, then given a _simulated operator reaction_
  (see "How resolution works" below), so the system looks lived-in: real
  override rates per direction, maybe one already auto-disabled, maybe a
  pending learning-loop proposal — before you ever open the extension.
- **live** — replayed and left exactly as the model decided. These are the
  ones you act on. They show up as real proposed actions in the Review
  panel, or as Thoughts if the model escalated or surfaced them, or as
  sent actions if a `autonomy: send` direction's gates were all open.

Because classification is genuinely probabilistic, the exact mix of sent
vs. discarded vs. escalated outcomes will differ between seed runs, and
between model/provider choices. That's expected. The `intent` field on each
`ScenarioSignal` documents what the signal is _designed_ to exercise — not
a guarantee of what the model will decide.

In particular, the number of live proposed actions can legitimately be
**zero** on a given run — a weaker local model may escalate or absorb
almost everything. That is a normal outcome, not a broken seed: check
`npm run demo:summary` for the absorbed/escalated counts, the digest, and
the Directions table instead of expecting a full Review queue. Re-seeding
with a different provider or model will usually produce a different mix.

## Usage

```bash
# from the workspace root
npm run demo:seed              # reset + seed all four personas (real model calls)
npm run demo:seed engineer     # seed only one persona
npm run demo:summary           # print the aggregate numbers
npm run demo:reset             # delete the demo database
npx mind-demo signal-remove <id | dedupe-key> | --sender <address>
                               # delete one bad signal, with its actions,
                               # events, and Queue order/plan entries

# serve the demo through the real HTTP API + VS Code extension
npm run demo:serve
```

`demo:serve` points `MIND_DB_PATH` at the demo database and raises
`MIND_RETENTION_DAYS` before starting the server, because the historical
era's simulated dates are weeks in the past relative to real wall-clock
time and the real retention job would otherwise redact those signal bodies
on first run. It also sets `MIND_ADAPTERS=none`, so the server registers no
live Gmail, Calendar, GitHub, Outlook or Google Messages source and cannot pull
real mail or events into the demo database. The server applies the same lock
whenever `MIND_DB_PATH` names `demo.db`, so a manual `mind start` against it is
safe too — but set `MIND_RETENTION_DAYS` yourself first. `demo:serve` puts the
demo's data dir at `<MIND_DATA_DIR>/demo` (the demo database lands in
`<MIND_DATA_DIR>/demo/demo.db`), its Activity files at
`<MIND_DATA_DIR>/demo/activity`, and its config dir at
`<MIND_DATA_DIR>/demo/config`, and loads only the directions under
`directions/demo/`.
`signal-remove` deletes a signal from that database — the API has no
delete-signal route, so a probe or a broken fixture posted into the demo
otherwise stays in the Queue and every metric with it.
`demo:seed`, `demo:reset`, and `demo:summary` resolve the same file:
`MIND_DB_PATH` when set, else `<MIND_DATA_DIR>/demo/demo.db` — and they refuse
any path not named `demo.db`, so they can never touch the real `mind.db`.

Once running, point the VS Code extension's `mind.serverUrl` setting at
`http://127.0.0.1:8787` — Thoughts, Review, and the Today brief read the
demo data exactly as they'd read real data. The status bar item (and the
**mind: Configure AI Provider** command) let you switch providers or models
without restarting the server.

## How resolution works (`src/replay.ts`)

For historical-era signals, after the real `ingest()` call produces a
`proposed` action (if it produces one at all — the model may have
escalated or surfaced it instead), the replay engine simulates an operator
reaction using a general heuristic, not a per-signal script:

- **discard** if the signal's body mentions a sensitive topic (budget,
  headcount, legal, scope change, a named CVE severity, breach, exploit,
  unauthorized access) — regardless of how good the draft reads, a careful
  operator does not wave these through
- **discard** roughly 1 in 4 of everything else, deterministically seeded
  from the signal's database ID, standing in for the ordinary rate at which
  a human improves on an early draft
- **approve** (simulate a send) otherwise

This heuristic only looks at the signal's own body — never at what the
model drafted or at a hardcoded expectation — because encoding "the model
will say X for signal Y" would reintroduce the scripting this redesign
removed. It exists to produce a believable mix of outcomes so the
auto-disable rule and the learning loop have real data to react to, not to
model good judgement.

Live-era signals are never touched by this step. They are read, once, by
`npm run demo:summary` or the extension, exactly as `ingest()` left them.

## Adding a persona

1. Add `directions/demo/<id>/*.yaml`.
2. Add `src/personas/<id>.ts` exporting a `PersonaScenario` — plain signal
   bodies only, split into `historical`/`live` eras. Do not pre-compute a
   classification or draft; there is nowhere left in the type to put one.
3. Add it to `ALL_PERSONAS` in `src/seed.ts`.
