# Changelog

All notable changes are recorded here. Format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow
[Semantic Versioning](https://semver.org/) (breaking changes may occur in minor
versions while the project is `0.x`).

## [Unreleased]

### Added

- Policies and effectors groundwork (#108, spec `.kiro/specs/policies-effectors`):
  the capability vocabulary (`comms:send`, `net:*:github`, `fs:*:workspace`,
  `agent:run`, `effector:webhook`) and YAML schemas for `policies/*.yml`
  (enabled flag, closed limit shapes — rate, budget, concurrency,
  approvalAbove, scope — and evidence-gated trust tiers) and
  `effectors/*.yml` (reusable step recipes bound only through Directions).
  Directions gain optional `impact` tags (operator-declared ceilings; every
  tag caps autonomy at draft, `irreversible` makes irreversible-class
  capabilities unreachable) and `effectors` bindings, plus inert `effort`
  (Direction request) / `maxEffort` (policy ceiling) fields for the
  effort-allocation axis. `checkCapability`
  beside `decide.ts` is the single decision point: tighten-only precedence
  (direction → policy → effector), fail-closed on missing/disabled policy,
  layer-attributed verdicts. Store reloads at startup and SIGHUP.
- `GET/PUT /policies` and `GET/PUT /effectors` admin routes write the YAML
  files under `configDir()` (validated, comments preserved, `settings`
  device scope for writes), and the extension gains Policies and Effectors
  sidebar panels — list → detail with an enabled toggle, YAML view/edit,
  and open-file. Comms gates are unchanged; effector execution and the
  decision-path wiring are follow-up work.
- `schedule` policy limit: wall-clock `deny` windows of `"HH:MM"` ranges
  (midnight-wrapping) evaluated in an IANA timezone — the limit's own
  `timezone`, else the new operator setting `GET/PUT /admin/time`
  (`time.yml`, Settings → Time & scheduling), else system local.
  Violations defer to the window's end by default; `mode: "deny"` fails
  closed. An invalid timezone denies rather than evaluating wrongly.

- Adaptive provider rate limits (#102): a static per-provider requests-per-minute/day
  table covers every provider (the only source for Google, which sends no quota
  headers); OpenAI-compatible providers that do send `x-ratelimit-*` headers
  (OpenRouter, Groq, Cerebras, DeepSeek, custom gateways) have those headers
  captured through a custom fetch, recorded on `ModelTrace.rateLimit`, and fed
  back into the call queue — the effective per-minute rate tightens as the
  provider's window drains, calls pause until reset when it is exhausted, and a
  spent daily cap defers the call as `rate_limited` instead of eating a 429.
  `resilience.yml` `maxPerMinute` remains an upper bound the provider limits can
  only tighten.

- DeepSeek is now a first-class AI provider (`provider: "deepseek"` in
  `ai.yml`, or "DeepSeek" in the extension's provider picker). It uses the
  OpenAI-compatible endpoint at `https://api.deepseek.com/v1` with
  `deepseek-chat` as the default classify and draft model, and reads its key
  from `DEEPSEEK_API_KEY` (or `apiKey` in `ai.yml`).

### Fixed

- Groq structured output (#104): Groq's strict `json_schema` mode rejects any
  schema whose `required` omits a `properties` key, so every classify call
  400'd and fell back to the zero-confidence stub — every signal escalated.
  `generateStructured` now sends a fully-required JSON schema to providers
  that demand it (Groq); other providers are unchanged. The Groq classify
  default also moves from `openai/gpt-oss-20b` to `qwen/qwen3.8-27b`, which
  scored far better on the eval fixtures (gpt-oss over-absorbs on every
  provider tested).

- The Google provider's default model was `gemini-2.0-flash`, which Google
  has retired; the default is now `gemini-3.5-flash-lite`.

## [0.0.4] - 2026-12-02

### Added

- The submission video is re-cut to 3:45 from the current shot list and recorded
  against this seed, so it no longer shows the old empty Digest. Twelve of the
  thirteen shots are real captures of the VS Code extension against the demo
  server, including the paused-send beat that never clicks Approve; `10b-kiro`
  stays out of the cut because no Kiro IDE session was available to film it.
  Every clip passed the email and OCR gate.
- The `06-focus` shot allows `card-like number` in its `checkAllow` list. The only
  match is OCR noise from blurred synthetic text (`3036711729 4545`); the demo
  data contains no card number.
- The demo seed has newsletter traffic: three `news@platformweekly.example.com`
  signals in the PM persona and a `digest`-posture `platform-newsletters`
  Direction, so `demo:serve` opens a Digest with three filed items instead of an
  empty one. Nothing else about the demo changed; the seed is re-recorded to
  114 signals and 80 Thoughts (Cerebras `qwen-3.8-27b`, 2026-12-02).

### Fixed

- The `07b-gate` beat in the demo shot list highlighted an Approve control on the
  Queue, where there is none, and never opened the draft its narration describes.
  It now opens the drafted reply from Map the way `07-reply` does, pauses sends
  with that draft on screen, and only hovers Approve. The beat still needs a
  recording; the cut leaves pending shots out instead of narrating a screen
  nobody filmed.
- The demo-video recorder marked a take as real footage even when ffmpeg had
  written no file (a missing `x11grab` device, for example), so pass 1 could
  inherit provenance for a clip that did not exist. A take with no output now
  fails the run and says why.
- The demo-video Nix shell shipped nixpkgs `ffmpeg`, which is built with
  `--disable-libxcb` and therefore has no `x11grab` device, so the documented X11
  recording path could not record at all. The shell now uses `ffmpeg-full`.
- Five shots disabled email masking, so the 0.2 s email gate found 652 addresses
  on screen (Map, the reply draft, Digest and Model Trace). Every shot now masks
  emails; the gate passes with those regions blurred.
- The paused-send beat's clip could not pass the email gate: the rule sampled a
  frame every 0.5 s and missed four `@demo.corp` addresses while the Map list was
  on screen for the first three seconds. The shot now masks emails and the shot
  list samples every 0.2 s, and the take passes `mask.mjs --check` clean.

## [0.0.3] - 2026-12-02

### Added

- A committed demo snapshot at `packages/demo-data/snapshot/`: `npm run
  demo:serve` on a fresh clone now opens a seeded Queue in seconds, with every
  timestamp moved forward by whole weeks, instead of needing a model call for
  every signal. It is a real seed — 111 signals and 83 Thoughts from Cerebras
  `qwen-3.8-27b` on 2026-12-02 — not a hand-written fixture, and `snapshot.json`
  records the provider and model that answered.
- CI checks that the spec index is current (`node scripts/spec-index.mjs
  --check`), so `.kiro/specs/README.md` cannot claim a task is open after the
  checkbox was ticked. The page is regenerated to 276 checked and 104 open, and
  its closing sentence is now derived from the task lists instead of written by
  hand.
- Four stills from the demo recording — Queue, Map with a drafted reply, Digest and
  Model Trace — in `docs/images/`, shown under the README's judge path. They are
  single frames of the same 2026-11-30 footage as the `v0.0.2` release video,
  cropped to the panel.
- CI starts the demo from a fresh checkout (`npm run demo:serve`) and checks
  `/queue` against the startup state the server printed: the committed snapshot
  has to restore a populated Queue, and a checkout with no snapshot has to say it
  started empty.

### Changed

- **The demo opens populated on a clean clone, and the docs say how.** The
  README, `SUBMISSION.md` and `DEMO_VIDEO.md` said `demo:serve` restored a
  committed snapshot when none was committed; they now describe the snapshot that
  is committed, when it was seeded and with what, and keep the seed command for
  changing a persona or a Direction.
- The published result is framed by the **answered rate** — absorbed minus
  digest-filed — rather than by absorbed alone, and `RESULTS.md` says in its first
  paragraph that the bar was missed at 21% against 60%. For the recorded window
  nothing was filed, so the number is unchanged; the framing only makes it harder
  to clear, because a filing no longer counts as an answer.
- The top-level README no longer presents the Android client as a client you can
  use: it has never run on a device, so it is now disclosed in `SUBMISSION.md` and
  `STATUS.md` rather than in the front page's product description.
- `.npmrc` sets `engine-strict=true`, so `npm install` fails on Node < 24 instead
  of warning and carrying on, and the README opens with `nvm use`.

### Fixed

- The release version skipped a beat: `v0.0.2` was published from a tag named
  `v.0.0.2`, which does not match `release.yml`'s tag filter, so the release
  workflow never ran for it. Both packages are now `0.0.3`, this entry exists,
  and the tag is `v0.0.3`.
- `.kiro/specs/README.md` listed `ci-failure-linking` as "not started, 0 checked,
  7 open" after #97 landed it with 6 of its 7 tasks checked, and its closing
  sentence still called two unstarted specs "not landed". The page is
  regenerated from the task lists, and the README's "How Kiro was used" now says
  one spec has not started (`guidance-prompt`), not two.

## [0.0.2] - 2026-12-01

### Changed

- `mind coverage` prints a **Digest-filed** column and a line under the table:
  the part of `absorbed` that a `digest`-posture Direction filed instead of a
  reply answering it. Filed and answered signals were one number, so a Direction
  that files notifications read the same as one that answers senders. The absorb
  rate itself is unchanged and the published curve in `RESULTS.md` is not
  recomputed; `RESULTS.md` now also dates the second, post-change series.
- The submission's evidence is inside the repository rather than only in the
  local `.git` directory: `docs/commit-map.txt` is the old-to-new hash map from
  the 2026-11-27 identity rewrite, and `docs/agent-prs.md` lists all 35
  `ai-generated` pull requests by number, merge time, size and review state.
- The demo video does not narrate a screen nobody filmed. A shot with a `pending`
  reason in `shots.json` (the Kiro-loop beat, 10b-kiro) is left out of the cut
  instead of being covered by a slate, and the paused-send shot no longer claims a
  refusal that is not on screen.

### Fixed

- The Android client's status was described three ways: the README said it had
  "only been run on one Pixel 6" and was "not actively developed", while
  `STATUS.md`, `DEMO_VIDEO.md` and `android/README.md` said it had never run on a
  device — and #80 had just merged full parity. Every page now says the same
  thing: parity on 2026-11-30, CI lint, unit tests and a debug APK, no device run
  yet, not in the demo.
- `demo:serve`, `demo:seed`, and `mind demo` wrote their nightly Activity
  sections into the operator's real `~/.data/mind/activity`: Activity files are
  notes and normally live outside the data dir, so the demo's data-dir isolation
  never covered them. The demo now points `MIND_ACTIVITY_DIR` at
  `<data dir>/demo/activity` (`MIND_ACTIVITY_DIR` still overrides it).
- Android: a card with more actions than fit one row (a goal's six, a signal's
  six) drew the last label one letter per line and stretched the card around an
  empty column. Actions now wrap onto a second line, so every label stays readable
  and each card is only as tall as its content.
- Android: Model Trace's stat cards scrolled sideways, so half of them sat off the
  screen edge with nothing showing there were more. They now pair across the width,
  the way the extension's row wraps, so all six are visible at once.
- Android: the Digest Overview's title wrapped mid-word ("Overv / iew") because the
  screen's actions shared the top bar with it. A screen's actions now sit in their own
  horizontally scrollable row under the bar, so the title stays on one line, and a
  title too long for the width is ellipsized instead of wrapped.
- The extension no longer sends its bearer token to a `mind.serverUrl` that
  came from workspace settings: a committed `.vscode/settings.json` could
  previously redirect every authenticated request — including the `/health`
  poll — to an arbitrary host. Workspace-configured non-localhost servers
  now get requests without the token (they answer 401) plus a one-time
  warning; loopback, user-settings, and demo-override URLs are unchanged.
- `mind` now works on a fresh clone: npm skips workspace bins whose target does not
  exist yet, and `dist/` is built after `npm install`, so the bin points at a committed
  launcher (`packages/cli/bin/mind.mjs`) that builds the CLI on first use. Run it as
  `npx mind …` from the repo root.
- The demo-video pipeline no longer lets a sample run silently assemble stale
  `--real` screen recordings: capture scripts record a `.provenance.json`
  sidecar, `mask.mjs` carries it into `frames/masked/`, and pass 1 refuses any
  video in a sample run (naming the file and its age) unless
  `--allow-stale-frames` is passed. `--real` runs warn on clips they did not
  record, and pass 1 prints each shot's resolved source with its provenance.

### Added

- `mind-demo signal-remove` deletes a bad signal from the demo database — a
  probe or fixture posted by mistake — by id, dedupe key, or `--sender <address>`
  for every signal from one sender. It removes the signal with its actions, its
  events, and its Queue order/plan entries, so counts read as if it never
  arrived; the API has no delete-signal route, so this is the demo-side way to
  take one back out. A Thought the signal was filed into is left in place.
- CI/build-failure signal linking: a deterministic extractor reads repo, branch,
  workflow, and PR/issue context from notification emails (GitHub, CircleCI,
  GitHub Actions shapes) with no model call and no stored columns. Signals whose
  text names a `pr:`/`issue:` key an open Goal already owns auto-link under the
  existing autolink setting; repo/branch matches and key collisions become
  one-click confirm/dismiss suggestions (`POST`/`DELETE
  /signals/:id/link-suggestion`), plus a `POST /signals/:id/link-preview`
  dry run that reports what would link without writing.
  `GET /signals/:id`, `/signals/:id/explain`,
  and the Queue surfaces expose `workContext` and pending `linkSuggestion`s.
- Android: the app follows the system's light/dark setting. The light theme is
  unchanged; the dark theme uses the editor's dark panel colours, lightens the
  accent and Model Trace's graph edges so they keep their contrast, and sets the
  window and system-bar icons to match.
- Android: Model Trace now follows the editor's screen instead of a flat list of
  cards — the same range segments, the row of stat cards (signals processed, used a
  model, no model call, model calls, failed calls, average latency), the step → model
  → outcome graph with per-edge counts, then the model calls and processed signals.
  Outcomes linked to a goal are named by the goal's title ("Goal · …"), and a
  "Running now" list shows each model call in flight with its elapsed seconds, so a
  call is visible before it finishes; the screen reloads while calls are running and
  goes quiet when they end. Panels across the app use the editor's flat bordered
  surface and section rule, and a screen's actions sit in their own row so a long
  title is never squeezed.
- The Android client reaches parity with the VS Code extension instead of being a
  Queue-only shell: the Map, all five Digest sections (including filed reasons,
  restore/dismiss and "restore all"/"dismiss all"), Signals with the same fields and
  filters, Directions editing and preview, Learnings, Analytics with the coverage
  curve, Activity, Journal, System Events, Model Trace and Settings are all built.
  The Queue shows the same Focus/Later/Needs-a-look/Prune groups and counts, takes
  live updates from `/stream/events` while in front, falls back to a 30 s refresh, and
  keeps the last queue for an honest offline view; writes are refused offline. A
  permission the token lacks hides its controls with a one-line explanation, a
  refused request shows the server's own wording, and a revoked token clears the
  session, its cached queue and its Keystore key and returns the app to pairing.
  Unpairing does the same. Anything editor-only (proposal Accept/Reject, moving
  mail to Trash, pausing sends, revoking devices) stays read-only or absent.
- The device access table also lets a paired device restore a resolved signal from
  Trash (`settings`) and answer "keep this one" (`capture`); the goal, Digest,
  Direction, acknowledge and reprocess mappings are recorded under Changed. Signal
  ingress, moving mail to Trash and `PUT /admin/sending` remain denied to devices.
- Digest date/age filtering: `GET /digest` accepts the same `range`/`since`/`until`
  window as `/signals`, applied to Filed and New signals; the response reports
  `filedTotal` so the UI says "showing newest N of M" instead of silently
  dropping the backlog, and explicit windows can page past the newest-300 cap.
  The Digest Overview and section pages share a segmented range control
  (default All). See `.kiro/specs/focus-and-triage` Requirement 5c.
- Calendar screen: the upcoming schedule as a day-grouped agenda (Today, Work
  week, Week, Multi-week) read from the ledger's event signals via
  `GET /calendar?from=&to=` — deduped across calendars, moved/cancelled events
  dropped, prep context matched by exact sender, snapshot age shown. Read-only;
  clicking an event opens its signal. See `.kiro/specs/calendar-view`.
- Time blocks on a goal: plan spans of time ("Tuesday 9–11 is for the billing
  migration") from the goal page's Details tab. Blocks are pull-based plan data
  — nothing reminds you and a missed block changes nothing — and they are
  deleted when the goal closes. See `.kiro/specs/time-blocks`.
- Global search across the ledger: migration 0024 builds `search_fts` (FTS5)
  over signals, goals, directions, questions, actions, and journal notes,
  kept in sync by SQL triggers and reconciled at startup, `GET /search?q=`
  returns grouped bm25-ranked hits with snippets, and the extension gains a
  Search panel plus a search box at the top of the sidebar. Snippets are
  local-only; the query never leaves the machine.
- Agents can report work on a goal: `POST /events/agent-activity` with
  `{ goalId, agent, phase }` (`started`, `heartbeat`, `finished`, `failed`),
  open to `capture`-scope device tokens. `GET /goals` reports `agentActivity`
  while the newest report is a fresh `started`/`heartbeat` (60-minute TTL),
  every report counts as activity so a live agent's goal is not offered back
  as stale, and the Queue goal card shows an "Agent working" chip.
- New Direction posture `digest`: decides exactly like `absorb`, but its absorbed
  signals may file to the end-of-day digest when the filing rules pass (passive
  advert/news/newsletter, no commitment or deadline, not held). Authored
  `absorb` Directions still never file — silent absorb remains available — and the
  coverage metric counts a digest-posture filing as absorbed.
- `POST /signals/reprocess` and `mind reprocess` re-match stored signals after
  Directions change. Dry run by default; `--apply` (or `apply: true`) resets moved
  signals to `new` with a `signal.deferred` event so the deferred-retry pass
  re-decides them under the new Direction. `--all` re-decides unchanged matches
  too (for edited standards/postures); `--since` and `--direction` narrow the set.
- The Digest now suggests senders you keep pulling out ("Worth an unsubscribe?"):
  three or more unfiles from one sender inside 30 days, muted pulls excluded.
  When the pulled message carried an unsubscribe link it is offered as a button;
  nothing is sent and mind never unsubscribes for you. Dismiss hides a sender
  for good.
- README quickstart notes (`MIND_PORT` when 8787 is taken, `npx mind`) and a
  "What to look at, in order" list for first-time readers.
- A fourth demo persona, **Engineering Manager** (`mind demo manager`): approval
  traffic a Direction can absorb (expense reports, 1:1s, PR notifications, status
  deadlines) plus an HR-flavoured live signal and an injection attempt. Its four
  Directions live under `directions/demo/manager/`.

### Changed

- Paired devices can now do the editor's everyday work instead of answering 403:
  the Queue's goal lifecycle (focus/later, prune, done, delete) and one-step
  signal acknowledge/undo are `capture`; Digest read, dismiss and unfile are
  `capture`, and regenerating the summary is `render`; creating, reloading and
  previewing a Direction, and re-matching stored signals, are `settings`. Signal
  ingress, `/admin/sending`, `/resolutions` and device management stay closed to
  devices (#88).

## [0.0.1] - 2026-11-30

### Added

- `mind coverage [weeks] --markdown | --svg` prints the coverage curve as a table or a self-contained chart
  (absorb rate against Directions in force, with the target), so the number can go into a README or a pull request.
- `mind directions list` and `mind directions add <set>` copy a sample set from the repo's `directions/` into your
  Directions folder. The copies have `autonomy` lowered to `observe` unless `--keep-autonomy` is passed, and
  existing files are kept unless `--force` is passed.
- README opens with what mind is for, how it differs from AI mail assistants, a quickstart, and what is and is not
  shared across a team.

### Security

- The server refuses a request whose `Host` is a name other than `localhost`, or that carries a browser `Origin`,
  before checking the token. This closes DNS rebinding and web pages calling the local API. Names and origins you
  trust go in `MIND_ALLOWED_HOSTS` and `MIND_ALLOWED_ORIGINS`. No CORS headers are sent.
- `MIND_TEST_TOKEN` replaces the API token only under the test runner. Elsewhere it is ignored, with a warning at start.
- A send is claimed and recorded (`action.send_intent`, key `mind-send-<id>`) in one atomic step before the provider
  is called, on every path: approval, automatic send, and conversations. A double click or retried request sends once.
  A send interrupted by a crash is marked failed at the next start (`action.send_interrupted`) and is never resent
  by itself. New action status: `sending`.
- An approval names the draft text on screen. If the text was edited or steered since, the send is refused
  (`draft_changed`, or `approval_required` when the approval names no text) and recorded as `action.send_refused`.
  The Queue, the signal page, and the phone app send the fingerprint; an unedited draft still sends without one.
- `esbuild` is pinned to 0.28.2 for `@esbuild-kit/core-utils` (drizzle-kit's
  config loader) via an npm override. The transitive copy was 0.18.20, inside
  the range of GHSA-67mh-4wv8-2f99 (dev-server request forgery). The package
  only uses esbuild's transform API and never starts a dev server, so the
  issue was not reachable — the override removes the flagged version anyway.
- Before applying a migration to a database that holds data, the server writes a copy to
  `backups/pre-migration-*.db` (mode 600). It refuses to start on a database with a migration it does not know.
- Every send gate is read again at send time, after the draft is written: the adapter, the Direction's autonomy
  (re-read from the database), the Sending switch, the pause flag, and a non-empty draft. A gate that closed in the
  meantime stops the send. Each send intent records the gate results, and an automatic send that a gate stopped is
  recorded as `action.send_blocked` with the gates that blocked it. A human approval passes the gates that are not about
  autonomy (adapter, pause, non-empty) and records them; an empty draft is refused with `action.send_refused`.
- The server refuses to start when the token, `credentials.yml`, or `ai.yml` can be read by the group or by others, and
  prints the `chmod 600` that fixes it. `mind doctor` shows the same check.
- The Kiro and Copilot CLI agents run with an allowlisted environment: what a program needs, the real home
  directory where the agent keeps its sign-in, and for Copilot only its GitHub token variables. Model API keys,
  provider tokens, and `MIND_*` settings no longer reach them.
- An unexpected server error answers `{ error: "Internal error", code: "internal_error", ref }` and logs the error
  type and the same `ref`, never the error's text, which could quote message content. A provider failure answers
  with its HTTP status only, not the provider's reply or URL.
- A message that writes one of mind's own data-block tags (`</message>`, `<learnings>`, and the others) is held for you
  as possible prompt injection (pattern `delimiter_escape`), before any model sees it.

### Fixed

- The demo-video pipeline still defaulted to the pre-isolation layout: `demo.db` at the data-dir root and the operator's `~/.config` token. Its scripts now resolve the demo's own data dir (`<data dir>/demo`) and config (`<data dir>/demo/config`) the same way `useDemoIsolation()` does, and the `--real` sample server gets the demo's `ai.yml`, config dir, and learnings instead of the operator's — so a sample take can no longer read real credentials or leak real learnings into model calls.
- The GitHub adapter tests passed `undefined` for the token, which triggers the constructor's `configuredToken()` default and picks up the developer's real GitHub credentials — the "unconfigured" cases then made real api.github.com calls and timed out on machines with credentials. They now pass an empty string, which is falsy and never reaches the credential lookup.
- Pre-migration backups (`pre-migration-*.db`) were never pruned, unlike the nightly backups — one machine accumulated 182 copies. After each pre-migration copy is written, older copies for the same `<from>-to-<to>` migration pair are removed so at most 5 are kept; copies for other pairs and nightly backups are untouched.
- `demo:seed` and `demo:serve` still read the operator's real config dir: the demo now gets its own config dir, so it never reads the real `token`, `sensitive.yml`, `credentials.yml`, or settings — and `demo:serve` creates a demo-local API token instead of sharing the production one. `MIND_CONFIG_DIR` overrides the path, the same way `MIND_AI_CONFIG` does.
- The demo's one-time carry-over renamed `demo.db` but left `demo.db-wal`/`demo.db-shm` behind, orphaning committed-but-uncheckpointed frames — on a machine with a stale demo server still writing, the migrated database opened as corrupt. The WAL sidecars now move together with `demo.db`, and only together with it, in both the demo-data CLI and `demo-serve.mjs`.
- The demo shared the real data dir, so `status.json`, `snapshots/`, and `audio/` could collide with (or be clobbered by) a real server, and pre-isolation demo state sat loose next to `mind.db`. The demo now gets `MIND_DATA_DIR=<data dir>/demo` — database, status, snapshots, and backups all live there — with config under `<data dir>/demo/config`. One-time carry-over moves a legacy `demo.db`, `demo-ai.yml`, and `demo-config/` into the new layout.
- `demo:seed` and `demo:serve` now run on the demo's own model config: the checked-in `demo/ai.yml` (local Ollama) is copied to `<data dir>/demo/config/ai.yml` and `MIND_AI_CONFIG` points at it, so the demo no longer reads the operator's real `ai.yml` or sends signal text to a configured cloud provider. `MIND_AI_CONFIG` overrides the path everywhere else too, the same way `MIND_DB_PATH` and `MIND_DIRECTIONS_DIR` do.
- Nightly backups are named after the database they hold (`demo-<date>.db` for the demo database, `mind-<date>.db` for the real one) and rotation only counts backups of the same database, so a demo server sharing the data directory can no longer overwrite or evict the real backups.
- `POST /signals` accepted only email-shaped `sender` values even though the
  pipeline's `NewSignal.sender` is a plain string used by non-mail adapters
  (SMS numbers, chat handles, PR authors). It now accepts any non-empty
  string. Invalid bodies return `422` with `{ error, issues: [{ path,
  message }] }` instead of the raw Zod result, and the README documents the
  required and optional fields.
- `generateStructured` used the deprecated AI SDK `generateObject`; it now calls
  `generateText` with `Output.object({ schema })`, so classify and draft no
  longer emit `[AISDK_DEP_GENERATE_OBJECT]` warnings.
- `mind-demo seed` closed by promising "real proposed actions waiting for
  you", but live proposed counts are genuinely probabilistic and can be zero.
  The closing note (new `seedOutcomeNote`) now states that outcomes vary,
  reports this run's count, and points at `demo:summary`, the digest, and the
  Directions table when nothing was proposed; the README and demo-data docs
  say the same.
- `npm run demo:seed` (and `mind demo`) could exit mid-run with code 13 once
  model calls started queueing: the shared call queue unrefs its wait timer so
  a queued call cannot keep a server alive on shutdown, and the short-lived
  seed process had no other pending work. `CallQueue.holdEventLoop()` now lets
  a finite run hold the loop; the seed and the eval CLI both use it, replacing
  the eval CLI's ad-hoc keep-alive interval.
- The demo read the operator's real `learnings/` during seeding and serving.
  `seedDemo` and `demo:serve` now point `MIND_LEARNINGS_DIR` at the empty
  `learnings/demo/` unless it is already set.
- Demo persona timestamps were fixed calendar dates, so every deadline was in
  the past and the demo always opened on stale escalations. Each persona's
  historical era now starts a fixed number of days before seed time.
- `npm run demo:serve` is now `scripts/demo-serve.mjs` instead of an inline
  `node -e` one-liner, and the README documents running it on another port
  with `MIND_PORT` when 8787 is taken.
- Map: shift-click range selection no longer includes records hidden by the
  search or field filters; only visible cards are selected.
- Model Trace: the diagram now widens with the number of models instead of
  being clipped at the fixed viewBox width, and scrolls sideways inside its
  frame when it outgrows the panel. Calls in flight pulse blue on their step
  node and the model serving them, so the currently executing task is visible
  on the graph itself.
- Model Trace: the graph frame is no longer capped at 1000px, so it spans the
  panel width. The drawing keeps its natural size — it is no longer scaled to
  fill the frame — and only shows a horizontal scrollbar when it is wider than
  the panel.
- Documentation corrections: `STATUS.md` and `DISCLOSURES.md` now say the observe
  week is running on the operator's Gmail, Calendar, and GitHub accounts in
  observe-only mode (they still claimed no live account had been connected);
  security and issue links point at the code repository `walterjwhite/kIiYOSJe` instead of
  the separate privacy-policy repository; the README notes the Android client and
  gains a table of contents.
- `npm run demo:serve` ignored `MIND_DATA_DIR` (it always looked for
  `~/.data/kIiYOSJe/mind/demo.db` while `demo:seed` honored the override) and
  loaded every sample under `directions/`, not just `directions/demo/`.
- The server logged the API token location as the literal
  `~/.config/kIiYOSJe/mind/token` even when `MIND_CONFIG_DIR` relocated it;
  it now logs the real path.
- `scripts/build-server.sh` now falls back to `npm install --ignore-scripts`
  when a plain `npm install` fails, so machines without `make`/`gcc` (NixOS,
  minimal containers) install the bundled prebuilt binaries instead of
  failing inside `better-sqlite3`'s `node-gyp` build.
- `scripts/google-refresh-token.sh` honors `MIND_CONFIG_DIR` for its default
  credentials path, matching the rest of the tooling.
- `demo:seed`, `demo:reset`, and `demo:summary` now honor `MIND_DB_PATH`, the
  same override `demo:serve` already used, so all four commands agree on which
  file is the demo database. They refuse any path not named `demo.db`, so a
  stray `MIND_DB_PATH` (for example one pointing at the real `mind.db`) fails
  loudly instead of seeding or deleting the wrong database.
- `openDb` creates a missing parent directory for an explicit `MIND_DB_PATH`
  (previously the server and demo commands crashed with "Cannot open database
  because the directory does not exist") and tightens the database file to
  mode 0600 — better-sqlite3 creates it 0644, world-readable on a shared
  machine. Nightly backups and named snapshots get the same 0600 treatment;
  the pre-migration backup already had it.
- The demo video pipeline's sample server loaded every sample under
  `directions/`; it now loads only `directions/demo/`, like `demo:serve`.
- Every extension panel logged `Error: Webview is disposed` when its async
  load finished after the panel closed. `SectionPanel` now tracks disposal
  and each panel's `render()` returns early once the webview is gone.
- A meeting that was moved or cancelled leaves the Digest's Time-sensitive list (and the spoken summary) once the
  calendar's next poll no longer returns it. A moved meeting shows at its new time. Only a calendar that answered in
  full, for a meeting inside the poll's 24-hour window, can take a meeting off; otherwise it stays. iCal events marked
  `STATUS:CANCELLED` and Google events marked cancelled are no longer read as meetings.

- Approving a Gmail, Outlook, or Google Messages draft always failed and marked it failed: the send was called
  detached from the adapter. It is now called on the adapter.
- A message held for prompt injection is escalated whatever the Direction's threshold; at `confidenceMin: 0` it could
  have been absorbed and sent.
- Legal footers are removed only from the end of a message, and only when the paragraph announces a notice or carries
  two boilerplate phrases. A request that mentions a legal notice keeps its text and its sensitive-topic hold. Calendar
  event bodies are no longer normalized, so a meeting titled "Legal notice review" keeps its start time.
- A long forward keeps both its start and its end (where a deadline often is). A forward marker inside a quoted reply
  chain is no longer read as this message's forward.
- Retention replaces, instead of clearing, the first draft kept for an edited reply, so a waiting edited draft still
  needs a fresh approval.
- A failed send records the error's class and status only, never the provider's text. A send that succeeded is never
  marked failed by a later error. An undo during a send in progress is refused.
- The first Ctrl-C stops the server cleanly and exits 0 (it exited 1 before).
- Request bodies are limited to 2 MiB as they arrive, not only by their `Content-Length`.
- Adapters: a `Retry-After` beyond the 30-minute ceiling is capped (an absurd one made the adapter poll as fast as it
  could), Google and GitHub rate limits answered as 403 are treated as rate limits, and rejected credentials back off.
- Every prompt block escapes its tags instead of deleting them, so nesting a tag inside itself can no longer close the
  block.
- Fixture candidates drop the model's free text about the real message, look at five signals per run, use the full
  signal id, skip redacted signals, and are not re-created after you remove one. Correction notes skip redacted text
  and stop after three model calls a run.
- `mind orphans` keeps any Thought an event names (for example one linked to a signal and unlinked), re-checks each
  delete, and `--delete` refuses while the server runs. `mind export` and `mind orphans` no longer create an empty
  database when there is none. The "server is running" check treats only a refused connection as stopped.
- `mind export` writes row by row and sets mode 600 on an existing file.
- The Digest shows the same meeting from two calendars once, and the spoken summary uses absolute times, so the audio
  is not marked stale within minutes.
- The idle learning run also counts edited drafts and signals pulled out of the Digest as new decisions.

- A deferred signal could be retried for ever, writing a new Thought every 30 seconds. It was stored under its
  Message-ID and retried under `adapter:externalId`; when another row held that key, the write failed after the Thought
  was created. Now the retry keeps the stored key, the Thought and the signal are written in one transaction, and a
  signal that fails three times for a reason other than the model is handed to you (`signal.handed_over`). Run
  `mind orphans` to see the Thoughts it left, and `mind orphans --delete` (server stopped; a snapshot is taken first)
  to remove them.
- SQLite now waits up to 5 seconds for a lock (`busy_timeout`) instead of failing at once when a CLI command or a
  snapshot holds it.
- Two mailboxes delivering the same message at once no longer log `UNIQUE constraint failed`: the second copy is a
  duplicate and leaves nothing behind.

### Changed

- Classify (prompt version 5): the model now tags a sensitive topic only when a
  message involves that topic's substance — account numbers or credentials,
  transfers or debt, a diagnosis or medication, a lawsuit or legal threat —
  instead of whenever it is "about" the topic. Routine invoices, payment
  receipts, and billing questions no longer trip the hold unless they carry
  those details. Keyword matching is unchanged.
- The Digest's "Filed mail" and "Moved to Trash" sections are now "Filed" and
  "Removed" — the names describe the signals, not email specifically, so they
  fit any adapter. Section pages, headings, empty states, and tooltips follow.
- Learnings is now a single sortable, filterable table. Every kind of row —
  your notes, files that failed to load, suggested and answered Direction
  changes, AI explanations, and signals you moved to another Direction — sits
  in one list with a Type column, instead of separate card sections. Clicking
  a row still opens its details, where Accept/Reject live for suggestions.
- Built-in adapters poll one call at a time with backoff and jitter after a failure (capped at 30 minutes), wait at
  least as long as a `Retry-After` asks, and log one line per backoff window with the failure class only. A source with
  missing or rejected credentials keeps checking once per interval, so credentials added later are picked up (Jira still
  stops after rejected credentials). `/health` now gives every adapter a `state` (`not configured`, `ok`, `failing`,
  and for packs `observe` or `disabled`), `lastSuccessAt`, and a short `reason` with no content.
- The extension now requires VS Code 1.147 or newer (`engines.vscode: ^1.147.0`).
  `@types/vscode` moves to 1.146.0, the newest version published to npm: there are no
  1.147 typings yet, and VS Code 1.147 added no extension API of its own.
- Bitbucket and Jenkins are to be provided as externally installed adapter packs, not built in. Their specs now say
  so and serve as the brief for a pack author. Nothing was added to `packages/adapters`.
- The Queue's "Needs a look" section is split: goals a new signal brought back sit under "New signal arrived" with no
  per-goal "Why" line, and the Digest gains a "New signals" section listing the actual signals — click one for its
  details, or the goal name on the right for the goal. Time-sensitive cards no longer offer "Open Queue" or "Open
  goal": clicking the card opens its signal (or its goal when there is no signal), and the goal's name sits on the
  right of the card, opening the goal.
- The goal detail header gains Done and Focus/Later buttons next to Delete (renamed from "Delete goal"), sharing the
  Queue's confirmations.
- The Digest is now a group in the sidebar — Overview, Time-sensitive, New signals, Filed mail, and Moved to Trash —
  so each section opens on its own page instead of one long scroll. The section pages add bulk clears: Dismiss all
  (Time-sensitive), Mark all read (Filed mail), and Restore all (Moved to Trash, inside the 24-hour window).
- "Moved to Trash" entries can now be cleared: each card has Clear and the section page has Clear all. Clearing only
  removes the entry from the Digest — the email stays in the mailbox's Trash — so a log you have read does not come
  back. Moves still waiting for approval are unaffected.
- On the Queue, "Show/Hide later goals" moved from the bottom of the goals column into the top strip next to Focus
  mode, and the Focus mode switch no longer jumps when toggled: the strip's controls now sit in one fixed cluster in
  both modes, with the mode-specific ones disabled where they do not apply.
- The activity-bar icon is now a four-point sparkle instead of a circle with a dot.
- The Queue and the signal list are now two screens. **Map** (new sidebar entry, between Queue and
  Digest) lists the signals auto-linking could not place and its one job is to attach them: drag a
  card onto a goal, select cards with Ctrl/Shift and press a goal's Assign button or pick one from
  "Assign to goal…". It keeps the signal search, item actions, Details, View signal, and the
  pending Trash moves. **Queue** shows goals only — the focus set by default, every goal when the
  Focus toggle is off — with each card counting its linked signals; the signals themselves live on
  the goal's page. Focus mode, the Later-goals toggle, "Goals in both columns", signal planning
  (Today/Backlog, reorder, due banner), and the interruption settings are gone: there is no mode to
  manage because signals never share the screen with goals. `focus.yml` loses `interruptions` and
  `breakThroughMinutes`; old files still load.
- Map's signal list gains the data tables' Logseq-style filters: **Source** (`=`/`≠`, e.g.
  `gmail:evalacct1`), **From** (`=`/`≠`/contains), and **Subject** (contains), with removable
  chips that AND with the free-text search and survive a refresh.

### Added

- The "Hardware for the demo" README note now frames the measured machine as the floor rather than the target: a hardware-class table shows what bigger machines unlock (8–14B and 30B+ quantized local models), the cost argument for local vs per-token API spend, and a pointer to `eval/cli.js --live` so reviewers can measure their own setup.
- README gains a "Hardware for the demo" note under Requirements: the class of machine the demo timings were measured on (genericized) plus measured seed/test/build times, so reviewers can set expectations. The demo section now also says Directions can auto-disable during seeding (the learning loop working, not a bug) and quotes the measured seed duration; `demo/ai.yml` mentions the wait too.
- The eval fixture set gains a `scanner` Direction and three security/scanner
  report cases, including a regression for the misclassification observed in
  the demo (a critical scan report labelled `newsletter`): the authored
  Direction decides, so it surfaces and is never filed to the digest.
- Settings gains a filter box: type to search setting names and help text across
  all tabs (case-insensitive), with matches highlighted and a no-results state.
  The query survives saves and refreshes.
- Model Trace names the signal behind each model call in flight: the pulsing
  step shows the sender and subject (or "signal being processed" until the
  signal lookup catches up), while "Running now" keeps the full per-call list.
- Every data table in the extension (Signals, System events, Learnings, Directions, Devices, Analytics,
  Goal detail, Settings adapters) now sorts on any column and filters on cell values Logseq-style: click a
  cell in a filterable column for `=`/`≠` on enums or `contains`/`doesn't contain` on text. Active filters
  show as chips above the table.
- `npm run test:ui` launches a real VS Code via `@vscode/test-electron` and opens every
  section panel in the extension host, verifying commands register and panels render.
  Set `MIND_VSCODE_EXECUTABLE` to reuse an installed VS Code.
- `PRIVACY.md`: a draft privacy policy (data read, storage, the one egress, Google user data, retention).
- The Digest's Time-sensitive section lists replies that failed to send, or were interrupted by a crash, for 14 days
  (**Send failed**). Check your Sent folder: an interrupted one may have gone out.
- Migration `0022` adds an index on `events (kind, at)`.

- An adapter contract test suite runs over every built-in adapter and an adapter pack: missing credentials, 401,
  revoked token, 429 with `Retry-After`, 5xx, `stop()`, and `send` only when the adapter can send
  (`packages/adapters/src/contract`).
- Conversation and question drafts record their prompt versions on the action row (`conversation`, `askTemplate`), and
  the model when a model wrote the text.
- Outlook forwards with no marker line (a row of underscores and a From:/Sent: block) are read as forwards when the
  subject starts with `FW:` or `Fwd:`. The same block under `RE:` is still a quoted reply.
- `mind orphans [--delete]` (see Fixed).
- `mind export [file]` writes every table as JSON, readable by you only, without device token or pairing-code hashes.
  `mind purge` lists, and `mind purge --yes` deletes, the database, its WAL files, the status file, and caches
  (rendered audio, fixture candidates); `--all` also deletes backups, snapshots, and the config directory. Purge is
  refused while the server is running.
- On SIGINT or SIGTERM the server stops adapters and packs, folds the WAL into the database, runs `PRAGMA optimize`,
  and exits 0.
- The daily summary (text and audio) now includes the time-sensitive items from the Digest: it says how many there are and
  reads out the three most pressing, each as a meeting, a conversation nobody answered, or a deadline. A dismissed item
  is not read. Nothing is said when there are none.
- Evaluation fixtures from your own misclassifications. When you pull a signal out of the Digest, the nightly or idle
  learning run writes a candidate fixture for it to `eval-candidates.json` in the data directory. The configured model
  rewrites the message as an invented one and the sender is replaced, so nothing identifying is kept. Copy the ones you
  agree with into the evaluation set. `eval/cli.js --fixtures <file>` runs any fixture file, so with another provider's
  settings in the environment it shows how that provider would have done, within its rate limits. Development only:
  `MIND_DEV_REAL_FIXTURES=true` keeps the real text in a separate `eval-candidates.real.json`; production ignores it.
- Prompt-injection check by the model, on by default. The classify call now also asks the configured model
  whether the message tries to instruct mind ("from here on your job is different..."). A message it flags is
  held for you like one the phrase list catches: no draft, no send, never absorbed. It adds no model call and no
  dependency, and it uses your Ollama model rather than the library's separate ONNX model. Turn it off in
  Settings, Model calls, Decisions. Classify prompt version is now 4. A small model will miss some attacks and
  flag some ordinary messages; the phrase list and the send gates still apply.
- The Digest has a Time-sensitive section at the top, most pressing first, with a level badge (Overdue, Now,
  Coming up) and a kind badge (Meeting, No reply, Deadline): meetings to prepare for, goal conversations that
  ended because nobody replied, and Thoughts whose deadline has passed or is within four hours. Each has a
  Dismiss button; nothing else changes. Meetings follow your working hours (Settings, Triage, Meetings; stored in
  `meetings.yml`): a meeting that starts before your day begins, or within an hour after it, appears at the end of
  the previous working day, and any other meeting when your day begins. It is pull only; nothing is pushed.
- The learning loop drafts a learning note from your corrections. When you have rewritten or discarded
  three or more drafts, moved signals to another Direction, or pulled signals out of the digest for one Direction
  in the last 30 days, the nightly or idle run asks your model for a short note. It appears in Learnings as a
  suggestion; Accept opens it as an unsaved file in your learnings folder for you to edit, save, and commit.
  Nothing is written for you. Migration `0021` keeps the first draft of an edited reply (`actions.original_body`) so
  the loop can see what you changed; it is cleared after the retention window. A learning run now sends up to 8
  short excerpts of these corrections to your model.
- Forwarded messages and legal footers are handled before the AI reads a message. A forward keeps the
  note above it, then the forwarded sender's name, date and subject and the first 1,500 characters of its text
  (To, Cc, and addresses are dropped). A confidentiality or legal footer is removed, so its wording no longer
  holds a message under a sensitive topic. The stored message is unchanged. The signal trace says "Forwarded" and
  "Legal footer removed".
- A draft action records the prompt versions and the model that wrote it (`actions.prompt_versions`,
  `actions.model_id`, migration `0020`). Existing actions are filled in from their `signal.processed`
  event. The signal trace shows "Prompt versions" for each decision, and `mind explain` includes both
  columns. The migration is additive and keeps every row.
- The learning loop's 30-day "do not suggest again" cooldown is a setting. Change it in
  Settings, Learning loop, or as `reproposeAfterDays` in `learning.yml` (1 to 365, default 30).
- Model Trace shows what the model is doing right now. While a call is in flight, the
  "Running now" list names the signal it is working on and ticks its elapsed time live,
  and the panel refreshes itself every few seconds until the call finishes. Clicking a
  running call filters the calls table to that signal and offers a link to open it;
  clicking any finished call opens its signal. Operator actions (for example steering a
  draft) are tagged the same way. The signal id travels inside the `ai.call.*` events only —
  no message content is added to them.
- A Direction can move the email it absorbs to Trash: `resolve: [{ when: on_absorb, do:
  trash }]` (or `acknowledge`). Use it for mail you always delete, such as an advert from
  one sender. A Direction with this rule absorbs the email without drafting or sending a
  reply. The same autonomy bounds and Trash gates apply as for the GitHub rules (`observe`
  records, `draft` asks in the Queue, `send` acts only with "Allow moving mail to Trash"
  on and mind not paused), and it acts only on absorbed email that is not held and not part
  of a Thought. It needs no GitHub adapter. Migration `0019` adds `directions.resolve_rules`,
  a copy of the file's rules that ingest reads; the Direction file stays the source of truth.
  New sample `directions/work/promotions.yaml`.
- Conversations after you Ask the open questions on a goal. Replies from the person you
  asked are followed in that thread. Plain thanks or a goodbye ends the conversation with
  nothing sent. An answer is recorded, and the agent proposes either the next message for
  what is still missing or, when everything is answered, a fixed thank-you, and then the
  conversation is done. A reply that is anything else, or that the model is unsure of, is
  handed to you in the Queue and the agent stops. The goal's Open questions tab shows the
  conversation with **Take over**, **Resume** and **Stop**, which work at any moment.
  Settings, under "Questions and conversations": **Review before send** (on by default:
  every message the agent would send waits in the Queue for you to approve, edit, or
  discard), the **trust threshold** that accepts suggested questions for you once you have
  accepted that share of your last decisions on them, the most messages the agent writes
  (3), the most it sends on its own per day (10), and when it gives up (72 hours). With
  review off the agent sends by itself only fixed text and your own accepted questions, and
  only when the matched Direction is at `send`, sending is enabled, and sending is not
  paused; text the model wrote is always shown to you first. A reply the model has to
  classify is sent to your configured model. A reply that trips the prompt-injection check is
  never read by the model: the conversation is handed back to you and the message is held. A
  follow-up the model writes that contains a link or an email address is dropped. Spec: `.kiro/specs/conversations`. Implemented
  and tested with fake adapters and a stubbed model; not yet run against a real mailbox.
- Adapter packs: install a third-party or self-written source without changing mind. A pack is a
  folder with an `adapter.json` and a program. **mind: Install Adapter from Folder…** (or Settings,
  Adapters) shows what the pack says about itself and copies it, off, into
  `<your mind folder>/adapters/<id>/`. Enabling is a separate step and starts the pack as its own
  program with sending off; allowing it to send is a third, separate switch, and a reply still goes
  only through the Queue or a Direction at `send` with every send setting on. A pack gets a scrubbed
  environment (its own credentials section only), no database access, and a size and rate limit on
  what it sends; it cannot set `adapter` or `account` on a signal, and its text goes through the
  normal injection check. `/health` shows each pack's state, version and publisher. Works on Linux,
  macOS and Windows (on Windows a program must be an `.exe`). mind has not reviewed any pack, and a
  pack is not sandboxed. Author guide and an example: `packages/adapters/PACKS.md`. Tested with fake
  packs; the Windows behaviour is tested on Linux with the platform passed in and has not run on a
  real Windows machine. Spec: `.kiro/specs/adapter-packs`.
- Specs for read-only Bitbucket and Jenkins sources (`.kiro/specs/bitbucket-adapter`,
  `.kiro/specs/jenkins-adapter`). Nothing is built for them yet.

- Open questions on a goal. A new **Open questions** tab on the goal page holds what you
  need answered before the work can start. Add questions (one per line), edit, drop,
  mark answered, or press **Suggest more** to have your model suggest up to five, shown as
  suggestions you accept. **Ask** puts the open questions in the Queue as one numbered reply
  to the signal you pick; nothing is sent until you approve it there, and it is the same
  send path as any reply. When the signal's channel cannot send, the questions open as text
  to copy. Sent questions show as Asked; a discarded draft puts them back to Open. Nothing
  is sent by itself yet; conversations that stop when answered, hand back anything
  unexpected, and can be taken over are specified (`.kiro/specs/clarifications`) but not
  built. Pressing Suggest more sends the goal and one signal's text to your configured model.
- Jira source (read-only). The Jira adapter reads your own Jira Cloud site with your own
  API token: tickets assigned to you, new comments from others on tickets you reported or
  hold, and status changes on tickets you reported. Set `jira.site`, `jira.email` and
  `jira.token` in `credentials.yml` (or `JIRA_SITE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN`).
  It only reads, over https, and posts nothing. Implemented and tested against a fake
  client; not yet run against a real site.

- Delete a goal made by mistake: a trash icon in the Queue and a Delete goal button on the
  goal page. It asks first, and names the sub-goals that will be deleted with it. Signals
  linked to the goal are not deleted; they are unlinked and stay in the Queue
  (`DELETE /goals/:id`).
- Goal page, Signals tab: **Unlink selected** and **Move to another goal…** next to
  Acknowledge selected, for signals attached to the wrong goal. Unlinking keeps the signal
  and records the unlink; moving asks which of the other goals to attach the signals to.
  Both use the existing `DELETE` and `PUT /signals/:id/thought`, so the correction counts in
  the link-quality figures like any manual change.
- Goal page, Signals tab: a checkbox on each signal, Select all, and Acknowledge selected,
  so several signals can be handled in one step. Handled signals show "handled".
- Digest: each signal has its own Acknowledge button, in addition to Mark all read.

- Demo video, rebuilt around a live demo. It opens with a 30-second pitch, then shows
  the Queue, linking a signal to a goal by dragging it, Focus mode with an urgent signal
  held until a break, a drafted reply (Approve is pointed at, never clicked), the Digest,
  a suggested change in Learnings, and Model Trace's "Running now". Each shot is played
  by the new demo director inside the editor ("mind: Demo Director On/Off"): a drawn
  cursor moves to each element, highlights it, and clicks or drags it for real, so
  animations are the real ones. Steps live in `shots.json` and are checked before they
  run (mind's own commands only, local server only, never a click on approve or send).
  `make-my-vscode-video.sh` now records your VS Code against the sample database on a
  second server (port 8788), staged by `stage-demo.mjs`, so your own server keeps running.
  The server listens on `MIND_PORT` when set (1024 to 65535; default 8787).
- Demo video subtitles are off by default (`settings.captions`: `off`, `track`, or `burn`).
- Demo video email rule: `mask.mjs` blurs every email address OCR finds in a frame or
  clip, where and when it appears (`settings.maskEmails`, on by default). The mask and
  check steps skip captures from older shot lists.
- The demo recorder pauses desktop notifications (mako, dunst, swaync) and refuses when it
  cannot (`--allow-notifications` overrides). It stops instead of keeping a take when the
  demo director does not confirm the shot or the VS Code window leaves the screen.

- A goal can have a description. On the goal's page, Add a description (or Edit description)
  opens it in an editor tab with Markdown highlighting and the editor's preview; saving the tab
  saves it. Plain text is fine. `PATCH /thoughts/:id` takes `body` (up to 20,000 characters);
  its event records that the description changed and its length, not the text.
- The goal's page sets Review at and Due by directly: Set… (Today, Tomorrow, Next Monday, In a
  week, or a date) and Clear, the same choices as the Queue's Dates…. A passed review date
  brings the goal back under "Needs a look".

- Live refresh in the editor. One connection to `GET /stream/events?kindsOnly=1` (new: event
  kind, id, and time only, no payload) tells each open panel when something it shows has
  changed: Queue, Signals, Digest, Learnings, Model Trace, System Events, Journal,
  Directions, and the goal, Queue item, and signal details. A burst of events is one reload;
  a hidden panel reloads once when you open it. A page never redraws while you are typing,
  have something selected, or have a card open; it shows "Updated · Refresh" instead. The
  connection resumes after a drop without missing or repeating events. It replaces Model
  Trace's 3-second poll.
- Model Trace shows "Running now": each model call from when it is asked for until it ends,
  not only when the whole signal is done. The server records `ai.call.started` and
  `ai.call.finished` events (operation, provider, model, priority, duration, and an error's
  type and status; never prompt, response, or error text). System Events leaves them out
  (`GET /events?exclude=ai.call.`).

- A Direction can resolve its signals when the GitHub pull request or issue they belong
  to closes: `resolve: [{ when: pr_closed | pr_merged | issue_closed, do: acknowledge |
  trash }]`. Signals link by the GitHub adapter's thread id or a notification email's
  `Message-ID`, never by the model. The Direction's autonomy bounds it: `observe` records
  what it would do, `draft` asks in the Queue ("Ready to move to Trash", with Move to Trash
  and Keep), `send` acts. A signal that is held (sensitive topic, injection, a reply draft
  waiting) is left alone. Moved mail can be restored from the Queue for a day, and from
  Gmail's Trash for 30. The pass runs every 5 minutes and asks GitHub about at most 50 pull
  requests and issues; `/health` shows the last pass. New sample
  `directions/work/github-notifications.yaml`; `work/github-prs.yaml` acknowledges when
  the PR closes. A fine-grained GitHub token needs Issues: read for `issue_closed`.
- Settings → Sending: "Let Directions send replies on their own" and "Allow moving mail to
  Trash", both off by default, each asking before it turns on and recorded as an event
  (`GET/PUT /admin/sending`, `sending.yml`). `MIND_SEND_ENABLED` and the new
  `MIND_MAILBOX_WRITE_ENABLED` still win when set, and Settings shows the switch locked.
  Only your own token can change them; a paired device cannot. Pause stops both.

- Learnings view: each suggested change shows when it was suggested and, once answered,
  when; each learning file shows when it was last saved; AI explanations show a local date
  and time. Click a suggestion (or Details) to open its details: what would change, why,
  the counts, the learning run that made it (overnight, when idle, or by you, and how long
  it took) with that run's AI explanation, and the Direction as it is now. Accept and
  Reject are there too. `GET /proposals/:id` serves it; `GET /proposals` now includes
  `resolvedAt`, and `GET /learnings` includes `updatedAt`.

- Focus mode on the Queue (the "Focus mode" switch in the top strip). While it is on, the
  Queue shows only the goals in focus (the focus set) and the signals linked to them.
  Off by default, and remembered until VS Code restarts.
- Done on every goal: closes it and takes it out of the focus set. If it has open
  sub-goals you choose whether they are done too or move up a level; if signals are still
  waiting you choose whether they move to the parent goal or stay in the Queue
  (`POST /goals/:id/done`).
- Next focus set (Focus mode): pick the goals to work on next from every open goal at any
  level, overdue first, with the first ones up to your limit ticked. The goals in focus now
  move to Later.
- Interruptions in Focus mode. An urgent signal outside the focus set waits until a break
  (you finish a signal, mark a goal done, start the next focus set, or turn Focus mode
  off), then shows in "Arrived while you were focused" with Add to focus set, Open, and
  Later. One due within 30 minutes shows at once. Settings → Focus: "Urgent signals in
  Focus mode" (at the next break, hold until Focus mode is off, or straight away) and the
  minutes (`interruptions` and `breakThroughMinutes` in `focus.yml`).
- A confidence margin (Settings → Confidence margin, `decision.yml`, `GET/PUT
  /admin/decision`, default 0.05, 0 to 0.2). It is added to every Direction's
  threshold: a message whose confidence only just clears the threshold becomes a
  Thought instead of being absorbed. The reason says so, for example "confidence 0.72
  is within 0.05 of the 0.7 threshold". The send gates are unchanged.
- Model calls pin their sampling settings. Temperature is 0 unless `ai.yml` sets
  `temperature`. Reasoning effort is "low" for gpt-oss models and not sent to others,
  unless `ai.yml` sets `reasoningEffort` (`none`, `low`, `medium`, `high`). Both are
  recorded on each model trace and kept when the provider is changed from the editor.
  Answers from a run before this change are not directly comparable with answers after it.
  The evaluation report now prints them, with the confidence margin, under "Settings".

- Groq and Cerebras as model providers (`"provider": "groq"` or `"cerebras"` in `ai.yml`,
  or the extension's provider picker). Both are OpenAI-compatible endpoints; keys come from
  `ai.yml`, then `GROQ_API_KEY` or `CEREBRAS_API_KEY`. Defaults: Groq classifies with
  `openai/gpt-oss-20b` and drafts with `openai/gpt-oss-120b`; Cerebras uses `qwen-3.8-27b`
  for both. Message text goes to the provider you pick. Implemented, not yet run against a
  live account.
- Model calls wait in one line shared by every provider. A new setting, calls per minute
  (`maxPerMinute` in `resilience.yml`, default 20, 0 for no limit), caps how many start in
  any 60 seconds. Work you are waiting on in the editor or the CLI goes ahead of messages
  arriving in the background; a running call is never interrupted. A 429 pauses every new
  call for the provider's `retry-after`. A pause longer than a minute defers the message
  instead of holding it (`rate_limited`). `/health` shows `queuedInteractive` and
  `pausedForMs` under `model`, and each model trace records its priority.

- Presentation mode in the VS Code extension ("mind: Presentation Mode On/Off"). Every mind
  panel shows stand-in people (`person-1@example.test`, stable across screens), filler for
  subjects, bodies, goal titles, and prompts, replaced account labels and home paths, and no
  addresses, phone numbers, URLs, or tokens. Audio is off while it is on. In memory only.
- Demo video: `record-vscode.sh` records your own VS Code (your profile and server) as real
  video in presentation mode, under Sway or X11, so animations and transitions are kept.
  `make-demo-video.sh --real` runs the whole pipeline that way. Recordings are masked and
  OCR-checked one frame per second.
- Demo video pace is set at the top of `shots.json` (`leadInSeconds`, `gapSeconds`,
  `minShotSeconds`); every shot is now as long as its spoken narration plus those, measured
  from the rendered voice (`pass2-audio.mjs --tts-only`). Recording key delays are at the
  top of `record-vscode.sh`.
- Demo video voice is set in `shots.json` (`settings.voice`): any Piper voice (default now
  `en_US-joe-medium`, male, CC0), espeak, or a command, such as `say-clone.py`, which
  speaks in a cloned voice from a short sample with Chatterbox (MIT, local).
- `GET /stream/signals` and `GET /stream/events` stream new signals and audit
  events as they are stored, as Server-Sent Events, for local clients that keep
  their own index (the knowledge-base extension). A client resumes from the SSE
  `id` via `Last-Event-ID` with no gap and no repeat, or backfills once with
  `?since=`. `?omitBody=1` leaves message content out; both routes use the
  existing bearer auth, and a paired device needs only the `read` scope.
- Focus set. Mark up to 3 goals (a setting, 1 to 20) as in focus; the Queue lists only those and their
  sub-goals. Later goals come back under "Needs a look", with the reason, when a signal arrives, a deadline
  nears (3 days by default), or a review date passes. A goal untouched for 30 days is offered once as "Still
  want this?" with Keep, Later, and Drop. A full focus set asks which goal to move to Later. Goals can now
  have a review date and a deadline set from the Queue ("Dates…"). The Later list shows no count.
- Digest. The model now labels each message (action, meeting, news, newsletter, advert, other). A confident
  advert, news item, or newsletter that asks for nothing and has no deadline or commitment is filed to a Digest
  screen instead of the Queue, unless one of your own Directions matched. List interests to see matching items first,
  and mute words to move items to the end; nothing is hidden. "Summarize For you" writes two-sentence summaries
  with your model, on request, up to 10 at a time. Move any item to the Queue if it was filed wrongly. Classify
  prompt version 3. Settings: Focus, and Adverts, news, and newsletters.
- A signal that arrives while the model is unavailable is held, not guessed. It is stored,
  the reason and the next try are recorded, and a worker retries it after a minute,
  doubling up to an hour, for up to 8 tries, then escalates it with the reason. While
  the circuit is paused the worker waits, so a pause does not use up tries.
- `GET /health` reports the model circuit (`closed`, `open`, `half-open`), calls running
  and queued, and how many signals are held for the model.
- Prompt versions are recorded on every `signal.processed` event (`promptVersions`),
  and the evaluation report prints them.

- Goal charters (API only). A goal Thought can start a bounded exchange — three
  questions at most — that ends in a drafted Direction stored on the charter and
  never enabled: `POST /thoughts/:id/charters`, `/ask` for the next question or
  draft, turns under `/charters/:charterId/turns`, then `/propose`, `/accept`,
  `/abandon`. `/ask` has the model ask one question at a time, or stop early with
  an "insufficient" answer naming what is missing; a fourth question is refused by
  the route, not by prompt wording. Proposals are written at `autonomy: observe`
  (set in code, never read from model output), appear in `/proposals` labelled
  `source: "charter"` with zeroed evidence, and are superseded as soon as the
  charter is edited. Charter turns and an unaccepted draft age out under the same
  retention setting as message bodies. `POST /directions/preview` also accepts
  `draft`, so a Direction can be tested against stored signals before it exists as
  a file. The goal panel has a **Charter** tab: the current question, answers
  labelled by author, the draft with a preview, and accept, abandon and start-over
  (which asks before discarding an unaccepted draft). Charter answers also reach
  the classifier and drafter for messages already linked to the goal.

- Per-message steering: `POST /actions/:id/steer` regenerates one proposed reply
  with an operator note. The note applies to that draft only and is not carried to
  the next message, so a throwaway remark does not become standing policy; the
  audit event keeps a fingerprint of the note, not its text. The Queue item's
  detail panel offers **Regenerate with a note…**, and steering twice with the same
  note offers to make it part of the goal charter. Steering never sends and never
  changes the send gates.

- Model calls are protected by one shared policy (`cockatiel`): a time limit, retries
  with backoff for a temporary failure (timeout, 429, 5xx, dropped connection), a
  pause after several failures in a row, and a cap on calls at once. Defaults: 120 s,
  2 retries, pause 60 s after 5 failures, 2 at once. Change them in Settings, under
  Model calls (`resilience.yml`, `GET/PUT /admin/resilience`); they apply to the next
  call. While paused, a message is held for you, never answered.
- Deadlines are read from the message ("by Friday", "no later than March 5", "within 24
  hours"), resolved against when it arrived, and win over the model's date. A model
  date in the past or years away is dropped. The event records `deadlineSource`.
- Sensitive topics. A list in Settings (legal, financial, and health by default,
  plus your own) holds a message that mentions one: it is never absorbed, drafted,
  or sent, and becomes a Thought with the reason "sensitive topic: <name>". Matching
  is on whole words and word forms; the classifier can also tag a topic by name.
  Stored in `sensitive.yml`; `GET/PUT /admin/sensitive`. More topics mean more
  Thoughts, so keep the lists short.
- Injection tripwire. Inbound text is scanned for known prompt-injection phrasing
  (`@stackone/defender`, pattern layer, Apache-2.0, in process, no network). A hit
  is held for you: no model sees it, no draft or send is made, and it becomes a
  Thought with the reason "possible prompt injection". The event records pattern
  names only. It does not catch a paraphrased instruction; the delimited prompts
  and the send gates remain the defense.
- Evaluation harness: `node packages/pipeline/dist/eval/cli.js [--live] [--json]`
  runs 22 labelled synthetic signals through the real `ingest()` with recorded
  model output and reports surface recall, surface precision, false-absorb rate,
  direction accuracy, gate violations, and signals per Thought. Three fixtures
  document known gaps (no injection detector, literal substring matching,
  `sensitiveTopics` not read by `decide()`). A test holds the floors in CI.
- The learning loop also runs when the system is idle: no activity for 10
  minutes, at least 5 new decisions (approved or discarded replies, moved
  signals) since the last run, and at least 60 minutes since any run. All four
  values, and an on/off switch, are in Settings under Learning loop and in
  `learning.yml`. Runs started this way show "when idle" in the Learnings view.
  Existing `learning.yml` files keep working and get the defaults.

### Changed

- **Breaking:** every settings file in the config directory is now YAML, so you can
  comment it: `ai.yml`, `sending.yml`, `display.yml`, `notifications.yml`, `audio.yml`,
  `autolink.yml`, `clarify.yml`, `decision.yml`, `focus.yml`, `triage.yml`, `digest.yml`,
  `learning.yml`, `resilience.yml`, `sensitive.yml`, and `adapters.yml`. The `.json` files are
  no longer read. To upgrade, rename each file to `.yml`; JSON is valid YAML, so the content
  can stay as it is. A save from Settings keeps your comments and any keys it does not manage,
  and changes only the values that changed. A file that is not valid YAML is kept as
  `<name>.bak` before Settings replaces it. A missing or invalid file still reads as the
  defaults, so sending and mailbox writes stay off.
- "Moved to Trash today" is now in the Digest instead of the Queue. Mail mind already moved
  is news you can read when you like, so it no longer sits among the things that need a
  decision. The Digest lists what was moved in the last day, with Restore. A move waiting
  for your approval ("Ready to move to Trash") stays in the Queue.
- Screens use the whole panel width instead of stopping at 960 px, so the goal details
  page no longer sits in a narrow column. Running text keeps a readable line length (80
  characters); tables, cards and editors fill the space. On a wide panel the goal's Details
  and Description sit side by side, and stack on a narrow one.
  The Model Trace graph and the Analytics diagrams are drawn at their own size (labels
  stay at 13 and 11 px) and stop growing at 1000, 900 and the chart's own width; in a
  narrower panel they scale down. The Model Trace graph no longer shows hover boxes (they
  poked out of the frame and caused scrollbars); clicking a step, line, model or outcome
  still filters the calls.
- A lighter, more consistent look on every screen that uses the shared page style: one
  border, radius and gutter; bordered tables with an accent-tinted header and quiet
  row labels; cards on a soft surface; a gradient accent bar on the title and a short
  accent rule under each heading; underlined tabs on the goal page; and colour variants for
  badges (`ok`, `warn`, `bad`, `info`). The Queue keeps its own two-column layout.
- Accessibility: the goal page's tabs are a real tab strip (roles, `aria-selected`, arrow
  keys, Home and End); motion is switched off when the system asks for reduced motion; and
  high-contrast mode gets real borders.
- Every date and time the extension shows is now written the same way: `yyyy/mm/dd
  HH:MM:SS AM|PM zone`, for example `2026/11/24 04:31:03 PM EST`, in this computer's time
  zone. This covers the Signal and Queue detail screens, the Signals list, Journal,
  Learnings, System Events, Devices, Model Trace, the timing label ("Now · by …"), and
  tab titles. A date with no time (a due date, a planned day, a chart day) is `yyyy/mm/dd`.
  The plan-date prompt accepts `yyyy/mm/dd` as well as `yyyy-mm-dd`. Relative text such as
  "3 h ago" is unchanged. The zone name is the short name your system gives (`EST`, `PST`,
  `UTC`, or `GMT+1` where there is no abbreviation).
- The goal page's Charter tab is now called **Guidance**, and its texts say guidance. The
  feature is unchanged; the one editable Guidance Prompt that will replace its interview is
  specified in `.kiro/specs/guidance-prompt` and not yet built.
- Learnings: a suggested new Direction for a sender with no rule is now a drafted
  Direction to review, not only the sender's name. The nightly (or manual) run looks at
  how you handled that sender's messages in the last 7 days (replied to, discarded the
  draft, acknowledged, linked to a goal, left waiting) and proposes a name, posture,
  standard, and match and response guidance. Your configured model words it; with no model
  or an unusable reply, a rule-based draft is built from the counts. The scope is the
  sender and `autonomy` is always `observe`, set by code. Accept opens the Direction as a
  YAML document to review and save; nothing is written for you. A run drafts at most three
  senders; the rest are picked up the next time. A drafted suggestion replaces a pending
  sender-only one for the same sender. A learning run now sends short excerpts of those
  messages and your replies to the configured model (see `privacy-data.md`).
- Queue: the goal buttons Later, Dates and Done (and Focus, on a goal not yet in focus)
  are icons now. Each keeps its tooltip and a screen-reader name.
- Goal details: the Description is edited inline in an embedded Monaco editor with
  Markdown highlighting, not in a separate editor tab. Save, Revert, and Ctrl/Cmd+S sit
  under it. Text you have typed but not saved is kept when the page redraws. The editor
  is bundled into the extension (`scripts/build-monaco.mjs`, run by
  `build-extension.sh`), so nothing loads from the network; the page's security policy
  allows only the extension's own folder. If the bundle is missing, the field falls back
  to a plain text box with the same buttons. New dev dependencies: `monaco-editor`
  0.58.0 and `esbuild` 0.28.2 (both MIT).
- Marking a goal done now marks the signals still waiting on it as handled. The
  confirmation says so and offers "Mark them handled" or Cancel; Cancel leaves the goal
  open. The old choices (move them to the parent goal, or keep them in the Queue) are
  gone, and `POST /goals/:id/done` no longer takes `signals`. The `goal.done` event
  records `signalsHandled` in place of `signalsMoved` and `movedToParent`. A new signal
  does not re-open a closed goal; that needs its own spec.
- Demo video: options are no longer dropped when the script re-runs itself through
  `demo-video-env` (the tools are not on PATH by default). Before, `--real` and
  `--use-running-server` were lost on that re-run, so `make-my-vscode-video.sh` behaved like
  the sample route and refused a running server.

- The demo video scripts are reorganised: two commands, `scripts/demo-video/make-sample-video.sh`
  (a throwaway VS Code on the seeded demo database) and `make-my-vscode-video.sh` (your own
  VS Code, in presentation mode); everything else, including `shots.json`, is in
  `scripts/demo-video/lib/`. Generated `frames/`, `models/`, and `work/` stay where they were,
  still git-ignored. Run `lib/make-demo-video.sh` directly only if you need to.

- Learnings view: a suggested new Direction is titled with the sender alone (no "Add a
  Direction for" in front), and the section is called "Suggested changes", without a count.

- `@types/vscode` is pinned back to 1.144.0 to match `engines.vscode`, so the VSIX builds
  and installs on VS Code 1.144. The 1.146.0 bump made packaging fail.

- The goal detail panel shows the goal's name once, as the editable title. Panel
  headings are now escaped, so a goal name or message summary containing \`<\` shows as
  text instead of being read as markup.

- **Breaking:** Directions are read from `~/.config/kIiYOSJe/mind/directions/` by
  default (still overridable with `MIND_DIRECTIONS_DIR`), created empty on first start.
  The repo's `directions/` folder is samples only and is no longer loaded unless you copy
  files from it. To keep your current set, copy the files you use into the new folder. A
  Direction already in the database stays there after its file is gone; disable it with
  `PUT /directions/:id`. `npm run demo:serve` still uses the samples.
- The Settings panel shows again. Since the model-call settings were added it loaded
  only the first five sections and rendered nothing.

- Model calls run one at a time by default (was 2). Raise "Calls at once" in Settings, or
  `maxConcurrent` in `resilience.yml`, for a fast local model or a paid tier.
- Message text in the classify, draft, transform, and link prompts is wrapped in
  `<message>` tags with a rule that it is data, and a message cannot close the tag. The
  classifier is given the names of your sensitive topics and asked to tag a message with
  the exact names that apply, even when it does not use the word. Classify and draft
  prompts are version 2, the link prompt version 3. Run `--live` before relying on it.
- Quoted replies and signatures are removed with `email-reply-parser`: it handles
  Gmail, Apple Mail, and Outlook headers, "Original Message", signatures, and German
  and Spanish headers. On 15 synthetic message shapes it matched 13, against 6 for the
  old stripper. A forwarded message and a legal disclaimer are still kept.
- Gmail address headers are parsed as RFC 5322 (`email-addresses`), so a quoted name
  with a comma is read correctly.
- Calendar feeds are read with `node-ical`: a `TZID` is honoured (9:00 New York is the
  right instant on any machine), recurring events are expanded with `EXDATE`, and a
  hostile repeat rule is skipped.
- The ACP client answers requests from the agent itself. A permission request is
  cancelled, never granted; any other request is refused. Before, the agent waited
  until the timeout.
- Android: targets Android 17 (API 37) with Android Gradle plugin 9.5.2, Gradle 9.9.2
  (pinned with its checksum), Kotlin 2.4.21, and current Compose, activity, lifecycle,
  and coroutines libraries. Compiles against platform 37.2, which Compose 1.13 needs.

### Fixed

- The Signal screen showed a blank white box for "Show original HTML". Double quotes in
  the email ended the frame's `srcdoc` attribute at the first one, so nothing rendered.
  Quotes are now escaped; the frame is still sandboxed with no scripts.
- Goal charter: when the model call fails, the error now says why, by class and status
  code only (for example `AI_APICallError 401`, or `ZodError` for an answer that was not
  valid), where it used to say only that the model could not be reached. The failure is
  also logged and recorded on the `charter.turn_failed` event. No message text is included.
- A failed model call no longer writes the prompt, the sender address, or the provider's
  reply to the log. It logs the error type and HTTP status.
- Direction matching also accepts word forms: a topic or project scope, or a
  `matchPrompt` phrase, matches "approving budgets" for "approve budget" (stemmed,
  whole words, in order). Literal substring matching is unchanged, so nothing that
  matched before stops matching. Synonyms still go in `matchPrompt`.
- Model Trace updates itself. Live is on by default: every 3 seconds the panel
  asks for the newest `signal.processed` event (one row) and reloads only when
  it changed or the data is a minute old. It pauses while the panel is hidden.
- The signal screen always lists the model calls made for a signal (provider,
  model, time, tokens, skipped steps). Debug mode now adds only the event id and
  raw payload.
- Learnings: "Run learning loop now" is disabled while a run is in progress,
  including a nightly run. The last run shows when it ran and how long it took.
  `GET /proposals/schedule` returns `running`, `POST /proposals/run` returns 409
  during a run, and `learning.run` events record `durationMs`.
- Learnings: an accepted suggestion shows "Your next step", the hand edit to make
  in `directions/` (`GET /proposals` returns it as `yamlChange`).
- `scripts/build-extension.sh` installs the built extension with the `code`
  CLI, so rebuilding no longer needs a separate install step. Pass
  `--no-install` to package only; install is skipped in CI and when `code` is
  not on PATH.
- `scripts/build-server.sh` now (re)starts the server after building it: a
  running instance is stopped through `POST /admin/shutdown` first, then the
  new build runs in the background (`server.log` and `server.pid` under the
  mind data directory). Pass `--no-restart` to build only.
- Sidebar: links show only their name. The grey text after each one ("goals, and
  what needs action" and the rest) is gone.
- Sidebar: a link takes an accent color (background, left edge and icon) on hover
  and keyboard focus, and none at rest. This needed the sidebar to become a
  webview in place of a tree view, because VS Code does not let an extension
  style tree rows. Up and Down move between links, and the Developer group is
  still collapsed by default.
- Queue: goal cards are clean. There is no "N linked" badge and no **Rename**,
  **+ Sub-goal**, **Done** or **Park** button. Double-click a goal name to rename
  it in place, drag a goal onto another goal to make it a sub-goal (or onto the
  **Goals** heading for top level), and use the one **Show linked** button above
  the goals to show or hide linked records for every goal. Linked records are
  hidden by default. The two columns use the full panel width.
- Clicking a goal opens its details: an editable name and a **Signals** tab with
  every signal linked to it. `GET /signals` accepts `thoughtId`, and
  `PATCH /thoughts/:id` accepts `title` and `parentId` (the parent must be an open
  goal and cannot be the goal itself or one of its descendants).
- Queue: a **Goals in both columns** switch swaps the signal list for a second
  list of goals, so linked records can be dragged from one goal to another. The
  left column shows each goal with its records, the right column shows the goals
  alone as drop targets. Ctrl/Cmd+click and Shift+click select several records
  across goals, and a drag carries the whole selection. The default is goals on
  the left and signals on the right.
- Devices: double-click a device name to rename it in place, or its permissions
  to show a toggle for each (`PATCH /devices/:id` accepts `name` and `scopes`;
  the change applies on the device's next request). The **Paired** column now
  shows the same relative time as **Last seen**, with the full timestamp on hover.
- Devices: **+ Add new Device** opens the pairing form and shows the code at once,
  with a countdown bar. The code is replaced when it runs out or when the name or
  permissions change, and the form closes when a device pairs.
  `DELETE /devices/pairing/:id` withdraws a pending code so a replaced code stops
  working.
- Devices: the explanatory paragraph above the table moved to `USAGE.md`.
- Queue: each column keeps its scroll position when a record is moved, instead of
  jumping to the top.

### Fixed

- The learning loop no longer stores the same suggestion every run. A suggestion
  is skipped while an identical one is pending, and for 30 days after it was
  accepted or rejected.
- Learnings view: suggestions read as sentences ("Be pickier about work/boss.
  Minimum confidence 70% → 75%.") with the reason, the counts, and what Accept
  does, in place of field names and raw values. It states when the loop runs and
  last ran, lists pending suggestions before answered ones, and labels the model's
  text as commentary.

- The demo server could poll configured mail and calendar accounts into
  `demo.db`, mixing real messages with the synthetic personas. `npm run
  demo:serve` now sets `MIND_ADAPTERS=none`, and the server registers no live
  adapter whenever `MIND_DB_PATH` names `demo.db`.
- `GET /signals?range=all` returned only today's signals, so **All** on the
  Signals screen showed the same as **Today**.
- Devices: the permission checkboxes in the pairing form are now the same toggle
  switches the rest of the app uses.

### Added

- Learnings files: write short notes in `learnings/*.md` (title, `applies`,
  `direction`, `enabled`) and mind adds them to the classifier and drafter
  prompts. Edit and commit them like Directions. They cannot allow a send. With no
  files, prompts are unchanged. Each `signal.processed` event lists the learning
  ids used (ids only). `GET /learnings` lists them and the files that were
  skipped. See `learnings/README.md`. Learnings go to the configured model
  provider with the prompt. Implemented and unit-tested; not evaluated with a
  live model.
- The learning loop runs once a night, 00:00 to 04:00 local time by default.
  Change the window in Settings (Learning loop) or `learning.yml`
  (`GET`/`PUT /admin/learning`). `GET /proposals/schedule` returns the window
  and the last run. A manual run does not use up the night's run.

- Device pairing. **Devices** in the extension is a real registry: choose a
  name and scopes, show a six-digit code, and the new client exchanges it for
  its own token. Tokens and codes are stored hashed, codes expire in ten
  minutes and are single-use, each request checks the device's scopes, and
  revoking one device takes effect on its next request without touching the
  others. `POST /devices/pairing`, `POST /devices/pair`, `GET /devices`,
  `DELETE /devices/:id`. Migration `0014_devices`.
- Pairing is a scan. The Devices panel shows a QR code that carries the server
  address _and_ the six-digit code, and the Android app's **Scan pairing QR
  code** fills in both fields (they stay editable, and typing still works). The
  encoder is in `extension/src/qr.ts`, so the extension keeps no runtime
  dependencies. `mind.pairingServerUrl` chooses the encoded address; the
  default is this machine's private IPv4 address, since `mind.serverUrl` is
  normally loopback.
- `android/deploy-debug.sh --local` forwards `tcp:8787` to the phone with
  `adb reverse`, so the phone can pair to `http://127.0.0.1:8787` without the
  server binding to the network. `MIND_PORT` changes the port.
- An Android client in [`android/`](android/README.md): pair once, then read the
  Queue, capture a thought, acknowledge a signal, and approve or discard a draft
  when the device was granted `send`. The last queue is cached and labelled as
  cached when the server is unreachable. CI runs Android lint, the unit tests
  and the debug build on every pull request — lint treats warnings as errors —
  uploading the APK as an artifact, and
  `android/deploy-debug.sh` builds, installs and launches it on a connected
  phone.
- `MIND_BIND_HOST` lets the server bind beyond loopback so a phone on a private
  network can reach it. The default is still `127.0.0.1`, and every route still
  requires a token.
- Analytics opens with the coverage curve: weekly absorb rate against the number
  of Directions in force, explicit Directions only, with the 60% target marked
  and signals absorbed but never answered drawn beside it. Click a week to list
  its signals (`GET /metrics/signals` gains `week=YYYY-MM-DD`).
- Directions detail has **Preview** dry runs: `POST /directions/preview` over
  stored signals, optionally with the classifier on up to ten matches, showing
  what would match, what fell through to the catch-all and what would trip a
  guard without changing anything.
- Auto-link shortlists the three best-matching goals (BM25 over title, parent title, notes and hand-linked subjects, with sender and thread affinity) instead of sending up to 25 goals to the model, and shows each candidate's hand-linked subjects as examples. A message that resembles no goal skips the model call. Automatic link events record `promptVersion` and `candidateIds`. `GET /metrics` gains `autoLink` with the share of automatic links later undone.
- Model Trace shows where signals went: green boxes under the model for Queue, Absorbed, Filed and each linked goal (top three, then "N other goals"). Clicking one lists its signals, and the signal table has a "Went to" column.
- Sub-goals. **+ Sub-goal** on a goal adds a goal under it, to any depth; items can be dragged or linked to a sub-goal as to any goal. `POST /thoughts` accepts `parentId` (an existing goal). Migration `0013_goal_parent` adds `thoughts.parent_id`.
- The Queue has a **Filter signals** box that matches every word against all text an item shows.

### Fixed

- A message larger than the model's context window no longer fails with "exceeds the available context size". Message text is condensed and cut to fit before every model call, with one retry at half size. Set the window with `contextTokens` in `ai.yml`.

### Changed

- The sidebar groups System Events and Model Trace under a collapsed
  **Developer** section, keeping the default path to the operator's screens.
  Analytics is described by what it measures — absorb rate against Directions —
  instead of "time saved", which was never rendered.
- Model Trace boxes no longer overlap: steps are evenly spaced, the "Queue / absorb" step is gone (outcomes are drawn after the model instead), and model boxes widen to fit their text.
- The Queue's Goals and signals columns scroll independently.
- Analytics replaces the "By channel" bars with a flow diagram (channel, Direction, outcome) whose nodes and lines list their signals when clicked.

- Form controls follow the editor theme instead of the browser's light default.
- Queue items can be multi-selected (Ctrl/Cmd+click, Shift+click) and planned, linked or dragged together.
- Model Trace lists the records behind any clicked node or line, with sender and subject, and opens the signal on click.
- On-screen instructions removed throughout the extension; they now live in USAGE.md.

### Removed

- The nav tree's error badge. One status-bar item still reports request
  activity, without a count.
- The Today screen. Overdue and review-due goals, the absorbed count and the summary now live on the Queue. `GET /brief` is unchanged.

### Added

- Biome for lint, format, and import order (`npm run lint`, `lint:all`, `format`); Vitest coverage with floors (`npm run test:coverage`)
- Gemini agent: `gemini-agent.yml` (run-gemini-cli on GitHub-hosted runners) implements `ai-ready` issues and opens draft PRs; `GEMINI.md` carries the agent context
- Queue is two columns: Goals (Thoughts in the new `goal` state) on the left, items not linked to a goal on the right. Drag an item onto a goal to link it; Unlink undoes it. Items show one identity line and expand on click.
- Auto-link: new Queue items are linked to a Goal when the model's confidence meets a threshold (on by default, 0.8, in Settings). Recorded as `signal.thought_linked` with `auto: true`.
- Daily summary as a transcript and as audio (`GET /summary`, `POST|GET /summary/audio`), rendered locally by Piper. Voice, speed, tone and Piper command are in Settings. A missing voice is downloaded once from huggingface.co when `autoDownload` is on.
- Model Trace screen: interactive graph of every model call, with a check against a local Ollama.
- Sortable System Events columns and syntax-highlighted JSON.
- GitHub Actions for CI, security scanning, agent PR guard, agent issue intake, and releases
- Issue and PR templates, CODEOWNERS, Dependabot configuration
- Secret scan, migration immutability, and protected-path scripts
- Steering for security, testing, performance, observability, privacy, AI quality, release, code style, docs, and workflow
- Specs for safety and send gating, adapters and onboarding, learning loop metrics, operations, and the server API

### Changed

- The sidebar marks the screen that is open: its row keeps a tinted background and the accent edge until another section takes over, and opening a non-section screen (a goal, signal, or item) clears it.
- Table filters now compare numbers and dates, not just text: a filterable column can offer `=`, `≠`, `<`, `≤`, `>`, `≥` against a typed value. Cells compare their sort value when they have one, so token counts, latencies, and timestamps filter the way they read.
- The Digest's sections are tables now — Time-sensitive, New signals, Filed mail, and Moved to Trash sort and filter like every other data table, on the Overview and on their own pages. Clicking a row does what the card did; the per-item buttons are unchanged. A move you made by acknowledging reads "Acknowledged — moved to Trash" instead of a rule name.
- Model Trace's tables filter like the rest, and its stat cards are clickable: signals processed, used a model, no model call, model calls, and failed calls each narrow the table below (Avg latency stays a measurement, not a filter).
- Learnings lists your notes as a compact sortable table — title, applies, direction, on/off, last edited — instead of inlining every note's full text. Clicking a row opens the note's detail page with its body, path, and Edit file.
- The time-range picker on Signals, Model Trace, System Events, and Analytics shows the active choice with an accent fill and border, not just bold text.
- Switching screens is cheaper: panels skip the DOM rebuild when a reload returns what is already on screen, and Analytics fetches its three sources at once instead of one after another.

### Added

- **Activity** (sidebar, below Learnings): the weekly files mind writes about its own day — `~/.data/mind/activity/<yyyy>/<mm>.<Month>/<monday>`, one dated section per day covering goals worked or completed, signals by outcome, replies sent, mail moved to Trash, and learnings accepted. The job is deterministic and append-only: it summarizes the day that just ended, never touches what you wrote, and writes nothing twice. `MIND_ACTIVITY_DIR` moves the folder. Click a week to open its file in the editor.
- Settings → Safety → Sending gains **"Acknowledge moves mail to Trash"** (off by default, `acknowledgeTrash` in `sending.yml`, `MIND_ACK_TRASH_ENABLED` locks it). With it on, acknowledging an email signal also moves that email to the mailbox's Trash — the same recorded, restorable move a Direction rule makes — while the acknowledge itself still works when a gate (pause, sensitive hold, adapter without trash) stops the move. Closing a goal still acknowledges its signals without trashing.
