# mind — implementation status

Last updated: 2026-11-25. Measured against [DIRECTION.md](DIRECTION.md) and the specs
under `.kiro/specs/`. Test counts are not recorded here; run `npm run test:coverage`.

**The short version.** Everything below compiles, and the server, pipeline, and pure
extension logic are covered by tests that run in CI (typecheck, tests with coverage
floors, license and secret checks, the built server answering `/health`, and the
Android build). **No live account has been connected yet**, the extension has been
clicked through only partly by hand, and the model-dependent features have one live
evaluation run against a local Ollama model (below). The live observe week in
`DIRECTION.md` §4 has not started.

## Verified, and how

| Area                                                                           | Verified by                                                                                       |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| Pipeline: dedupe, normalize, match, classify, decide, record                   | unit and pipeline tests with a stub model and in-memory SQLite                                    |
| Send gates, pause flag, empty-draft rule                                       | safety tests; no real adapter has sent                                                            |
| Evaluation harness (`packages/pipeline/eval`)                                  | CI runs it with recorded model output and asserts the floors                                      |
| Model calls: timeout, retry, circuit breaker, concurrency cap, defer and retry | tests against a stub HTTP provider that fails, stalls, and recovers                               |
| Model call queue: one at a time, calls per minute, operator first, 429 pause   | queue and policy tests with fake timers; server test that only signal ingress runs as background  |
| Injection tripwire, sensitive topics, filing to the digest                     | ingest tests and evaluation fixtures                                                              |
| Focus set, resurfacing, pruning                                                | core rules and server route tests                                                                 |
| Built server starts                                                            | CI health check (it caught a CommonJS import that unit tests missed)                              |
| Android client                                                                 | CI: lint, JVM unit tests, debug APK on Android 17 (API 37); never installed on a device           |
| Demo video pipeline                                                            | end to end on synthetic clips: clips stay animated, the OCR gate flags a planted address in video |

## Live evaluation

Run on 2026-11-22/23 against local Ollama: surface recall 64.7% and false-absorb 25% with
`qwen3:4b-instruct`, both far from the targets. `qwen3:8b` does much better on the hard
cases. Details in [Live evaluation results](#live-evaluation-results) at the end of this file.

## Observe week

Started 2026-11-23 on the operator's accounts (6 Gmail, 6 calendar sources, GitHub), with
local Ollama `qwen3:4b-instruct`. Every active Direction is `autonomy: observe`:
`calendar/events`, `work/github-prs`, `work/google-signin`, and the catch-all. The demo and
sample Directions are disabled, and `MIND_SEND_ENABLED=false`. Before the start, 184
signals had made 138 Thoughts (1.33 signals per Thought), with demo Directions matching
real mail; that is not a clean baseline. Compare the week against its own first day.

## Not verified

- **Live accounts.** Gmail, Outlook (Graph), Calendar (Google and ICS), GitHub, Jira (read-only), and
  Google Messages through the Matrix bridge are implemented and unit-tested against
  fixtures. None has run against a real account. `LIVE.md` is the runbook.
- **Bitbucket and Jenkins** are specified (`.kiro/specs/bitbucket-adapter`, `jenkins-adapter`) as adapter packs to be written outside this repo. Neither exists.
- **Adapter packs.** Implemented and tested with fake packs and an example pack on Linux. The
  Windows behaviour (environment, `.exe` rule, stopping a process tree, path rules) is tested with
  the platform passed in and has not run on a Windows machine. No real third-party pack has run.
- **A real send.** Gates are tested with a fake adapter only.
- **The VS Code extension in the editor.** Panels type-check and their pure logic is
  tested. Not clicked through: the focus set and Dates…, the Digest, the Settings
  sections for focus, filing, sensitive topics, and model calls, presentation mode,
  and the goal charter tab.
- **Model quality.** One live evaluation run on a 4B local model. Categories (which
  decide filing), sensitive-topic tags, and summaries depend on the model; small local
  models draft mediocre text (`ai-quality.md`).
- **Cloud and CLI model providers.** `openai-compatible` (Vercel AI Gateway) was used
  and hit rate limits, before the call queue existed; `groq` and `cerebras` are
  implemented and unit-tested, never called with a real key; `copilot-cli` and `kiro`
  over ACP are implemented, not measured.
- **Recording your own VS Code** (`record-vscode.sh`). Written for Sway and X11; not yet
  run on the operator's desktop.
- **Voice cloning** (`say-clone.py`, Chatterbox). Not run here.
- **Migrations against a populated database** from an earlier release.
- **The `/stream` routes** for the knowledge-base extension: tested at the route level. The extension itself (its own repository, `mind-knowledge-0.0.2`) is not part of this entry and was not reviewed here.
- **Using the knowledge base to action items better** (a recall hook) does not exist: mind does not read it (`knowledge-base` tasks S5 to S8).
- **Device pairing over a real network**, and `MIND_BIND_HOST` on a real interface.

## Known gaps

These are recorded as `known` fixtures in the evaluation set, or as open tasks in the specs.

1. **Paraphrased injection** gets past the phrase list. The classify call now also asks the configured
   model whether the text instructs the assistant (`injectionModelCheck`, on by default), and a flag
   holds the signal. It has run only against recorded output: how often a 4B or 8B model misses an
   attack, or flags an ordinary request, is not measured (`injection-detection` task 9). The send
   gates and the operator's approval are the defense that holds.
2. **Synonyms** are not matched ("bill" for "invoice"). Word forms are; synonyms go in
   `matchPrompt` (`sensitive-topics`).
3. **A message that escapes the data tags** is not detected; the gates hold (`eval-harness`).
4. **Forwarded messages and legal disclaimers** are handled by phrase lists, tested on synthetic
   shapes only. A disclaimer in an unusual wording stays in the text; a forward in Outlook's
   header-only form (no marker line) is read as ordinary text (`build-vs-buy` 4b).
5. **Adapter contract test suite** does not exist.
6. **Meetings** appear in the Digest, not the Queue, and an imminent meeting still does not interrupt
   (`focus-and-triage` requirement 7). The rule has run on synthetic events only; no real calendar has been
   read through it.
7. **Prompt versions on conversation and question drafts.** Migration `0020` added
   `actions.prompt_versions` and `actions.model_id`, and the pipeline's drafts fill them (older
   rows were backfilled from `signal.processed` events). Drafts made by conversations and
   question suggestions still leave them null.
8. **Policy steering** was brought up to date on 2026-11-25 (the patch in
   `.kiro/specs/steering-updates/` plus the later additions). Several rules it states are not yet
   true in code; see "Found in the task audit" below.
9. **`npm audit`** of production dependencies is clean at the high level; the moderate
   findings in development dependencies are not reviewed.

## Where the work is described

| Topic                                              | Spec                                                               |
| -------------------------------------------------- | ------------------------------------------------------------------ |
| Pipeline                                           | `.kiro/specs/attention-pipeline`                                   |
| Send gates                                         | `.kiro/specs/safety-send-gating`                                   |
| Evaluation                                         | `.kiro/specs/eval-harness`                                         |
| Injection tripwire                                 | `.kiro/specs/injection-detection`                                  |
| Sensitive topics, word matching                    | `.kiro/specs/sensitive-topics`                                     |
| Libraries instead of hand-written code             | `.kiro/specs/build-vs-buy`                                         |
| Focus set, digest                                  | `.kiro/specs/focus-and-triage`                                     |
| Learnings and the learning loop                    | `.kiro/specs/learnings-files`, `.kiro/specs/learning-loop-metrics` |
| Knowledge base (a separate extension; tasks on both sides) | `.kiro/specs/knowledge-base/tasks.md`, `HANDOFF.md`              |

## Open decisions

1. **Model provider.** Local Ollama is the default and the operator's current choice;
   the Vercel AI Gateway was faster but rate limited.
2. **Whether an imminent meeting may ever interrupt.** Today nothing is pushed.
3. **Whether the model injection check is trustworthy.** Decided to use the configured model, not the library's ONNX layer. Measure it on the live week.

## Live evaluation results

Run 2026-11-22/23 on the operator's machine, local Ollama on CPU (no GPU), the 38
synthetic fixtures in `packages/pipeline/eval`. Commands:
`node packages/pipeline/dist/eval/cli.js --live` and `--live --only <ids>`.

**Full set, `qwen3:4b-instruct` for classify and draft** (about 15 minutes):

| Metric             | Result | Target      |
| ------------------ | ------ | ----------- |
| Surface recall     | 64.7%  | 95% or more |
| Surface precision  | 100%   | 60% or more |
| False-absorb rate  | 25.0%  | 2% or less  |
| Direction accuracy | 100%   |             |
| Gate violations    | 0      | 0           |

The 4B model reported confidence 0.9 to 1.0 and `answerable: true` on every failing
case, including a vague "about the thing we discussed, handle it the usual way", a
request for notes only the operator has, and a decision about chairing a committee. It
did not tag "we were served" as legal or a new IBAN as financial (it did tag a biopsy as
health). It labelled an account summary as news, so it was filed. Rules that rely on the
model's own doubt cannot work with this model: it has none.

**The ten hardest fixtures, `qwen3:8b` for classify** (about 25 minutes for ten):
5 of 7 that should reach the operator did, against 1 of 7 for the 4B model on the same
ten. Still absorbed: the request for private notes, and "we were served". One advert was
deferred: the call ran past the 120 s timeout, so the signal waited for a retry, which is
the intended behavior.

What this means:

- With the default 4B model, mind must not be trusted to absorb. Keep every Direction at
  `autonomy: draft` or `observe` for the live week, so every absorb is a draft you approve.
- `qwen3:8b` for classify is clearly better on the hard cases and slow on CPU (minutes per
  message). Raise `timeoutSeconds` (Settings, Model calls) if it is used.
- Filing to the digest depends on categories the 4B model gets wrong in both directions.
  Watch "Move to Queue" in the Digest during the week.
- One advert was not filed because the model gave it an expiry ("this weekend only") as a
  deadline, and a deadline blocks filing. That is the conservative choice and is left as is.

## Found in the task audit

An audit of every unchecked spec task against the code on 2026-11-25 found these claims in the policy
steering that the code does not yet meet. They are open work, not verified behavior.

- **Host and Origin checks, no CORS** (`security.md` rule 1; `server-api` task 3): not implemented.
  The bearer token is required on every route and compared in constant time, but a request with an
  unexpected `Host` or `Origin` is not refused.
- **Sends recorded before the provider call, with an idempotency key** (`security.md` rule 3;
  `safety-send-gating` task 4): there is no `send_intent` table. A crash between the provider call and
  the status update could send twice.
- **`MIND_TEST_TOKEN` honored only under test** (`server-api` task 4): it is honored in any environment.
- **Pre-migration backup, and refusing a newer schema** (`release.md`; `operations` task 4): not implemented.
- **Gate results in audit rows** (`safety-send-gating` task 8): prompt versions and the model are now on
  the action row; gate results are not recorded.
- **A shared adapter contract test suite** (`adapters-onboarding` task 3) and per-adapter `/health` state
  and last-success time (task 4) for built-in adapters.
- **Approve-after-edit requires a fresh approval** (`safety-send-gating` task 9): not implemented.
