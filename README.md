# mind

**Mail assistants tidy your inbox. mind is a policy layer for your attention: rules you
write as YAML in git, previewed before they go live, measured by a number that is
built to fail visibly.** It reads mail, calendar, GitHub pull requests and issues,
Jira (read-only) and SMS into one ledger, answers what your rules can answer, and
leaves you only the decisions that are really yours.

## Judge path

**Judges: start here.** Three commands, no API key, no model, about five minutes:

```bash
nvm install 24 && nvm use            # Node 24 is required (.nvmrc)
npm install
npm run demo:serve                   # http://127.0.0.1:8787
```

`demo:serve` restores the committed snapshot on first run, so the Queue is populated
before any model is configured. (CI runs this same command on a clean checkout and
checks that `/queue` is populated.) `.npmrc` sets `engine-strict`, so an older Node
fails `npm install` with a clear error instead of half-working; `nvm install 24`
is the fix.

Then install the extension ([§3](#3-install-the-vs-code-extension), a few minutes)
and click, in this order: **Queue** (your goals, and what arrived for each),
**Map** (the 34 signals no Direction claimed but the catch-all), **Digest** (the three
newsletters the `digest`-posture Direction filed), **Analytics** (the coverage curve),
**Directions** (open one, press **Preview**), **Signals**, **Model Trace** (every
model call). That is the product; the rest of
this file is the detail.

**The result, in one line:** 21% answered against a 60% bar, a published miss with
its diagnosis in [RESULTS.md](RESULTS.md). The claim is falsifiable and the page
says where it failed.

_Optional: re-seed the demo._ Needs a provider; see "To change a persona or a
Direction and re-seed" below:

```bash
export CEREBRAS_API_KEY=…            # ~10 minutes; Ollama instead, see below
MIND_DEMO_AI=cerebras npm run demo:seed
```

### What it looks like

Four stills from the demo recording (30 November 2026, synthetic data, cropped to
the panel). The recording itself is `out/demo.mp4`, attached to the
[v0.0.4 release](https://github.com/walterjwhite/kIiYOSJe/releases/tag/v0.0.4)
rather than tracked here.

![The Queue: three handled without reaching you today, one due for review, two goals](docs/images/queue.png)

_Queue. The strip counts what mind handled today. Under it are goals, not mail:
`Q4 vendor review` needs you because its review date arrived, and `Ship the 2.4
release` carries two linked signals._

![The Map: four signals each with a timing, one expanded to a drafted reply and Approve & send](docs/images/map-approve.png)

_Map. Each signal says when it needs you — `Now`, `This week`, `Can wait`. The
expanded one has a drafted reply, and `Approve & send` is the only control that
sends it._

![The Digest: filed News and Advert signals with their subjects](docs/images/digest.png)

_Digest. Adverts, news and newsletters that needed nothing were filed here
instead of the Queue. Nothing is pushed._

![Model Trace: 16 signals, 15 model calls, 0 failures, 6.8 s average, and the flow graph](docs/images/model-trace.png)

_Model Trace, on local Ollama: 16 signals, 5 answered by a model and 11 by a rule
or without one, 15 calls, 0 failures, 6.8 s average — and where each call went._

**The demo runs from a committed seed.** `packages/demo-data/snapshot/` holds one,
and `npm run demo:serve` restores it on first run with every timestamp moved
forward by whole weeks — the Queue is populated (39 items, 20 of them
time-sensitive) with no model and no key, and the Digest holds the three
newsletters a `digest`-posture Direction filed. The snapshot is a real seed, not
a hand-written fixture: 114 signals and 80 Thoughts from Cerebras `qwen-3.8-27b` on
2026-12-02. In it the coverage curve goes 63% → 25% → 32% → 25% as Directions are
adopted. That is what the seed decided; `npm run demo:summary` prints the same
numbers.

To change a persona or a Direction and re-seed, configure a provider: `demo:seed`
refuses to start with no provider configured, and a seed against one that is
configured but unreachable is worse than a refusal — the calls fail, each signal
is left deferred for retry, and the demo opens nearly empty. Two options that
work:

- **Hosted (about two minutes).** `CEREBRAS_API_KEY=… MIND_DEMO_AI=cerebras npm
  run demo:seed`. The demo's signals are synthetic, but this does send them to a
  cloud provider, which is why it is opt-in.
- **Local, free, slower.** `ollama serve` and `ollama pull qwen2.5:3b-instruct`
  (~2 GB), then `npm run demo:seed` with no `MIND_DEMO_AI`: 6–7 minutes or more
  on a laptop CPU, and it misses more of the hard cases ([BENCHMARKS.md](BENCHMARKS.md)).

Then `npm run demo:summary` says what the seed decided, and `npm run demo:snapshot`
replaces the committed snapshot.

The server prints its URL and where it wrote the API token; if port 8787 is
taken, `MIND_PORT=…` moves it. The `mind …` commands below run as `npx mind …`
from the repo root — the command builds the CLI on first use.

To write your own Directions against a live model, use a model at least the size
of `qwen3:8b` (see [STATUS.md](STATUS.md#live-evaluation): the 3B default misses
the hard cases) or a hosted provider.

What to look at, in order: the [Queue](USAGE.md#queue) (what needs you), the
[Analytics coverage curve](USAGE.md#analytics) (the claim, week by week), a
[Direction](USAGE.md#directions) opened to its **Preview** buttons (a dry run
over stored signals that writes nothing), then [Signals](USAGE.md#signals) and
[Model Trace](USAGE.md#model-trace) for why each decision happened.

### How Kiro was used

`.kiro/` is the build record, not scaffolding. Three cases a judge can check:

- **A spec set the design, and the tasks say what shipped.** `focus-and-triage`
  has 23 completed tasks and 3 open ones, and each open one says why (a real
  calendar has not been read through the meeting rule). `.kiro/specs/README.md`
  indexes all 30 specs with their task counts, and marks the three that are not
  built — two adapter packs, which ship as external packs, and `guidance-prompt`,
  which has not started. `ci-failure-linking` landed on 2026-12-01 (#97), and its
  one open task records what is left. CI runs
  `node scripts/spec-index.mjs --check`, so the index cannot drift from the
  checkboxes again.
- **A hook, not a habit, holds the immutable rule.** `migration-guard` fires on
  any edit under `packages/core/migrations/` and runs
  `node scripts/check-migrations.mjs`, which fails when an applied file changed.
  Nine more hooks work the same way: `typecheck-on-ts-edit` runs `tsc --build`,
  `secret-scan-on-edit` runs `scripts/check-secrets.mjs`,
  `send-gate-tests-on-edit` runs the gate suite on a decision-path edit, and
  `test-on-test-edit` runs vitest.
- **Steering was binding text.** `.kiro/steering/workflow.md` is where the
  issue-to-PR rules come from, and `agent-guard` enforces the same protected-path
  list in `scripts/check-pr-scope.mjs`. `security.md`, `product.md`, and
  `licensing.md` carry the constraints the code and the review checklist are held
  to.

Not captured: no hook firing appears in the demo video yet. That is listed as a gap
in [SUBMISSION.md](SUBMISSION.md).

### Where mind deliberately differs

Tools like [Inbox Zero](https://github.com/elie222/inbox-zero) already do AI rules, a
rule Test tab, reply tracking and drafting, and mind has adopted several of those ideas
([references.md](references.md) lists them one by one). The differences are in the bet:

|                         | A typical AI mail assistant             | mind                                                                                                                                           |
| ----------------------- | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| What it manages         | The inbox: label, archive, draft, reply | The decision: a **Thought** exists only where there is ambiguity or consequence                                                                |
| Sources                 | Mail                                    | Mail, calendar, GitHub PRs and issues, Jira (read-only), SMS (via a self-hosted bridge), plus adapter packs                                    |
| Where rules live        | In the app                              | YAML files you can diff, review in a pull request and share ([Directions](USAGE.md#directions))                                                |
| Before a rule goes live | Test against recent mail                | `mind preview`: a dry run over stored signals that writes nothing                                                                              |
| What counts as success  | Mail handled                            | Absorb rate against Directions in force, week by week, explicit Directions only, with unanswered replies reported separately (`mind coverage`) |
| When it is unsure       | Picks a label or drafts a reply         | Raises a `disputed` Thought that names the blocker                                                                                             |

The claim is falsifiable: absorb rate has to rise as Directions are added. `mind coverage
--svg > coverage.svg` draws that curve, and `mind coverage --markdown` prints it as a
table you can paste into a pull request or a write-up. The eval numbers, including the
misses, are in [STATUS.md](STATUS.md#live-evaluation) and [BENCHMARKS.md](BENCHMARKS.md).

The **result is in [RESULTS.md](RESULTS.md), and it is a miss**: 21% against the 60%
bar set in [DIRECTION.md](DIRECTION.md) §4, with the curve falling as Directions were
added (46% → 16% → 13%). That page leads with _answered versus filed_ signals, the
diagnosis of the fall, and what a replay can and cannot say — including why the
posture change is not a redefinition of the metric.

### Sharing policy across a team

mind is single-operator today: one server, one database, one person's accounts. There is
no multi-user mode. What does carry to a team is the policy: Directions are plain files,
so a team can keep a shared set in a repository, review changes to it like code, and
each member loads it with `mind directions add` and keeps their own curve.

---

A **Thought** is a decision that only you can make, and it is the main object in
mind. An email, message, or calendar event is a **signal**, which is only evidence.
If a rule you wrote (a **Direction**) can answer a signal, mind answers it and the
signal is gone. A Thought exists only where there is real ambiguity or consequence.
The number to watch is **signals ÷ Thoughts**, and it has to rise as your Directions
cover more of what arrives. If it does not rise, the design is wrong, and a nicer
inbox is not the fix.

mind runs on your machine, ingests your accounts, and drafts or sends replies only
within the limits you set. See [STATUS.md](STATUS.md) for what is built and verified,
[PLAN.md](PLAN.md) for the design, and [DIRECTION.md](DIRECTION.md) for what the
project is betting on. The server is the one source of truth and the VS Code
extension is the supported client.

mind is built for people whose attention is the scarce resource — software
engineers and office workers whose day is email, chat, calendars, and code
review. The Queue, where signals are approved, edited, or discarded, lives
in the VS Code extension because that is where the work already happens. The
project is deliberately single-operator today — one person's Directions,
learnings, and absorb-rate curve. Multi-user (several operators over one
instance, each with their own policy) is the planned next phase; see
[DIRECTION.md](DIRECTION.md) §2.1.

## Requirements

- Node.js ≥ 24
- [Ollama](https://ollama.com) running locally (default AI provider, free,
  no API key) — or an OpenAI/Anthropic/Google/Copilot API key, any
  OpenAI-compatible endpoint, or the Kiro/Copilot CLI over ACP

**In a browser:** the repo ships a dev container, so **Code → Codespaces** opens a
workspace with Node 24, JDK 21 and the Android SDK installed and `npm ci` already
run. See [.devcontainer/README.md](.devcontainer/README.md) for what it includes
and what it cannot do.

No C toolchain is needed: `better-sqlite3` and the other native dependencies
ship prebuilt binaries, and `scripts/build-server.sh` falls back to
`npm install --ignore-scripts` automatically when `npm install` cannot
compile. If you run `npm install` by hand on a machine without `make`/`gcc`,
use `--ignore-scripts` for the same result.

- Optional: [Piper](https://github.com/OHF-Voices/piper1-gpl) for the spoken
  daily summary (`pip install piper-tts`). Without it everything else works and
  the Audio button explains what is missing. See
  [Audio summary](#audio-summary-piper).

Sources are optional and additive: Gmail, Outlook, Google Calendar, GitHub pull
requests and issues, Jira (read-only), and SMS via a self-hosted Google Messages bridge.
Other sources can be added as adapter packs ([`packages/adapters/PACKS.md`](packages/adapters/PACKS.md)). Each one
stays idle until its credentials exist, and each can hold several accounts
belonging to the same person — a signal records which account it came from,
and a reply leaves from that account. [LIVE.md](LIVE.md) has the setup
and the order to add them in.

### Hardware for the demo

mind itself is light — the demo's cost is local model inference, and no
discrete GPU is needed (Ollama runs on CPU/integrated graphics). The numbers
below were measured on a mid-range laptop (8-core/16-thread x86-64 CPU,
16 GB RAM, integrated graphics, NVMe SSD). Treat that as the **floor, not
the target**: most development machines are considerably stronger, and model
quality scales directly with the hardware you give it.

| Hardware class                                             | What it unlocks                                                                                                                                                                         |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mid-range laptop (the measured floor)                      | 3B-class models on CPU; seed ~6–7 min; the eval set's hard cases are mostly missed                                                                                                      |
| Typical dev box — desktop CPU or mid-range GPU, 32 GB+ RAM | 8–14B-class quantized models; the project's own live runs show a larger classifier (`qwen3:8b`) doing markedly better on the hard fixtures than the smaller default                     |
| Workstation or discrete GPU                                | 30B+ quantized models; the gap toward hosted-model quality narrows further — local still trails frontier cloud APIs on the hardest cases, but the margin shrinks every model generation |

The economics favor local: a one-time hardware cost versus per-token API
spend forever, and the capability curve keeps rising — a model that needed a
server two years ago runs on a laptop today. `MIND_AI_CONFIG` remains the
escape hatch when you want hosted latency or quality without the hardware.

To measure your own setup instead of trusting anyone's table, run the live
evaluation against your configured model:

```bash
node packages/pipeline/dist/eval/cli.js --live
```

It reports surface recall, precision, and false-absorb rate — the same
numbers `STATUS.md` tracks — so "is my hardware good enough" has a measured
answer, not a guess.

Measured on the reference laptop:

- `npm run demo:seed` — about 6–7 minutes for a 30-signal seed on
  `qwen2.5:3b-instruct`; the default seed is larger (it includes the adoption
  replay, see "Demo data") and takes well over ten minutes there
- `npm test` — about 20 seconds (1,600+ tests)
- `bash scripts/build-server.sh` — a few minutes including `npm install`

## Contents

- [Judge path](#judge-path) (including [What it looks like](#what-it-looks-like))
- [Requirements](#requirements) (including [Hardware for the demo](#hardware-for-the-demo))
- [1. Install, build, and start](#1-install-build-and-start)
- [2. Run it in the foreground (optional)](#2-run-it-in-the-foreground-optional)
- [3. Install the VS Code extension](#3-install-the-vs-code-extension)
- [4. Use it](#4-use-it)
- [Audio summary (Piper)](#audio-summary-piper)
- [Demo data](#demo-data)
- [Configuration](#configuration)
- [Long messages](#long-messages)
- [Behind a proxy](#behind-a-proxy)
- [API](#api)
- [Tests](#tests) (including [Evaluation](#evaluation))
- [License](#license) · [Trademarks](#trademarks)

Deeper references: [USAGE.md](USAGE.md) (each screen), [STATUS.md](STATUS.md)
(what is built and verified), [PLAN.md](PLAN.md) (design),
[DIRECTION.md](DIRECTION.md) (the bet), [LIVE.md](LIVE.md) (account setup),
[DISCLOSURES.md](DISCLOSURES.md) (APIs, AI tooling, dependencies).

## 1. Install, build, and start

```bash
sh scripts/build-server.sh
```

This installs dependencies, builds the packages, and starts the server on
`http://127.0.0.1:8787`, running a database migration if needed and generating
an API token at `~/.config/kIiYOSJe/mind/token` on first run. A server that is
already running is stopped first. The new one runs in the background, with
output in `~/.data/kIiYOSJe/mind/server.log` and its pid in `server.pid` beside
it. Pass `--no-restart` to build only.

## 2. Run it in the foreground (optional)

To keep the server attached to a terminal instead, stop the background one and
run:

```bash
npm run dev
```

Directions (the rules it matches signals against) live in
`~/.config/kIiYOSJe/mind/directions/*.yaml` (or `MIND_DIRECTIONS_DIR`). The server
creates the folder empty, and until you add a Direction every signal goes to the
catch-all. The repo's `directions/` folder holds samples only and is never loaded
by default; copy the ones you want and edit them:

```bash
mind directions list                 # sample sets in the repo
mind directions add demo/engineer    # copies them into your Directions folder
```

`add` sets `autonomy` to `observe` in the copies, so nothing sends until you have run
`mind preview <id>` and raised it yourself (`--keep-autonomy` copies the files as they
are, `--force` overwrites files you already have). Copying by hand still works:

```bash
mkdir -p ~/.config/kIiYOSJe/mind/directions/work
cp directions/work/github-prs.yaml ~/.config/kIiYOSJe/mind/directions/work/
```

Send the server `SIGHUP` (or restart it) to load a new file. The demo
(`npm run demo:serve`) points `MIND_DIRECTIONS_DIR` at the samples itself.

A Direction may say what happens to its signals when the GitHub pull request or
issue they belong to closes:

```yaml
resolve:
  - when: pr_closed # closed or merged; pr_merged for merged only; issue_closed
    do: trash # or acknowledge
```

Signals are linked to a PR or issue by the GitHub adapter's thread id or a
notification email's `Message-ID`, never by the model. The Direction's autonomy
bounds the rule: `observe` records, `draft` asks in the Queue, `send` acts. Moving
mail to Trash also needs Settings → Sending → "Allow moving mail to Trash", and
stops while paused. See `directions/work/github-notifications.yaml`.

CI and build-failure notices (GitHub notification emails, CircleCI, GitHub
Actions text) get one more deterministic pass after ingest: a pure extractor
reads the repo slug, branch, workflow, and PR/issue number out of the stored
subject and body — no model call, nothing stored on the signal. When the text
names a `pr:`/`issue:` key that an open Goal already owns through its linked
signals, the signal links to that Goal automatically (the same `autolink`
setting gates this as the model link). Anything weaker — a repo or branch that
merely resembles a Goal, or two Goals sharing a key — becomes a suggestion you
confirm or dismiss with one click on the signal or in the Queue. Work data
(repo, branch, workflow names) stays in the local database and is never sent
to a provider.

To delete mail you always delete, such as an advert from one sender, write a
Direction with `posture: absorb` and an `on_absorb` rule:

```yaml
resolve:
  - when: on_absorb # as soon as this Direction absorbs an email
    do: trash # or acknowledge
```

The Direction absorbs the email without drafting a reply, then the same autonomy
and Trash gates apply as above. It acts only on absorbed email: a low-confidence
match, a sensitive topic, a possible injection, a calendar event, and a signal
that belongs to a Thought are left alone. Trash is not permanent: Gmail keeps it
30 days, and the Digest lists mail moved in the last day with a Restore button. The rule applies once per
email, when the pass first sees it (every five minutes), so changing the
Direction's autonomy later does not revisit mail already seen. See
`directions/work/promotions.yaml`.

By default nothing is sent anywhere: drafts wait in the review queue until
you approve them. Autonomous sending is off until you explicitly opt in
(see PLAN.md §7).

## 3. Install the VS Code extension

```bash
bash scripts/build-extension.sh
```

This builds the `.vsix` and installs it into VS Code with the `code` CLI
(skipped when the CLI is missing or `CI` is set; `--no-install` packages
only).

Reload VS Code. A **mind** icon appears in the Activity Bar (the far-left
icon rail). Its sidebar is deliberately thin — one link per section, no
live data sitting in view until you open one. The extension talks to the
server at `http://127.0.0.1:8787` using the token from
`~/.config/kIiYOSJe/mind/token` — no extra setup needed as long as the
server from step 2 is running.

## 4. Use it

Click the **mind** icon in the Activity Bar, then click a section to open
it as its own panel. [USAGE.md](USAGE.md) explains each one; the screens
themselves carry no instructions.

- **Queue** — your goals, and nothing else. The focus set is the default view;
  the **Focus** switch shows every open goal instead. New items are linked to a
  goal automatically when the model is confident enough (Settings), and each
  card counts the signals linked to it. The **Transcript** and **Audio** buttons
  give the day's summary as text and as speech (rendered locally with Piper).
  Clicking a goal opens its panel: **Details**, **Signals**, and **Charter** — a
  bounded exchange of at most three questions that drafts a Direction at
  `autonomy: observe` for you to preview, accept or abandon.
- **Map** — the signals auto-linking could not place. Drag one onto a goal, or
  select several with Ctrl/Shift and press a goal's **Assign** button or pick
  one from **Assign to goal…**. Its one job is attaching signals to goals; the
  signals themselves live on the goal's page once mapped.
- **Digest** — what mind filed instead of queueing: advert, news and newsletter
  signals you can read once a day, items mind moved out of the way (with
  **Restore**), and a **Time-sensitive** section for meetings to
  prepare for, conversations nobody answered, goals near a deadline, and replies that
  failed to send. Nothing is pushed.
- **Signals** — every signal, inbound and outbound; defaults to today, with
  a range control to widen it. Reclassify a signal from here if it matched
  the wrong Direction.
- **Directions** — the table of rules mind matches signals against; click
  a row to edit its standard, match/response prompts, and confidence.
  New Directions are still authored as YAML (**mind: Edit Directions**).
  **Preview** dry-runs the saved rule against stored signals before you rely
  on it.
- **Learnings** — your `learnings/*.md` notes (added to the classifier and
  drafter prompts; see `learnings/README.md`), the suggested Direction changes
  and notes the learning loop works out from what you approved, discarded and
  corrected (it runs in a nightly window, 00:00 to 04:00 by default, and when
  mind has been idle), and the reclassification log.
- **Activity** — the weekly files mind writes about its own day: goals worked
  or completed, signals by outcome, replies sent, mail moved to Trash, and
  learnings accepted, one dated section per night under
  `~/.data/mind/activity`. Notes you can read and edit.
- **Analytics** — the coverage curve first: weekly absorb rate against the
  number of Directions in force, with signals absorbed but never answered
  drawn beside it. Then per-Direction rates, the flow diagram and daily
  volume. Click a week, row, node or bar to see the signals behind it.
- **Journal** — your own dated notes.
- **Developer** — a collapsed group holding **System Events** (what mind
  itself did, in order; click a column header to sort) and **Model Trace**
  (an interactive graph of every model call and where it went). These answer
  "what did the machine do", not "what needs me", so they stay off the
  default path.
- **Devices** — the clients paired to this server. **+ Add new Device** shows a
  six-digit code and QR code for a name and permissions (`read`, `capture`,
  `send`, `render`, `settings`) you choose, with a countdown before it
  rotates; enter it on the phone. Each device gets its own credential; revoking
  one, or changing its permissions, takes effect on its next request.
- **Settings** — in tabs, with a filter box that searches every tab and
  highlights matches. Goals & learning: automatic goal linking, the learning
  loop window, questions and conversations. Channels: adapters, including installed
  packs. Triage: the focus set, meetings, and filing of adverts, news and newsletters.
  Model: model call limits and decision settings. Safety: the Sending switches and
  sensitive topics. Display & sound: which signal fields are shown, and the audio
  summary's voice, speed, tone and Piper command.

Each screen is explained in [USAGE.md](USAGE.md): goals, multi-select, the
transcript and audio, auto-linking, and how to read Model Trace.

## Audio summary (Piper)

The Queue's **Transcript** button shows the day's summary as text: your goals
and what is linked to each, how many items are waiting and how urgent, the
most pressing ones, and how many messages were handled without reaching you.
**Audio** reads exactly that text aloud. The audio is rendered on your machine
by [Piper](https://github.com/OHF-Voices/piper1-gpl), a separate program you
install; mind runs it as a child process, sends the text on stdin, and keeps
the result as a WAV under `data/audio/`. Nothing is uploaded.

Setup:

```bash
pip install piper-tts      # or any install that gives you a `piper` command
```

Then open **Settings → Audio summary**:

| Setting         | What it does                                                                                                                                                                         |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Voice           | A Piper voice name such as `en_US-lessac-medium` (language_REGION-name-quality). Samples: <https://rhasspy.github.io/piper-samples/>. Gender and accent are properties of the voice. |
| Speed           | 0.5 to 2. 1 is the voice's natural pace.                                                                                                                                             |
| Tone            | `calm`, `neutral` or `upbeat`. Changes the greeting and how varied Piper's delivery is.                                                                                              |
| Speaker number  | Only for multi-speaker voices.                                                                                                                                                       |
| Piper command   | Default `python3 -m piper`. Split on spaces and run without a shell, so use `piper` if that is on your PATH.                                                                         |
| Download voices | When on, a voice that is not in `data/voices/` is downloaded once from [rhasspy/piper-voices](https://huggingface.co/rhasspy/piper-voices) on huggingface.co.                        |

That download is the only network use audio adds, and it is off if you turn
the setting off; then put the voice's `.onnx` and `.onnx.json` files in
`data/voices/` yourself. Each voice has its own license on its model card,
so read it before using a voice. If Piper is missing or exits with an error,
the Audio button shows the reason. The rendered audio is re-made when the
summary text changes.

Piper's license is GPL-3.0. mind does not include, link or copy any Piper code;
it only runs the program you installed (see [references.md](references.md) §5).

## Install the extension

Each GitHub Release attaches a prebuilt `mind-vscode-<version>.vsix` (with checksums,
an SBOM, and a build-provenance attestation). Download it and install with
`code --install-extension mind-vscode-<version>.vsix` — no clone or build needed.

Or build and install it from a clone with `bash scripts/build-extension.sh` (it packages
`extension/mind-vscode-<version>.vsix` and installs it with the `code` CLI when there is one).

To publish the built `.vsix` on this repository's GitHub Pages site, run the **Publish
extension to GitHub Pages** workflow by hand (Actions tab, or `gh workflow run pages-vsix.yml`).
Once: set Settings → Pages → Source to **GitHub Actions**. The workflow runs only from `main`,
builds the extension, refuses to publish a package that contains credentials, tokens, databases
or keys, and deploys the file with a checksum and install instructions to
`https://walterjwhite.github.io/kIiYOSJe/`. Install a download with
`code --install-extension mind-vscode-latest.vsix --force`. The extension is a client of a local
server and does nothing on its own; see "Demo data" for a server with no accounts.

## Demo data

To try it without connecting real accounts, on its own database and config:

```bash
npm install
npm run demo:seed     # once: needs a reachable model, see "Judge path" above
npm run demo:serve    # then the server, with no accounts and no model call
```

**A committed snapshot opens the demo.** `packages/demo-data/snapshot/` holds a
real seed (114 signals, 80 Thoughts, Cerebras `qwen-3.8-27b`, 2026-12-02), and
`demo:serve` restores it on first run and moves every timestamp forward by whole
weeks, so the Queue and Analytics look as they did the day it was made — no model
and no key. An existing demo database is never replaced
(`MIND_DEMO_NO_SNAPSHOT=1` skips the restore) and `npm run demo:reset` removes it.
`snapshot.json` records the provider and model that answered.

To make (or refresh) the snapshot, seed against a model and save the result:

```bash
export CEREBRAS_API_KEY=...                  # hosted, about two minutes; or use local Ollama below
MIND_DEMO_AI=cerebras npm run demo:seed      # synthetic signals through the real pipeline
npm run demo:summary                         # what happened, and the coverage curve by week
npm run demo:snapshot                        # save it for demo:serve (commit packages/demo-data/snapshot/)
npm run demo:restore                         # put the snapshot back (--force replaces an existing demo database)
npm run demo:reset                           # wipe the demo database
npx mind-demo signal-remove --sender live-check@example.test   # delete a bad signal
```

`mind-demo signal-remove` takes a signal id or dedupe key, or `--sender <address>` for
every signal from one sender, and deletes the signal with its proposed actions, its
events, and its Queue order/plan entries — for a probe or a fixture posted into the
demo by mistake. The API has no delete-signal route, so this is the only way to take
one back out; a Thought it was filed into is left in place (close that goal separately).
Any `demo:*` command above builds it; run it directly as
`npx mind-demo signal-remove …`.

Without a hosted model, use local Ollama (`ollama pull qwen2.5:3b-instruct`, about 2 GB,
once) and leave out `MIND_DEMO_AI`; expect the seed to take much longer and to classify
fewer of the hard cases ([BENCHMARKS.md](BENCHMARKS.md)).

`demo:seed` and `demo:serve` run on the demo's own model config — `demo/ai.yml`
(local Ollama) or, with `MIND_DEMO_AI=cerebras`, `demo/ai.cerebras.yml`, copied to
`<data dir>/demo/config/ai.yml` — so the demo never reads your real `ai.yml` or sends
signal text to a cloud provider you did not choose. Cerebras is opt-in for exactly that
reason: the signals are synthetic, but it is a cloud provider. To use another provider,
edit `<data dir>/demo/config/ai.yml` or set `MIND_AI_CONFIG` to any other `ai.yml`.
The demo also gets its own data dir at `<data dir>/demo/` — database,
`status.json`, snapshots, backups, and the nightly Activity files (which
normally live outside the data dir, in `~/.data/mind/activity`) — and config dir at
`<data dir>/demo/config/` (its own API token, `sensitive.yml`, and settings),
so it never reads your real config, shares your production token, or mixes
state with the real server — set `MIND_DATA_DIR`/`MIND_CONFIG_DIR` to point
it elsewhere.

`demo:seed` makes a real model call for every signal (classification, and another for
each drafted reply). It first replays each persona's earlier traffic over the three weeks
before the current one while its Directions are adopted a batch at a time, so Analytics
can draw a coverage curve with a before and an after; that makes it roughly four times the
model calls of the current week alone (`--no-adoption` or `MIND_DEMO_ADOPTION=0` skips it).
On the reference hardware with local Ollama that is well over ten minutes
([Hardware for the demo](#hardware-for-the-demo)); with a hosted model it is a few. Without a
reachable model the seed still completes, but every signal falls back to a zero-confidence
stub and escalates, which proves nothing. Whether more Directions raise the absorb rate is
decided by the model, not the script: if they do not, the curve shows that.

Directions can also disable themselves during the seed: when the simulated
operator overrides a direction's drafts often enough, the auto-disable rule
fires and the learning loop may propose a fix. That is the system working,
not a broken demo — check the Directions table and Learnings afterwards.

How many signals end up as proposed actions varies run to run — it is a real
model making real decisions, so a seed can legitimately leave the Review
queue nearly empty. `npm run demo:summary` shows what actually happened;
the absorbed, escalated, and digest views are worth exploring either way.

`demo:serve` listens on `MIND_PORT` (default 8787). If that port is already
taken — for example by a mind server that is already running — start the demo
on another one: `MIND_PORT=8799 npm run demo:serve`.

Once `demo:serve` is up you can check it without VS Code:

```bash
TOKEN=$(cat ~/.data/kIiYOSJe/mind/demo/config/token)   # the demo's own token; or $MIND_CONFIG_DIR/token
PORT=${MIND_PORT:-8787}
curl -s -H "Authorization: Bearer $TOKEN" "http://127.0.0.1:$PORT/queue"
curl -s -H "Authorization: Bearer $TOKEN" "http://127.0.0.1:$PORT/summary"
```

See `packages/demo-data/README.md` for details.

## Configuration

Everything lives under `~/.config/kIiYOSJe/mind` (mode 600) and
`~/.data/kIiYOSJe/mind`. The `kIiYOSJe` in those paths and in the Pages URL is
the repository's earlier handle, kept as the folder name so an existing install
keeps its database and token; the product is `mind`, and `MIND_CONFIG_DIR` and
`MIND_DATA_DIR` relocate those directories; `MIND_DB_PATH` relocates the database alone, which is how
`demo:serve` points the server at `demo.db`. `MIND_ADAPTERS=none` registers no
live source, which is how `demo:serve` keeps real mail and calendar events out
of the demo database; the server applies the same lock whenever `MIND_DB_PATH`
names `demo.db`.

- `config/ai.yml` — provider, models, base URL, API key, and optionally `contextTokens` (see [Long messages](#long-messages)). `MIND_AI_CONFIG` names a different file instead; the demo uses its own (`demo/ai.yml`, copied to `<data dir>/demo/config/ai.yml`)
- `config/credentials.yml` — Google, Outlook, GitHub, and Google Messages
  bridge credentials, one or more accounts per source (mode 600, never
  committed)
- `config/notifications.yml` — notification quiet period
- `config/display.yml` — which signal fields the extension shows
- `config/decision.yml` — `confidenceMargin` (0 to 0.2, default 0.05, added to every Direction's threshold) and `injectionModelCheck` (default true: the classify call also asks the model whether a message tries to instruct mind, and a flagged message is held). Also in Settings, Model calls
- `config/meetings.yml` — when a meeting appears in the Digest: `startTime` and `endTime` (your working day, 24-hour `HH:MM`, defaults `09:00` and `17:00`), `earlyMinutes` (default 60: a meeting starting before your day begins or within this long after it is prepared at the end of the previous working day), `imminentMinutes` (default 120), and `enabled`. Also in Settings, Triage
- `config/autolink.yml` — automatic goal linking: `enabled`, `threshold` (default 0.8)
- `config/focus.yml` — the goal focus set: `limit` (1 to 20, default 3), `staleDays` (default 30), `deadlineDays` (default 3). Also in Settings, Goals & learning
- `config/triage.yml` — filing to the Digest: `filingEnabled` (default true) and `filingConfidence` (0.5 to 1, default 0.85). Also in Settings, Triage
- `config/digest.yml` — Digest `interests` and `mute` phrases (up to 100 each)
- `config/sensitive.yml` — the operator's sensitive topics, each with `name`, `keywords` and `enabled`; a message that matches one is held for you
- `config/clarify.yml` — conversations with the people a goal's questions go to: `reviewBeforeSend` (default true), `autoAcceptThreshold` (default off), `trustWindow` (20), `maxAgentMessages` (3), `maxAutoPerDay` (10), `expireHours` (72)
- `config/resilience.yml` — model calls: `timeoutSeconds` (120), `retries` (2), `retryDelayMs` (1000), `breakerFailures` (5), `breakerResetSeconds` (60), `maxConcurrent` (1), `maxPerMinute` (20). These are ceilings: providers that send `x-ratelimit-*` headers (OpenRouter, Groq, Cerebras, DeepSeek, custom gateways) are additionally paced by their own live quota, and every provider has a conservative static requests-per-minute/day table (Google's free tier has no headers, so it is managed statically). Also in Settings, Model
- `config/adapters.yml` — which installed adapter packs are enabled (none by default)
- `config/learning.yml` — the nightly window for the learning loop: `windowStart`, `windowEnd` (24-hour `HH:MM`, local time; default `00:00` to `04:00`), and `reproposeAfterDays` (1 to 365, default 30: how long an accepted or rejected suggestion keeps an identical one from coming back). It also runs when mind has been idle: `idleEnabled` (true), `idleMinutes` (10), `minNewDecisions` (5), `minGapMinutes` (60). Also in Settings
- `config/audio.yml` — voice, speed, tone, speaker, Piper command, voice download
- `config/sending.yml` — the Sending switches in Settings: `sendEnabled` (Directions at `autonomy: send` may send on their own) and `mailboxWriteEnabled` (mind may move mail to Trash). Both off by default; `MIND_SEND_ENABLED` and `MIND_MAILBOX_WRITE_ENABLED`, when set to `true` or `false`, win and lock the switch
- `config/directions/` — your Directions (see above)
- `config/token` — API bearer token
- `config/paused` — send kill-switch flag
- `data/mind.db` — database; `data/demo/` — the demo's own data dir (`demo.db`, backups, snapshots, status) with its config in `data/demo/config/`
- `data/backups/` — a copy of the database every 24 hours (`<db>-<date>.db`, named after the database — `mind-<date>.db` for the real one, `demo-<date>.db` for the demo — the 14 newest of each kept) and
  the copy taken before a migration (`pre-migration-*.db`, never rotated); `data/snapshots/` — named
  archives from `mind snapshot`
- `data/eval-candidates.json` — fixture candidates for the evaluation (see Evaluation)
- `data/voices/` — downloaded Piper voices; `data/audio/` — the rendered
  summary (`summary.wav`) and the text it was made from

Environment overrides: `MIND_AI_PROVIDER`, `MIND_AI_API_KEY`, `MIND_AI_BASE_URL`,
`MIND_AI_CONFIG` (path to a different `ai.yml`; unset means `config/ai.yml`),
`MIND_CLASSIFY_MODEL`, `MIND_DRAFT_MODEL`, `MIND_CONTEXT_TOKENS`, `MIND_RETENTION_DAYS`,
`MIND_SEND_ENABLED`, `MIND_MAILBOX_WRITE_ENABLED`, `MIND_LOG_LEVEL`, `MIND_DIRECTIONS_DIR`, `MIND_DB_PATH`,
`MIND_ADAPTERS` (set it to `none` to start no live source), `MIND_LEARNINGS_DIR`,
`MIND_CONFIG_DIR`, `MIND_DATA_DIR`, `MIND_TEST_TOKEN` (honored only under the test runner),
`MIND_ALLOWED_HOSTS` and `MIND_ALLOWED_ORIGINS` (below), `MIND_PORT` (1024 to 65535, default 8787),
`MIND_BIND_HOST` (default `127.0.0.1`; see [`android/README.md`](android/README.md)),
`MIND_LOG_JSON`, `MIND_DEV_REAL_FIXTURES` (see Evaluation), `MIND_KIRO_BIN` and `MIND_COPILOT_BIN`
(the `kiro-cli` and `copilot` programs for the ACP providers), `MIND_COPILOT_INTEGRATION_ID`,
`MIND_GITHUB_POLL_MS` and `MIND_JIRA_POLL_MS` (poll intervals). The provider API key may also come
from `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`, `GROQ_API_KEY`,
`CEREBRAS_API_KEY`, `DEEPSEEK_API_KEY` or `GITHUB_COPILOT_TOKEN`. Source credentials have their own variables, listed in
[`.env.example`](.env.example). `MIND_RETENTION_DAYS` defaults to 30.

**Secret files.** The server will not start if `token`, `credentials.yml` or `ai.yml` is readable by
group or others. Run `chmod 600` on it; `mind doctor` names the files.

**Your data.** `mind export [file]` writes every table as JSON (mode 600; device token hashes are
left out). `mind purge` lists what it would delete, and `mind purge --yes` deletes the database,
status file, rendered audio and fixture candidates; `--all` also deletes backups, snapshots and the
config directory. Purge refuses to run while the server is up. `mind snapshot [label]`, `mind
snapshots` and `mind restore <label>` archive and restore the database. `mind orphans [--delete]`
finds Thoughts that no signal, action, goal record, or event refers to; `--delete` takes a snapshot
first and refuses while the server is up. `mind export` and `mind orphans` stop with an error when
there is no database. Backups, snapshots and exports hold message content.
After `MIND_RETENTION_DAYS`, a job (every 6 hours) replaces the body of old signals, charter turns
and the first draft kept for learning with `[redacted after Nd]`. The rows stay.

**Host and Origin.** The server answers only requests addressed to `localhost` or an IP
address, and refuses any request that carries a browser `Origin`. That stops a web page from
reaching the API through DNS rebinding, even though every route also needs the token. The
editor, the CLI, and the phone send no `Origin`. If a client reaches the server by a name
(for example `mind.lan`), list it: `MIND_ALLOWED_HOSTS=mind.lan`. A browser origin you trust
goes in `MIND_ALLOWED_ORIGINS` (comma-separated, exact). No CORS headers are sent.

**Migrations.** Before applying a migration to a database that holds data, the server writes
a copy to `backups/pre-migration-<time>-<from>-to-<to>.db` in the data directory (mode 600).
It refuses to start on a database written by a newer version. To roll back, stop the server
and copy that file over `mind.db`.

**Shutdown.** On SIGINT or SIGTERM the server stops the sources, folds the write-ahead log into
the database and exits 0. A second signal exits at once.

**Sending.** A send is claimed and recorded before the provider is called, so a double click
or a retried request sends once. If mind stops mid-send, the next start marks that reply
failed with an `action.send_interrupted` event; check your Sent folder before writing it
again. An approval is for the text you were shown: the signal and goal pages, Map and the Android app send a
`bodyHash` of the draft, and if the draft was edited or steered since, the server refuses it and you
approve the current text. An approval without a `bodyHash` is refused for a draft that was edited.
The gates are read again at send time. A refused approval is recorded as `action.send_refused`; an
automatic send stopped by a gate is recorded as `action.send_blocked`.

## Long messages

A model reads a limited number of tokens at once, its context window, and the
instructions, the message and the answer all share it. Ollama's default window is
4096 tokens, so a newsletter or a long thread can be far bigger than the model can
take. mind therefore fits the message to the window before every model call
(classify, draft, rewrite and goal linking):

1. It drops what costs tokens and says nothing: invisible padding characters,
   tracking URLs (shown as `[link]`) and long encoded blobs.
2. If it is still too long, it keeps the start (65%) and the end (35%) and marks the
   cut, `[… N characters omitted to fit the model's context …]`. The first and last
   paragraphs usually carry the question and the deadline.
3. If the provider still says the prompt does not fit, it retries once with half as
   much of the message.

The full message is always kept in the database; only what is sent to the model is
cut. Model Trace shows how much was omitted for each call (`omittedChars`).

The window mind assumes is `contextTokens` in `ai.yml` (or `MIND_CONTEXT_TOKENS`):
4096 for Ollama, 32000 for other providers. **It does not change the model.** To
let Ollama read more, raise its window first, then tell mind:

```bash
OLLAMA_CONTEXT_LENGTH=8192 ollama serve        # or set it in the Ollama service environment
```

```json
{ "provider": "ollama", "contextTokens": 8192 }
```

Alternatively build a model variant with `PARAMETER num_ctx 8192` in a Modelfile
(`ollama create`) and select that model. A larger window uses more memory (about
150 KB per token for a 4B model such as `qwen3:4b-instruct`, so 8192 tokens is
about 1.2 GB on top of the weights) and makes each call slower, because the model
reads every token of the prompt. **Check Ollama** in Model Trace shows the window a
loaded model is using.

## Behind a proxy

If outbound traffic goes through an HTTP/HTTPS proxy (`http_proxy`/
`https_proxy` set in the environment), two things need to line up:

- **The server** needs `NODE_USE_ENV_PROXY=1` so Node's `fetch` (used by the
  Gmail/Outlook/GitHub adapters and every cloud AI provider) actually routes
  through the proxy — Node does not read `http_proxy`/`https_proxy` on its
  own. Set `no_proxy=localhost,127.0.0.1` alongside it so local-only traffic
  (Ollama on `127.0.0.1:11434`) bypasses the proxy instead of being tunneled
  through it, which most proxies refuse for loopback addresses:

  ```bash
  NODE_USE_ENV_PROXY=1 no_proxy=localhost,127.0.0.1 npm run dev
  ```

- **VS Code** applies the same proxy to extension traffic by default,
  including the extension's calls to the server at `127.0.0.1:8787` — which
  the proxy will also reject. Add a bypass in VS Code's `settings.json`:

  ```json
  "http.noProxy": ["localhost", "127.0.0.1"]
  ```

  Without it, the extension reports "Can't reach the mind server" even
  though the server is running and `curl --noproxy "*" http://127.0.0.1:8787/health`
  succeeds from a terminal.

## API

Every route needs the bearer token (see [Host and Origin](#configuration)). Routes by prefix:

- `GET /health`: process, per-adapter `state` (`ok`, `failing`, `observe`, `not configured`),
  `lastSuccessAt` and `reason`, model circuit state, and the last pull request resolution pass.
- `GET /brief`, `GET /summary` (the transcript), `POST /summary/audio` (render it with Piper),
  `GET /summary/audio` (the WAV).
- `/thoughts`: `GET`, `POST` (`"state": "goal"` creates a goal), `PATCH /:id`. Goal charters:
  `GET|POST /:id/charters`, `GET /:id/charters/:charterId`, and `POST .../ask`, `.../turns`,
  `.../propose`, `.../accept`, `.../abandon`. Open questions: `GET|POST /:id/questions`,
  `PATCH /:id/questions/:qid`, `POST /:id/questions/suggest`, `POST /:id/questions/ask`;
  `GET /:id/conversation`.
- `/goals`: `GET /`, `POST|DELETE /:id/focus`, `POST /:id/prune`, `POST /:id/done`, `DELETE /:id`.
- `/directions`: `GET /`, `POST /`, `PUT|DELETE /:id`, `GET /source`, `POST /reload`,
  `POST /preview`.
- `/actions`: `GET /`, `PATCH /:id`, `POST /:id/send`, `POST /:id/discard`, `POST /:id/steer`.
  A send body carries the `bodyHash` of the draft the operator approved.
- `/signals`: `GET /`, `POST /` (returns `disposition`, `signalId`, `thoughtId`, `actionId`, and
  `reason`), `PATCH /:id`, `GET /:id/explain`, `POST /:id/undo`, `PUT|DELETE /:id/thought` (link or
  unlink a goal), `PUT|DELETE /:id/reviewed`, `POST /:id/acknowledge`.
- `/queue`: `GET /`, `PUT /order`, `PUT /plan`, `GET /:id`.
- `/digest`: `GET /` (filed signals and `timeSensitive` items), `POST /dismiss`, `POST /read`,
  `POST /:id/unfile`, `POST /summarize`.
- `/resolutions`: `GET /`, `POST /:id/trash`, `POST /:id/keep`, `POST /:id/restore`.
- `/metrics`: `GET /`, `/signals`, `/coverage`, `/flow`.
- `/proposals`: `GET /`, `GET /insights`, `GET /schedule`, `GET /:id`, `POST /run`,
  `POST /:id/accept`, `POST /:id/reject`. `GET /learnings`.
- `/events`: `GET /` (`?exclude=<prefix>`), `POST /notes` (the Journal).
- `/stream`: `GET /signals` and `GET /events` (below).
- `/adapters`: `GET /`, `POST /inspect`, `POST /install`, `POST /:id/enable`, `POST /:id/disable`,
  `POST /:id/send`, `DELETE /:id` (built-in sources and adapter packs).
- `/devices`: `GET /`, `POST /pairing`, `DELETE /pairing/:id`, `POST /pair` (the one route that
  takes a pairing code instead of a token), `PATCH|DELETE /:id`.
- `/admin`: `POST /pause`, `/resume`, `/shutdown`, `GET /status`, and `GET|PUT` for `/ai-config`,
  `/notifications`, `/display`, `/audio`, `/autolink`, `/focus`, `/triage`, `/meetings`, `/digest`,
  `/resilience`, `/sending`, `/decision`, `/sensitive`, `/clarify`, `/learning`.

`POST /signals` ingests one signal from any source. Required body fields: `adapter`,
`externalId`, `threadId` (string or null), `sender` (any non-empty string — an email
address for mail, a phone number or username for other channels), `recipients`
(string array), `kind`, `body`, `receivedAt` (ISO 8601), `urgencyHint` (number or
null). Optional: `account`, `dedupeId`, `cc`, `bcc`, `subject`, `htmlBody`. A
validation failure returns `422` with `{ "error": "invalid signal", "issues":
[{ "path", "message" }] }`. Responses are `201` with the full ingest result
(`disposition`, `signalId`, `thoughtId`, `actionId`, `reason`), or `200` with the
same shape when the signal was a duplicate.

`GET /stream/signals` and `GET /stream/events` are Server-Sent Events for other local
programs (read-only, same bearer token, resume with `Last-Event-ID`, `?since=<ISO>`,
`?omitBody=1`; on `/stream/events` also `?kindsOnly=1` and `?interval=<ms>`). The first consumer is a separate extension, Mind Knowledge, which keeps its own
searchable copy of your signals with local embeddings and an `@knowledge` chat. It is a different
product in a different repository and is not part of this entry. It receives full message bodies
over this stream, stores them on your machine, and in chat sends retrieved excerpts to whichever
chat model you pick there. Nothing in mind reads from it yet
(`.kiro/specs/knowledge-base/tasks.md`).

## Tests

```bash
npm test                 # unit tests (vitest)
npm run test:ui          # VS Code extension UI tests in a real extension host
```

`test:ui` launches VS Code via `@vscode/test-electron`, activates the
extension, and opens every section panel to verify it renders. It needs a
display; set `MIND_VSCODE_EXECUTABLE` to a `code` binary to reuse an installed
VS Code instead of downloading a test build.

### Evaluation

A labelled set of synthetic signals runs through the real pipeline (match,
decide, gates, record) with recorded model output, and reports how well it
surfaces the right few and absorbs the rest. No model is called and nothing is
sent.

```bash
npx tsc --build
node packages/pipeline/dist/eval/cli.js            # text report
node packages/pipeline/dist/eval/cli.js --json     # JSON report
node packages/pipeline/dist/eval/cli.js --live     # the configured model; manual, not run in CI
node packages/pipeline/dist/eval/cli.js --live --only <id>,<id>   # re-check named fixtures
```

The report gives surface recall, surface precision, false-absorb rate, direction
accuracy, gate violations (must be 0), and signals per Thought. Fixtures marked
`known` are documented gaps and are listed apart, not counted. The recorded run
checks the pipeline's plumbing and its rules. It says nothing about model quality
until a `--live` run is attached to a change. Fixtures live in
`packages/pipeline/eval/`.

**Fixtures from your own misclassifications.** Each time you pull a signal out of the
Digest with "Move to Map", the nightly and idle learning run writes a candidate fixture
for it to `eval-candidates.json` in the data directory (mode 600). The configured model
rewrites the message as an invented one first, the sender is replaced, and the model's own
wording about the real message (intent, commitment) is dropped, so no real name, address, or
number is kept; with no model, no candidate is made. Each run looks at five signals at most, and
a signal is looked at once: removing a candidate from the file does not bring it back. Review the file and copy the
ones you agree with into `packages/pipeline/eval/fixtures.json`, after replacing the recorded
answer (the model's wrong one) with the right one. To see how another provider would have done,
after the fact and within its rate limits (calls go through the call queue), point the run at a
second config folder whose `ai.yml` names that provider. `ai.yml` wins over environment variables,
so the folder is the reliable switch:

```bash
mkdir -p /tmp/mind-other && cat > /tmp/mind-other/ai.yml <<'EOF'
provider: openai-compatible
baseURL: https://example.test/v1
classifyModel: some-model
apiKey: your-key-here
EOF
chmod 600 /tmp/mind-other/ai.yml
MIND_CONFIG_DIR=/tmp/mind-other node packages/pipeline/dist/eval/cli.js --live \
  --fixtures ~/.data/kIiYOSJe/mind/eval-candidates.json
```

Run it once with your normal config and once like this, and compare the two reports. The candidates
are your real misclassifications, rewritten; the provider receives only the rewritten text.

For development only, `MIND_DEV_REAL_FIXTURES=true` keeps the real subject and text instead, in a
separate `eval-candidates.real.json`. That file holds your mail: never copy or commit it. The
setting is ignored, with a warning, when `NODE_ENV=production`.

## License

BSD-3-Clause. See [LICENSE](LICENSE).

## Trademarks

Product names used here — including Gmail, Google Calendar, Google Messages,
Microsoft Outlook, GitHub, Jira, Confluence, VS Code, Kiro, and
Copilot — are trademarks of their respective owners. They are used only to
describe interoperability with those products. This project is not affiliated
with, endorsed by, or sponsored by any of them.
