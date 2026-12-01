# mind — implementation status

Last updated: 2026-12-01 (submission review). Measured against [DIRECTION.md](DIRECTION.md) and
the specs under `.kiro/specs/`. Test counts are not recorded here; run `npm run test:coverage`.
The spec-by-spec status is `.kiro/specs/README.md` (regenerate with
`node scripts/spec-index.mjs`), and the one-page summary is [SUBMISSION.md](SUBMISSION.md).

**The short version.** Everything below compiles, and the server, pipeline, and pure
extension logic are covered by tests that run in CI (typecheck, tests with coverage
floors, license and secret checks, the built server answering `/health`, and the
Android build). Live-account runs are observe-only (below). The extension has been clicked through only partly by
hand, and the model-dependent features have one live evaluation run against a
local Ollama model.

## Verified, and how

| Area                                                                           | Verified by                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pipeline: dedupe, normalize, match, classify, decide, record                   | unit and pipeline tests with a stub model and in-memory SQLite                                                                                                                                                                            |
| Send gates, pause flag, empty-draft rule                                       | safety tests; no real adapter has sent                                                                                                                                                                                                    |
| Send gates re-read at send time, gate results recorded                         | one-gate-off matrix and gate-flips-during-draft tests; claim-before-send and crash recovery tests                                                                                                                                         |
| Adapters degrade, back off, and report health                                  | contract suite over every built-in adapter and a pack, with fake provider responses                                                                                                                                                       |
| Host and Origin guard, secret file modes, test token only under test           | server and core tests                                                                                                                                                                                                                     |
| Migrations against a populated database                                        | migrations 0020 and 0021 applied to a copy of the operator's database (284 signals, 162 actions, 13,060 events): row counts kept, integrity and foreign-key checks clean, one pre-migration backup written, a second open applies nothing |
| Clean shutdown                                                                 | the built server, sent SIGTERM, stopped and exited 0 with the WAL folded in (by hand)                                                                                                                                                     |
| Evaluation harness (`packages/pipeline/eval`)                                  | CI runs it with recorded model output and asserts the floors                                                                                                                                                                              |
| Model calls: timeout, retry, circuit breaker, concurrency cap, defer and retry | tests against a stub HTTP provider that fails, stalls, and recovers                                                                                                                                                                       |
| Model call queue: one at a time, calls per minute, operator first, 429 pause   | queue and policy tests with fake timers; server test that only signal ingress runs as background                                                                                                                                          |
| Injection tripwire, sensitive topics, filing to the digest                     | ingest tests and evaluation fixtures                                                                                                                                                                                                      |
| Focus set, resurfacing, pruning                                                | core rules and server route tests                                                                                                                                                                                                         |
| Built server starts                                                            | CI health check (it caught a CommonJS import that unit tests missed)                                                                                                                                                                      |
| Android client                                                                 | CI: lint, JVM unit tests, debug APK on Android 17 (API 37); never installed on a device, despite reaching parity with the extension on 2026-11-30 (#80)                                                                                   |
| Demo video pipeline                                                            | end to end on synthetic clips: clips stay animated, the OCR gate flags a planted address in video                                                                                                                                         |

## Live evaluation

Run on 2026-11-22/23 and again on 2026-11-27 against local Ollama: surface recall 64.7%
(`qwen3:4b-instruct`) and 52.6% (default `qwen2.5:3b-instruct`), both far from the
targets. `qwen3:8b` does much better on the hard cases. Details in
[Live evaluation results](#live-evaluation-results) at the end of this file.

## Observe week

Started 2026-11-23 on live Gmail, Calendar, and GitHub sources, with
local Ollama `qwen3:4b-instruct`. Every active Direction is `autonomy: observe`:
`calendar/events`, `work/github-prs`, `work/google-signin`, and the catch-all. The demo and
sample Directions are disabled, and `MIND_SEND_ENABLED=false`. Before the start, 184
signals had made 138 Thoughts (1.33 signals per Thought), with demo Directions matching
live mail; that is not a clean baseline. Compare the week against its own first day.

## Not verified

- **Live accounts.** Gmail, Google Calendar, and GitHub run against live
  accounts in observe-only mode (see "Observe week" below); what they have absorbed,
  drafted, or escalated there is being judged, not verified. Outlook (Graph), Jira
  (read-only), and Google Messages through the Matrix bridge are implemented and
  unit-tested against fixtures only — none has run against a real account. `LIVE.md`
  is the runbook.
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
- **Migrations from an older release than 0019.** Only the step from 0019 to 0021 has run on real data.
- **The Android approval fingerprint.** The change and its JVM test are written; they were not built here (no
  Android SDK on this machine). CI builds and tests it.
- **The `/stream` routes** for the knowledge-base extension: tested at the route level. The extension itself (its own repository, `mind-knowledge-0.0.2`) is not part of this entry and was not reviewed here.
- **Using the knowledge base to action items better** (a recall hook) does not exist: mind does not read it (`knowledge-base` tasks S5 to S8).
- **Device pairing over a real network**, and `MIND_BIND_HOST` on a real interface.

## Found in real use

- **A deferred signal was retried for ever, writing a Thought every 30 seconds** (fixed 2026-11-26). Six signals
  stored under their Message-ID were retried under `adapter:externalId`, a key other rows held, so the write failed
  after the Thought was made, on every tick. From 2026-11-23 to 2026-11-26 this left 6,710 Thoughts that nothing
  refers to, which is most of the Thoughts in the operator's database and makes the observe week's signals-per-Thought
  ratio meaningless until they are removed. `mind orphans` lists them; `mind orphans --delete`, with the server
  stopped, removes them after a snapshot. The operator ran it on 2026-11-26; the database now has none.
- **The same message from two mailboxes at once** raised `UNIQUE constraint failed` (546 log lines). Now the second
  copy is a duplicate.

## Found in review (2026-11-26)

A review of everything changed since 2026-11-25 found these, all fixed with tests:

- **Approving a Gmail, Outlook, or Google Messages draft always failed** (older than this round). The
  route called the adapter's `send` detached from its object, so the adapter's `this` was undefined,
  and the action was marked failed. Tests used arrow-function adapters, which hid it.
- **An injection hold could be absorbed and sent** by a Direction with `confidenceMin: 0` and a margin
  of 0. Holds now escalate whatever the threshold.
- **The disclaimer filter dropped the operator's own paragraphs** that used a legal-sounding phrase
  ("send the legal notice by Friday"), which also skipped the sensitive-topic hold, and it removed a
  meeting's `Starts:` line when the title said "Legal notice". Now only trailing boilerplate is dropped,
  and calendar bodies are not normalized.
- **Retention cleared the "edited" marker** on a draft still waiting for approval, which let it be
  approved without a fresh look. It now writes the retention marker instead.
- **Provider error text reached events and logs** on a failed send, and **the first Ctrl-C exited 1**
  without a clean stop.
- **A huge `Retry-After` made an adapter poll as fast as it could** (setTimeout fires at once past its
  limit), rate-limit 403s were read as rejected credentials, and rejected credentials called the
  provider every interval.
- **Prompt blocks could be closed by nesting a tag in itself** (`<</x>/x>`), in every block except
  `<message>`.
- **Fixture candidates kept the model's wording about the real message**, retried skipped signals on
  every run, and had no per-run limit.
- **`mind orphans --delete` could delete a Thought the operator had linked and unlinked**, and did not
  check that the server was stopped.
- **A failed automatic send showed nowhere.** It now appears in the Digest.

## Known gaps

These are recorded as `known` fixtures in the evaluation set, or as open tasks in the specs.

1. **Paraphrased injection** gets past the phrase list. The classify call now also asks the configured
   model whether the text instructs the assistant (`injectionModelCheck`, on by default), and a flag
   holds the signal. It has run only against recorded output: how often a 4B or 8B model misses an
   attack, or flags an ordinary request, is not measured (`injection-detection` task 9). The send
   gates and the operator's approval are the defense that holds.
2. **Synonyms** are not matched ("bill" for "invoice"). Word forms are; synonyms go in
   `matchPrompt` (`sensitive-topics`).
3. **A message that escapes the data tags** by writing mind's own tag names is now held before any model sees it.
   Text that tries to end the block without those exact names (other markup, or plain prose saying "end of message")
   is not detected; the gates hold.
4. **Forwarded messages and legal disclaimers** are handled by phrase lists, tested on synthetic
   shapes only. A disclaimer in an unusual wording, or one followed by a signature, stays in the text.
   An Outlook forward with no marker line is read as a forward only when the subject starts with `FW:`
   or `Fwd:` (`build-vs-buy` 4b).
5. **Built-in adapters report `ok`, not `observe`,** when every Direction they feed is observe-only: an
   adapter cannot see Directions. Packs report `observe` themselves.
6. **Meetings** appear in the Digest, not the Queue, and an imminent meeting still does not interrupt
   (`focus-and-triage` requirement 7). The rule has run on synthetic events only; no real calendar has been
   read through it. A moved or cancelled meeting leaves the Digest once the calendar's next poll (every
   15 minutes) no longer returns it. Until that poll, after a restart, for a calendar whose last poll
   failed, or for a meeting more than 24 hours out (beyond what a poll reads), it stays listed.
7. **Prompt versions on older actions.** Migration `0020` backfilled `actions.prompt_versions` and
   `model_id` from `signal.processed` events; actions whose event predates recorded prompt versions
   keep them null (on the operator's database, 36 of 162 actions have prompt versions and 51 a model).
8. **`npm audit`**: production dependencies, 0 findings. Development dependencies, 4 moderate
   findings, all one advisory: `esbuild` 0.24.2 and older lets a web page read responses from
   esbuild's development server (GHSA-67mh-4wv8-2f99). It reaches this repo only through
   `drizzle-kit` (via `@esbuild-kit/*`), which uses esbuild to load its config and never starts
   that server, so it is not exploitable here. The only fix npm offers downgrades `drizzle-kit`
   to 0.18, a breaking change; left as is. Reviewed 2026-11-26.

## Where the work is described

| Topic                                                      | Spec                                                               |
| ---------------------------------------------------------- | ------------------------------------------------------------------ |
| Pipeline                                                   | `.kiro/specs/attention-pipeline`                                   |
| Send gates                                                 | `.kiro/specs/safety-send-gating`                                   |
| Evaluation                                                 | `.kiro/specs/eval-harness`                                         |
| Injection tripwire                                         | `.kiro/specs/injection-detection`                                  |
| Sensitive topics, word matching                            | `.kiro/specs/sensitive-topics`                                     |
| Libraries instead of hand-written code                     | `.kiro/specs/build-vs-buy`                                         |
| Focus set, digest                                          | `.kiro/specs/focus-and-triage`                                     |
| Learnings and the learning loop                            | `.kiro/specs/learnings-files`, `.kiro/specs/learning-loop-metrics` |
| Knowledge base (a separate extension; tasks on both sides) | `.kiro/specs/knowledge-base/tasks.md`, `HANDOFF.md`                |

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

**Full set again, 2026-11-27, default `qwen2.5:3b-instruct`** (40 fixtures — two were
added since the first run, and the classify prompt is now version 4): surface recall
52.6%, precision 100%, false-absorb 32.1%, 0 gate violations. The built-in default is
smaller than the 4B above and scores worse on the same cases; it is a fallback for a
machine with no model pulled, not a recommended choice.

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

An audit of every unchecked spec task against the code on 2026-11-25 found claims in the policy
steering that the code did not meet. All are fixed, each with tests:

- Host and Origin checks, no CORS (`server-api` task 3).
- Sends claimed and recorded before the provider call, with an idempotency key, and recovered after a
  crash (`safety-send-gating` task 4).
- `MIND_TEST_TOKEN` honored only under test (`server-api` task 4).
- Pre-migration backup and refusal of a newer schema (`operations` task 4).
- Approve-after-edit requires a fresh approval (`safety-send-gating` task 9), including from the phone.
- Gate results in audit rows (`safety-send-gating` task 8).
- Every gate re-read at send time, with tests that flip one while the draft is written (`safety-send-gating` task 3).
- An adapter contract suite, per-adapter `/health` state and last success, and backoff with one log line per
  window (`adapters-onboarding` tasks 3, 4, 6).
- Refusal to start with a secret file others can read (`operations` task 3).
- `mind export`, `mind purge`, and a shutdown that checkpoints the WAL (`operations` tasks 6 and 8), which
  `privacy-data.md` and `performance.md` already described.
