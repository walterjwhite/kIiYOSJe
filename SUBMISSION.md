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

## 2. What it does

The demo runs from a clean clone with `npm run demo:serve` (no accounts, no model)
and the screens below are the ones the video walks:

- **Queue** — open goals, not mail, with what arrived for each.
- **Map** — signals that matched no rule, with a timing and a drag onto a goal.
- **Direction + Preview** — a YAML rule and a dry run over stored signals that
  writes nothing.
- **Approval** — a drafted reply waits; sending happens only on a click, and
  only while the gates pass.
- **Digest** — what was filed as noise, so nothing is silently lost.
- **Analytics** — the coverage curve: absorbed share against Directions in force.
- **Model Trace** — every model call, its latency, and its outcome.

The measured claim: absorb rate has to rise as Directions cover more of what
arrives. It is published even where it fails — 21% against a 60% bar, with the
diagnosis, in [RESULTS.md](RESULTS.md). `mind coverage` now prints digest-filed
signals in their own column rather than inside "absorbed", so a Direction that
files a notification cannot be mistaken for one that answered it. The 2026-11-23
to 2026-11-30 window had none of them. The week after the posture change is
published as its own dated series, and it closes on 2026-12-13 — after this
window ends on 2026-12-04 — so **the second series is a commitment, not a result
in hand: what a judge can read here is 21% against 60% and its diagnosis, and no
claim in this submission rests on the later number.** `mind reprocess` (#58, a dry run by
default) can replay the 2026-11-16 to 2026-11-30 stored signals under the digest
posture before the deadline; that is a replay of old signals under today's
Direction set, not a live week, and RESULTS.md labels it as one.

## 3. What is deliberately not built

- **Multi-user.** One server, one database, one person's accounts. Policy files
  already carry to a team; the instance does not.
- **Bitbucket and Jenkins adapters.** Provided as external adapter packs, per
  `.kiro/specs/bitbucket-adapter` and `jenkins-adapter`; nothing for them is in
  this repository.
- **Autonomous sending as the default.** Every Direction ships at `observe` or
  `draft`; the send path is gated and reviewed, not assumed.
- **A polished mobile client.** `android/` reached parity with the extension on
  2026-11-30 (#80) and CI lints, tests and builds it, but it has never been run
  on a device, and it is not in the demo.
- **Knowledge-base reads from the server.** Specified, not built
  (`.kiro/specs/knowledge-base`, tasks S5 onward).

## 4. How Kiro was used

Steering, specs, and hooks under `.kiro/` drove the build; the source, tests, and
docs were written through it. The README section
["How Kiro was used"](README.md#how-kiro-was-used) names the cases; the index in
[`.kiro/specs/README.md`](.kiro/specs/README.md) is the task-by-task record, and
`agent-guard` enforces the steering's protected-path list in CI.

## 5. Integrations and egress

Every adapter is official and operator-authorized; the endpoints, scopes, and
terms are listed row by row in [DISCLOSURES.md](DISCLOSURES.md). Most are
read-only (GitHub, Jira, calendar); sending exists only for Gmail, Outlook, and
the Google Messages bridge, and only after approval. The single runtime egress
path outside those adapters is the configured model provider — local Ollama by
default — described in `privacy-data.md`. Tests never call a real provider.

## 6. What is unverified

- **Live accounts.** Gmail, Calendar, and GitHub have run in observe-only mode
  against the operator's accounts (details in [STATUS.md](STATUS.md)); Outlook,
  Jira, and Google Messages are tested against fixtures only.
- **A real send.** The gates are exercised with a fake adapter; no message has
  been sent from this build.
- **Model quality.** One live evaluation set, local models; the numbers and misses
  are in STATUS.md and [BENCHMARKS.md](BENCHMARKS.md).
- **The extension in an editor.** Panel logic is tested and hosted in a harness;
  sections of the real webview were clicked through only partly.
- **The demo video.** It exists as a script and a recorded sample. The paused-send
  beat (07b-gate) shows the pause and the unchanged draft, and the narration says
  only that; it does not click Approve, so no refusal is filmed. The Kiro-loop beat
  (10b-kiro) is written but has no recording, and `scripts/demo-video/lib/lib.mjs`
  leaves a shot with no recording out of the cut rather than narrating a slate, so
  the cut is 12 shots until that clip exists.
- **The absorb-rate bar.** Not met: 21% against 60%. The cause is diagnosed in
  RESULTS.md, and the Direction change that addresses it is dated so the old curve
  and the new one can be read side by side.

## Provenance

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
