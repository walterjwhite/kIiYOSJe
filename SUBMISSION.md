# mind — submission

One page, in the order the steering asks for. Links go to the evidence.

## 1. The problem

Your attention is the scarce resource, and the tools built for it are inboxes
with a faster conveyor belt. Every message, meeting invite, and pull request
arrives as the same shape of interruption, and the work of deciding what
actually needs you is done again, by hand, every day. What is missing is a
written policy for attention: rules you can read, review, and measure, so the
routine answer is the one you already agreed to, and the ambiguous or costly
case is the only one that reaches you.

## 2. Provenance: built inside the window

Built inside the window (2026-11-14 onward). A separate prototype repository from
the same author, 2026-11-14 to 2026-11-18, was ported into this one; its history is
preserved behind the pushed `mind-parity-*-2026-11-18` tags, and the port kept each
commit's original author date, which is why `main`'s first commits and the
prototype's share their timestamps to the minute. The old-to-new hash map from the
2026-11-27 identity rewrite is committed at
[docs/commit-map.txt](docs/commit-map.txt). Nothing predates 2026-10-30, and
nothing comes from a third party. The AI tools used, the 35 labelled agent pull
requests one by one, and what "reviewed" means for them are in
[DISCLOSURES.md](DISCLOSURES.md) and [docs/agent-prs.md](docs/agent-prs.md).

## 3. What it does

The demo is a real server on your machine with synthetic data and no accounts. It
opens populated from a clean clone: `packages/demo-data/snapshot/` holds one real
seed (114 signals, 80 Thoughts, Cerebras `qwen-3.8-27b`, 2026-12-02), and
`npm run demo:serve` restores it on first run with no model and no key. Re-seeding
is optional and needs a provider (about ten minutes hosted, longer on a local
model); the commands are in [README.md](README.md#judge-path). The screens
below are the ones the video walks; four single frames from an earlier
recording are stills in [README.md](README.md#what-it-looks-like):

- **Queue** — open goals, not mail, with what arrived for each; Focus narrows
  the view to the goal in play.
- **Map** — signals that matched no rule, with a timing; drag one onto a goal
  to link it.
- **Direction + Preview** — a YAML rule and a dry run over stored signals that
  writes nothing.
- **Approval** — a drafted reply waits; sending happens only on a click, and
  only while the gates pass.
- **Learnings** — a suggested rule waits for a yes before it joins the
  Directions.
- **Policies + Effectors** — YAML guardrails (rates, budgets, quiet hours,
  trust tiers) and the named multi-step actions they govern.
- **Model Trace** — every model call, its latency, and its outcome.
- **The Kiro loop** — shown as a card, not footage: spec, task list, edit
  hook, diff.

Digest and Analytics are built and covered by tests but did not fit the
three-minute cut.

The measured claim: absorb rate has to rise as Directions cover more of what
arrives. **It is published where it fails: 21% against a 60% bar, with the curve
falling (46% → 16% → 13%), and the diagnosis, in [RESULTS.md](RESULTS.md).** The
whole result is a miss, and that page says so in its first paragraph.

The metric now separates the two things a Direction can do. `mind coverage` prints
a **Digest-filed** column beside the count it already had, and the headline is the
**answered rate**: absorbed minus digest-filed. A Direction that files a
notification cannot be mistaken for one that answered it. For the 2026-11-23 to
2026-11-30 window no signal was filed, so the answered rate is the same 21% — the
column splits a count that already existed, and it can only lower the number.

The week after the posture change is published as its own dated series, and it
closes on 2026-12-13 — after this window ends on 2026-12-04 — so **the second
series is a commitment, not a result in hand: what a judge can read here is 21%
answered against 60% and its diagnosis, and no claim in this submission rests on
the later number.** `mind reprocess` (#58, a dry run by default) can replay the
2026-11-16 to 2026-11-30 stored signals under the digest posture; that replay has
**not** been run for this submission, because it needs the operator's live
database, and RESULTS.md says so instead of quoting a number.

## 4. What is deliberately not built

- **Multi-user.** One server, one database, one person's accounts. Policy files
  already carry to a team; the instance does not.
- **Bitbucket and Jenkins adapters.** Provided as external adapter packs, per
  `.kiro/specs/bitbucket-adapter` and `jenkins-adapter`; nothing for them is in
  this repository.
- **Autonomous sending as the default.** Every Direction ships at `observe` or
  `draft`; the send path is gated and reviewed, not assumed.
- **A polished mobile client.** `android/` reached parity with the extension on
  2026-11-30 (#80) and CI lints, tests and builds it, but it has never been run
  on a device, it is not in the demo, and the top-level README no longer presents
  it as a client you can use.
- **Knowledge-base reads from the server.** Specified, not built
  (`.kiro/specs/knowledge-base`, tasks S5 onward).

## 5. How Kiro was used

Steering, specs, and hooks under `.kiro/` drove the build; the source, tests, and
docs were written through it. The README section
["How Kiro was used"](README.md#how-kiro-was-used) names the cases; the index in
[`.kiro/specs/README.md`](.kiro/specs/README.md) is the task-by-task record — 30
specs, 276 tasks checked, 104 open, and a CI step that fails if the page drifts
from the checkboxes — and `agent-guard` enforces the steering's protected-path
list in CI.

## 6. Integrations and egress

Every adapter is official and operator-authorized; the endpoints, scopes, and
terms are listed row by row in [DISCLOSURES.md](DISCLOSURES.md). Most are
read-only (GitHub, Jira, calendar); sending exists only for Gmail, Outlook, and
the Google Messages bridge, and only after approval. The single runtime egress
path outside those adapters is the configured model provider — local Ollama by
default — described in [`.kiro/steering/privacy-data.md`](.kiro/steering/privacy-data.md). Tests never call a real provider.

## 7. What is unverified

- **The demo from a clean clone.** `npm run demo:serve` restores the committed
  snapshot (114 signals, 80 Thoughts, Cerebras `qwen-3.8-27b`, 2026-12-02) in about
  5 s, and CI checks that `/queue` is populated after the restore. That is one
  real seed, not a curated one: its coverage curve falls rather than rises as
  Directions are adopted, and its Digest holds only the three newsletters the
  `digest`-posture Direction filed. The other panels are not checked by CI.
- **The video.** The cut is 2:40 over 11 shots, recorded 2026-12-04 against the
  demo server by the in-extension demo director, and hosted on
  [YouTube](https://youtu.be/g4pPAHri3qc); `out/` is ignored build output, so
  the file itself is not in the repository. Every clip passed the email and
  OCR gate. The Kiro loop appears as a rendered card (spec, task list, edit
  hook, diff), not recorded footage: no Kiro IDE session was available on the
  recording machine. The two moments a reader
  cannot get from this README — the migration guard refusing an edited migration,
  and an approval refused with `action.send_refused` — are covered by tests, not
  by footage: `scripts/check-migrations.mjs` and
  `packages/server/src/action-send-routes.test.ts`.
- **A screenshot tour.** Four single frames of that 2026-11-30 recording are in
  [docs/images/](docs/images) and shown in
  [README.md](README.md#what-it-looks-like): Queue, Map with a drafted reply,
  Digest, and Model Trace. They are that build's panels, so they are as old as
  the video, and four screens are not a tour: no Android client, no Direction
  Preview, no Analytics.
- **Live accounts.** Gmail, Calendar, and GitHub have run in observe-only mode
  against the operator's accounts (details in [STATUS.md](STATUS.md)); Outlook,
  Jira, and Google Messages are tested against fixtures only.
- **A real send.** The gates are exercised with a fake adapter; no message has
  been sent from this build.
- **Model quality.** One live evaluation set, local models; the numbers and misses
  are in STATUS.md and [BENCHMARKS.md](BENCHMARKS.md).
- **The extension in an editor.** Panel logic is tested and hosted in a harness;
  sections of the real webview were clicked through only partly.
- **Android on a device.** Never run on one; only linted, unit-tested and built.
- **The absorb-rate bar.** Not met: 21% answered against 60%. The cause is
  diagnosed in RESULTS.md, and the Direction change that addresses it is dated so
  the old curve and the new one can be read side by side.
