# mind — build plan

A local, single-operator system that manages my attention instead of my inbox.
It ingests events from messaging and mail sources, applies standing
**Directions** that I author, answers or files what it can, and surfaces only
the **Thoughts** that genuinely need my judgement.

Status: P0 to P5 implemented in code; Gmail, Outlook (Graph), Google Messages,
and Calendar adapters are implemented. See
[STATUS.md](STATUS.md) for what is built, what is verified, and what remains.
This document is self-contained and assumes nothing
about where the project lives.

## 1. Thesis

The failure mode of most "AI assistant" tools is that they reorganize the flood
instead of reducing it: you get a nicer inbox, a summary, a triage queue. The
attention cost is unchanged.

`mind` inverts this. **Thoughts are the primary object; events are evidence.**
A message that a Direction can absorb is answered and dies as a Signal. A
Thought exists only where there is ambiguity, consequence, or a decision that
is mine to make.

The product metric is therefore not "messages handled" but:

> **signals per week ÷ thoughts per week** — this ratio must rise.

If it does not rise as Direction coverage grows, the model is wrong and the
design should change, not the prompts.

## 2. Non-goals

- Not a notification system. Nothing is pushed to me. There is no inbox.
- Not a chat assistant I have to prompt. It runs on ingest and review cadence.
- Not distributed. One process, one database, one machine.
- Not a task manager. Commitments are captured and linked, not worked.
- Not multi-user yet. One operator per instance in this round; multi-user is
  planned (DIRECTION.md §2.1), an accounts/sync service is not.

## 3. Architecture

Monolith: one Node process, SQLite file, localhost HTTP. Adapters are in-process
modules behind one interface, so a new source is a class, not an integration.

```
            ┌──────────── adapters (in-process) ────────────┐
            │  gmail · outlook (Graph)     calendar (ICS)    │
            └───────────────────┬───────────────────────────┘
                                │ Signal
                    ┌───────────▼───────────┐
                    │  pipeline             │  dedupe → classify → decide
                    └───────┬───────────────┘
             absorb         │         surface / escalate
        ┌───────────────────┴────────────────────┐
        │                                        │
  Action(draft/send)                        Thought
        │                                        │
        └──────────► SQLite ◄────────────────────┘
                        │
        ┌───────────────┴────────────────┐
        │  HTTP API 127.0.0.1:8787        │
        └───────────────┬────────────────┘
                        │
                 VS Code extension
        (thought tree · Today brief · directions · action review)
```

The pipeline is the only place decisions happen. Adapters never decide; the API
never decides; the extension never decides. That keeps behaviour auditable and
testable without a UI.

## 4. Data model

SQLite via Drizzle. Five tables; everything else is derived.

```ts
directions: id,
  name,
  scopeKind,
  scopeValue,
  posture,
  standard,
  autonomy,
  confidenceMin,
  enabled,
  version,
  createdAt,
  updatedAt;
signals: id,
  adapter,
  externalId,
  threadId,
  sender,
  recipients,
  kind,
  body,
  receivedAt,
  urgencyHint,
  disposition,
  thoughtId,
  dedupeKey(unique);
thoughts: id, title, body, state, directionId, nextAction, reviewAt, createdAt, updatedAt;
actions: id, thoughtId, signalId, kind, payload, status, adapter, createdAt, sentAt;
events: id, at, actor, kind, payload; // append-only audit
```

Enums (stored as text, validated by zod on write):

| field                 | values                                                  |
| --------------------- | ------------------------------------------------------- |
| `directions.posture`  | `absorb` · `draft` · `surface` · `escalate`             |
| `directions.autonomy` | `observe` · `draft` · `send`                            |
| `signals.disposition` | `new` · `absorbed` · `filed` · `promoted` · `escalated` |
| `thoughts.state`      | `seedling` · `active` · `parked` · `closed`             |
| `actions.status`      | `proposed` · `sent` · `discarded` · `failed`            |

`signals` is the high-volume table. Its `disposition` is what makes the ratio
measurable without keeping full history forever (see retention, §11).

## 5. Adapter contract

Every adapter implements exactly this. `send` is optional and declared, because
sources differ in permission — a messaging bridge may stream and send, while a
work mail account may only be readable.

```ts
export interface Adapter {
  readonly id: string; // "gmail" | "outlook"
  readonly capabilities: { canSend: boolean; canStream: boolean };
  start(sink: (signal: NewSignal) => void): Promise<void>;
  stop(): Promise<void>;
  send?(draft: OutboundDraft): Promise<SendResult>;
}
```

A shared **contract test suite** runs against every adapter with a recorded
fixture stream, so a new source cannot ship half-conformant.

Every adapter uses a documented, authorized API: Gmail REST with OAuth, Microsoft
Graph for Outlook mail, Google Calendar's private iCal feed, and the Matrix
client-server API for a self-hosted Google Messages bridge. (An earlier Teams
adapter drove the Teams web client with consumer tokens; it was removed because
that access is not authorized by Microsoft's terms.) Adapters are replaceable
without touching the pipeline.

## 6. Directions

Authored by me as YAML, zod-validated, version-controlled in `directions/`.
Not a rules engine: a small, declarative vocabulary with a required `standard`
field that states what "handled" means.

```yaml
# directions/work/boss.yaml
name: boss-requests
scope: { kind: person, value: "boss@corp" }
posture: absorb
autonomy: draft # observe | draft | send
confidenceMin: 0.7
standard: |
  Acknowledge same day. Restate the ask in one line. State when a plan or
  answer will arrive. Never commit to a date you were not given.
  Escalate if the request implies headcount, budget, or external commitment.
# Both optional. matchPrompt adds phrases checked against the signal body,
# beyond the literal scope.value substring match. responsePrompt adds
# handling guidance passed to the drafter alongside `standard`.
matchPrompt: "status update, progress check, where are we on"
responsePrompt: |
  Lead with current state in one sentence, then the next milestone and date.
guards:
  maxPerThreadPerHour: 1
  escalateOn: [headcount, budget, legal, external-commitment]
```

`scope.kind` is `person` | `project` | `topic` | `thread`. Rules are matched by
scope first — plus `matchPrompt`'s phrases, if present — then by classifier
output; the highest-specificity match wins and the match is recorded on the
Signal so every decision is explainable. Moving a signal to a different
Direction after the fact (the match itself was wrong, not just the draft) is
a **reclassification** — `PATCH /signals/:id` — logged separately from an
action override.

## 7. Decisions and permissions

Effective permission to send is the **conjunction** of three independent gates.
This is deliberate: any one of them can stop an outbound message.

```
adapter.capabilities.canSend
  && direction.autonomy === "send"
  && global.sendEnabled          // kill switch, default false
  && !guards.triggered           // rate, sensitive topic, new recipient
```

Default posture for every new source is `observe`: ingest, classify, and record
what it _would_ have done, without writing anything. I add Directions only
after reading a week of observe output.

## 8. Pipeline

Per signal, in order, all synchronous except the classifier call:

1. **Dedupe** — `dedupeKey` from `adapter:externalId`; duplicates are dropped
   before anything else costs money.
2. **Normalize** — strip signatures/quotes, resolve participants, extract
   deadlines and explicit commitments.
3. **Match** — scope match against enabled Directions; no match means
   `escalated` only if the signal is addressed to me directly, else `filed`.
4. **Classify** — LLM structured output (zod schema): `directionId`,
   `confidence`, `intent`, `urgency`, `commitment?`, `sensitiveTopics[]`.
5. **Decide** — per `posture`:
   - `absorb` → draft a reply, then send if permitted (§7), else `proposed`
   - `draft` → draft only, always `proposed`
   - `surface` → create or attach to a Thought
   - `escalate` → create a Thought pinned to today's brief
6. **Record** — one `actions` row and one `events` row per decision, always,
   including "did nothing and why".

Commitments found in a signal are attached to the originating Thought's
`nextAction` and `reviewAt`; they are surfaced in the brief, never silently
promised.

## 9. HTTP API

Bearer token from `~/.config/kIiYOSJe/mind/token`, bound to `127.0.0.1` only. No CORS
needed; the extension is a local client.

| method | path                                            | purpose                                                                                     |
| ------ | ----------------------------------------------- | ------------------------------------------------------------------------------------------- |
| GET    | `/health`                                       | liveness + adapter status                                                                   |
| GET    | `/brief`                                        | today's brief payload                                                                       |
| GET    | `/thoughts?state=`                              | thought list                                                                                |
| POST   | `/thoughts`                                     | capture a thought (used by extension)                                                       |
| PATCH  | `/thoughts/:id`                                 | state, nextAction, reviewAt                                                                 |
| GET    | `/directions`                                   | all directions with match stats                                                             |
| PUT    | `/directions/:id`                               | edit name, posture, autonomy, standard, matchPrompt, responsePrompt, confidenceMin, enabled |
| GET    | `/actions?status=`                              | review queue                                                                                |
| POST   | `/actions/:id/send`                             | human approval of a proposed action                                                         |
| POST   | `/actions/:id/discard`                          | reject, recorded as override                                                                |
| PATCH  | `/actions/:id`                                  | edit a draft's body before sending                                                          |
| POST   | `/signals`                                      | adapter ingress (internal only)                                                             |
| GET    | `/signals?range=`                               | list signals, `today`\|`7d`\|`30d`\|`all`, newest first                                     |
| PATCH  | `/signals/:id`                                  | reclassify: move to a different direction, logged as `signal.reclassified`                  |
| GET    | `/metrics?window=`                              | signals/thoughts ratio and rates, plus byChannel and dailyVolume                            |
| GET    | `/metrics/signals?directionId=\|adapter=\|day=` | Analytics drill-down: the signals behind one bar/row                                        |
| GET    | `/events?kind=&actor=&since=&limit=`            | the Journal — read-only window onto the audit log                                           |
| GET    | `/proposals?status=`                            | learning-loop proposals                                                                     |
| POST   | `/proposals/run`                                | generate proposals now                                                                      |
| POST   | `/proposals/:id/accept` \| `/reject`            | resolve a proposal                                                                          |
| GET    | `/admin/notifications`                          | the notification quiet-period window, plus whether a notification sent now would be allowed |
| PUT    | `/admin/notifications`                          | set the quiet-period window (days, start/end time)                                          |
| POST   | `/devices/pairing`                              | start pairing: name and scopes in, a six-digit code out                                     |
| POST   | `/devices/pair`                                 | exchange the code for a device token (the only unauthenticated route)                       |
| GET    | `/devices`                                      | paired clients, without token hashes                                                        |
| DELETE | `/devices/:id`                                  | revoke one device; effective on its next request                                            |

Approving an action and discarding it are both events — overrides are the
training signal for §12. Reclassifying a signal is a separate, explicit
correction: it means the match was wrong, not that the draft was wrong.

## 10. VS Code extension

The only UI for now. Its own Activity Bar icon opens a dedicated sidebar
container (not nested in Explorer): one tree of section links, each opening its
own webview panel in the editor area. Nothing is shown until a section is
opened — no section dumps live data into the sidebar at rest, and no row carries
a count.

- **Queue** — goals (and sub-goals) beside the items that need action; drag to
  link; Details opens the conversation, thought and history. The only place I
  authorize a send.
- **Signals** — every signal, inbound and outbound; defaults to today, with a
  range control to widen it. Reclassify a signal from here when the match itself
  was wrong.
- **Directions** — the table of rules mind matches against, and a detail screen
  where every field is editable. **Preview** dry-runs the saved rule against
  stored signals (optionally with the classifier on up to ten matches) and
  writes nothing but one `direction.previewed` event.
- **Learnings** — policy narrow/widen proposals the learning loop generates from
  override history, plus the reclassification log.
- **Analytics** — the coverage curve first: weekly absorb rate against the
  number of Directions in force, explicit Directions only, with the 60% target
  marked and absorbed-but-never-answered drawn beside it. Then per-Direction
  rates, the flow diagram and daily volume. Every week, row, node and bar is
  clickable.
- **Journal** — my own dated notes.
- **Developer** (collapsed group) — **System Events** (the append-only audit log)
  and **Model Trace** (where model calls went). These answer "what did the
  machine do", so they are not on the default path.
- **Devices** — the paired clients, and pairing a new one. Pick a name and
  scopes, show a short-lived code, and the phone exchanges it for its own
  credential. Each request is checked against that device's scopes; revoking
  takes effect on its next call. The Android client is in `android/`.
- **Settings** — which signal fields are shown, automatic goal linking, and the
  audio summary's voice and speed.
- **Commands** — `mind.capture`, `mind.pause` (kill switch),
  `mind.direction.edit`, `mind.direction.new`, `mind.analytics`,
  `mind.ai.configure`, `mind.notifications.configure`, and the server
  start/stop/restart commands.
- **No badge counts, no counters, no notifications.** Absence is the feature; a
  count would reintroduce the thing being removed. One status-bar item reports
  only whether a request is in flight — activity, not an amount — and carries no
  number.

### Notification quiet period

A setting, not a send gate: `~/.config/kIiYOSJe/mind/notifications.yml` holds a
day-of-week + time-of-day window (default Mon–Fri 08:00–15:00, local time)
outside of which mind does not proactively notify me — e.g. a future
"your brief is ready" ping. `isWithinNotificationWindow()` in `@mind/core`
is the single check any future proactive-notification code calls before
firing. It is deliberately separate from everything else that gates
behaviour:

- It never touches ingestion, matching, classification, or drafting —
  those keep running regardless of the time of day.
- It never touches the §7 send gates — whether an autonomous send goes out
  is governed by `autonomy`, the kill switch, and guards, not by this.
- It never blocks something I ask for right now (`mind.brief`, `mind
  capture`, approving a draft) — those are explicit, one-off acts I
  initiated, not the system interrupting me.

`GET`/`PUT /admin/notifications` exposes it over HTTP, read fresh on every
call like `ai.yml` — no restart needed. The extension's **mind: Configure
Notification Quiet Period** command drives it from the editor.

## 11. Stack

Node 24 LTS, TypeScript strict, ESM, npm workspaces. Versions verified against
npm on 2026-11-14; re-check with `npm view <pkg> version` when scaffolding.

| concern        | choice                                    | note                                                                         |
| -------------- | ----------------------------------------- | ---------------------------------------------------------------------------- |
| HTTP server    | `hono@4.13` + `@hono/node-server@2`       | Small, typed, zero-dep routing                                               |
| DB             | `better-sqlite3@13.2`                     | Sync API; correct for single process                                         |
| ORM/migrations | `drizzle-orm@0.45.4` + `drizzle-kit@0.31` | Plain SQL migrations, reviewable                                             |
| Validation     | `zod@4.6`                                 | One schema for config, API, LLM output                                       |
| LLM access     | `ai@7` (Vercel AI SDK)                    | Provider-agnostic, structured output                                         |
| Email          | `imapflow@2.11`, `nodemailer@10.5`        | Read + save-to-Drafts                                                        |
| Logging        | `pino@10`                                 | JSON to file, readable in dev                                                |
| Tests          | `vitest@5`                                | Runs headless                                                                |
| Language       | `typescript@7.0`                          | Native compiler; fall back to 5.9 only if a dependency's types fail under it |
| Extension      | `@types/vscode@1.146`                     | `engines.vscode: ^1.147.0`; npm has no 1.147 types yet                       |

Drizzle is on a 1.0 release candidate; stay on 0.45.x stable until it lands.
Zod 4 is the current major, so the classifier schema and the HTTP validation
share one version. Do not adopt `better-sqlite3` alternatives for encryption —
use the OS/user permissions below instead.

**Retention:** full `signals.body` is kept 30 days by default (configurable),
then replaced with sender, disposition, and match — enough to compute metrics
and improve Directions without holding years of message bodies.

**Privacy boundary:** everything is local except classifier and drafting calls
to the model provider. That is the one deliberate egress and it must be visible
in config. A local-model provider can be swapped in without touching the
pipeline because of the abstraction above.

**Location:** DB at `~/.data/kIiYOSJe/mind/mind.db`, mode `600`; token and
credentials at `~/.config/kIiYOSJe/mind/`, mode `600`; never under version control.

**Note on `skipLibCheck`:** `drizzle-orm@0.45.4` ships declarations for
MySQL/SingleStore/Gel drivers that do not type-check under TS 7's stricter
abstract-method rules. The failures are in vendor code, not in `mind` source.
`skipLibCheck: true` is set globally rather than per-package because the errors
appear in `drizzle-orm`'s own `.d.ts` files and affect all packages that import
it. If Drizzle releases a 0.45.x patch that fixes these declarations, remove
`skipLibCheck` and verify.

## 12. Learning loop

Weekly, the agent proposes Direction diffs rather than making them:

- where I discarded a proposed action, propose narrowing the Direction;
- where I approved one repeatedly, propose widening autonomy;
- where multiple signals were promoted into one Thought, propose a new Direction
  covering that pattern.

Delivered as a diff in the extension against `directions/*.yaml`. I accept or
reject; nothing changes silently. This is how the system learns my judgement
instead of me writing ever-more-specific rules.

## 13. Project layout

Standalone project; it depends on nothing but its own workspace and can live at
any path.

```
.
├── PLAN.md                 # this document
├── package.json            # workspaces; scripts: dev test lint migrate
├── tsconfig.base.json
├── directions/             # YAML, version-controlled
├── packages/
│   ├── core/               # types, zod schemas, db, config, clock
│   ├── pipeline/           # dedupe, normalize, match, classify, decide
│   ├── adapters/           # gmail, outlook, gmessages, calendar
│   ├── server/             # hono app, auth, routes
│   └── cli/                # mind start|pause|observe|metrics
└── extension/              # VS Code extension
```

Conventions: focused files with one responsibility, small functions, a unit
test alongside every non-trivial behaviour, no business logic in the extension
or the adapters.

## 14. Phases

Each phase ends with something usable, and states how it is verified.

**P0 — Skeleton (1–2 days).** Workspace, strict TS, Drizzle schema + migration,
Hono on `127.0.0.1:8787`, token auth, `/health`, `mind start`, vitest.
_Done when:_ `npm run dev` serves `/health`, migration is idempotent, tests pass.

**P1 — Email and calendar ingest, observe only (2–3 days).** Gmail and Outlook
(Graph) adapters plus the calendar feed, dedupe, persistence, signal count
visible via `/metrics`.
_Done when:_ a full working day of traffic is stored with zero outbound
messages, restart produces no duplicates, and the count matches the client's.

**P2 — Directions + draft-only absorb (3–4 days).** YAML loader, matcher,
classifier with structured output, draft generation into `actions`, review UI,
Today brief.
_Done when:_ ≥60% of signals match a Direction, drafts are ones I would have
written, nothing has been sent, and every discard is recorded.

**P3 — Email with filters removed (3–4 days).** IMAP adapter, save-to-Drafts,
same pipeline; volume nearly doubles on purpose, since this system is meant to
be the filter.
_Done when:_ drafts appear in the Drafts folder, dedupe holds by `Message-ID`,
and the brief stays readable at the higher volume.

**P4 — Autonomy, narrowly (2–3 days).** Per-Direction `send` opt-in, the §7
gates, kill switch, rate limits, audit completeness.
_Done when:_ a send happens only for a Direction with `autonomy: send`,
`mind pause` stops all sends immediately, and every outbound message is
reconstructible from `events`.

**P5 — Learning loop (2–3 days).** Weekly Direction-diff proposal, metrics view.
_Done when:_ the first proposal is generated from real override data.

**P6 — Deferred.** Mobile client (same API, read-mostly plus capture), richer
retrieval (FTS5 first, embeddings only if FTS5 proves insufficient).

## 15. Metrics

Recorded from P1 onward, so the thesis is testable rather than asserted:

| metric                   | why it matters                           |
| ------------------------ | ---------------------------------------- |
| signals/week             | the load arriving                        |
| thoughts/week            | the load reaching me — must fall         |
| absorb rate by Direction | where coverage is working                |
| override rate            | where my judgement disagrees with policy |
| time-to-decision         | whether the brief is actually quicker    |
| sends without revert     | trust earned before widening autonomy    |

## 16. Risks

| risk                                   | mitigation                                                                                                                  |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Messaging bridge is unofficial         | Google Messages arrives via a self-hosted Matrix bridge; adapter isolated behind the contract, response mapping in one file |
| Employer policy on programmatic access | confirm before P1; if prohibited, that source stays observe-only via the client and email carries the load                  |
| Auto-reply to a sensitive sender       | `escalateOn` topics, sender allowlist, default `observe`, send off until P4                                                 |
| Classifier confidence theatre          | `confidenceMin` per Direction plus override rate; a Direction overridden >20% is disabled automatically                     |
| Attention cost returns as UI           | no counts, no badges, no push; the brief is a page I open, not a stream                                                     |
| Cost creep                             | cheap model for classify, larger only for drafting; dedupe before inference                                                 |
| Data loss (single file)                | nightly `sqlite3 .backup` to a local rotations directory, 14 days                                                           |
| TypeScript 7 is new                    | pin exact versions; if a dependency's types fail, drop to TS 5.9 for that build and record why                              |

## 17. Open decisions

1. **Model provider** — pinned per task (classify vs draft). Stop and let me choose.
2. **Teams transport** — Removed. The unofficial `teams-api` web-client bridge was
   deleted for third-party terms-of-use reasons; a supported integration would
   require Microsoft Graph with an authorized app registration.
3. **Email write capability** — Resolved: Gmail send and Outlook (Graph) draft-then-send.
4. **Remote authentication** — deferred to P6.

## Appendix A. Original build brief

Folded in from `TODO.md`. This is the wider product brief the plan grew out of. It is
a statement of intent, not a status: `STATUS.md` says what is built. Its connector list
names Microsoft Teams. That adapter was removed (section 17), and the project does not
support Teams.

### mind — build brief

#### What it is

A personal assistant for one person's working life. It reads the streams where work
already happens — mail, chat, calendar, issue trackers, repositories, documentation —
decides what actually needs that person, drafts the reply or the next step, and then gets
out of the way. It tells the person what their day looks like, in text and in audio, and
it answers questions about their own work with citations.

The person uses it from their editor and from their phone. Both see one mind, not two
copies of one.

#### Principles

- **Local-first.** The person's data lives on their own machine. The only thing leaving it
  is what is sent to a model provider they chose.
- **Drafts, not sends.** Nothing is sent, filed, or changed in a real system without an
  explicit human act, unless a policy the person wrote says otherwise. Correction, as the system's knowledge increases, so too should its confidence in answering or accepting information as knowledge meaning more signals are directly absorbed. Additionally, workflows such as development (hey can you pick up this jira to build xyz can be done more completely end-to-end with less direct involvement from me).
- **Traceable.** Every statement points at the item it came from. Every action lands in a
  journal that can be read as a timeline.
- **One person, many devices, one state.** Settings, queue, journal, and knowledge belong
  to the person, never to a client.
- **Fails small.** A lapsed sign-in, a down provider, or an unreachable server degrades one
  capability and says so in plain language; it does not take the rest with it.
- **Plain text where possible.** Policies, journal, notes, and exports are readable without
  a special tool.

---

### Foundations

These come first. Everything later depends on them, and none of the later features are
worth building on top of a missing foundation.

**1. Intake.** A connector contract every source implements: produce items with a source,
participants, a timestamp, a body, and thread identity; deduplicate repeats; normalise
formats. A source that is down or unconfigured contributes nothing and blocks nothing.

**2. Policies.** Rules the person writes, per sender, thread, or source, describing what
should happen to matching items — absorb silently, surface for attention, or draft a
response — with a confidence threshold and an escalation time. A catch-all policy covers
whatever no authored policy matches, with a sane default rather than a drop.

**3. Decisions.** Every item ends in one of three states: absorbed, needing attention, or
drafted. Escalation deadlines are derived from urgency and are visible; overdue items are
called out.

**4. The review queue and capture.** The editor shows drafts awaiting approval with their
full text, and a way to capture a thought in one keystroke.

**5. The journal.** An append-only record of everything mind did — absorbed, proposed,
sent, failed, rendered, policy changed — with the actor, the time, and enough detail to
explain it. Readable as a timeline and exportable as text.

**6. Settings, per person.** Brief time, voice and rate, which connectors are on,
notification choices, model provider. Written once and read by every client.
Notification choices include a configurable quiet period — a day-of-week and
time-of-day window (default Mon–Fri, 08:00–15:00, person's local time) outside
of which nothing is sent to notify the person, even though ingestion, matching,
and drafting keep running. This is distinct from asking for a notification
right now (an explicit, one-off act) — the quiet period only constrains the
system's own unprompted notifications.

**7. Retention and backup.** Item bodies are redacted after a window the person sets;
everything is backed up and restorable.

**8. A text brief.** A daily summary of what arrived, what was absorbed, what needs the
person today, and what is overdue.

**Done when:** a message from a configured source becomes an absorbed item, a surfaced item,
or a draft without intervention; the draft waits for approval; the event appears in the
journal; the daily brief is produced at the configured time.

---

#### 1. Real connectors

Working connections to the accounts the person actually uses.

- **Microsoft Teams** — read recent conversations and channel history, and keep reading so
  the knowledge base stays current; send a reply or a new message.
- **Outlook mail** — read the inbox, threads, and attachments; draft, then send a reply.
- **Gmail** — the same, for a Google account.
- **SMS / Google Messages** — read message threads; send a reply.
- **Calendar** — Google Calendar and plain iCal feeds; read upcoming events and create one.

Every connector, in all cases:

- is enabled per account from a client, without editing files by hand;
- backfills meaningful history on first connect, so the knowledge base starts useful;
- reports its own health — connected, expired, erroring — with the action to take;
- fails alone;
- respects retention and redaction;
- drafts by default; sending is a separate, explicit act.

**Done when:** with credentials configured, a new message in any connected account becomes
a decision within a few minutes, a draft can be sent from the review queue, and
disconnecting one account leaves the others running.

#### 2. Android app

The phone is a first-class client, not a viewer.

- Capture a thought in one gesture, with or without dictation.
- Read the brief and play its audio version.
- Read a draft, edit it, send it, or discard it.
- Ask for work and watch it progress to a result.
- The journal as a timeline, filterable by kind and time.
- Settings: brief time, voice, connectors, notifications.
- Pair with the editor by scanning a code; see and revoke devices from either side.
- Offline behaviour that is honest: the last brief and journal remain readable, captures
  queue, and stale data is labelled as stale.

**Done when:** a phone is paired from the editor in under a minute, and capture, brief,
review, and ask all work without the editor open.

#### 3. Documentation and knowledge crawlers

- **Confluence** — crawl the spaces the person can see, keep up with edits, and index
  pages, attachments, and comments.
- The same contract admits further sources later without restructuring.
- Honour access: nothing from a page the person cannot open may surface anywhere.
- Skip unchanged pages; remove material that disappeared or that the person asks to forget.
- Recognise the reusable "how we do this here" notes — runbooks, checklists, decision
  records — and make them findable as such.

**Done when:** "how do we rotate the production database credentials" returns the current
runbook with a link to the page it came from.

#### 4. Development workflow

Cover the tools a working engineer checks every day.

- **Jira** — issues assigned to me or mentioning me, blocked work, stale items; read an
  issue and its comments; draft a comment or a status update.
- **Git — GitHub, GitLab, Bitbucket** — pull requests waiting on my review, comments on my
  changes, failing checks on my branches, merge conflicts, stale review requests.
- **CI — Jenkins and GitHub Actions** — failures on my branches, flaky runs, and a short
  explanation of why a run failed with a link to the log.
- **Code review** — review a change against the repository's own conventions and its past
  review comments, pointing at the specific line and rule.
- **"How do I do X here"** — answer from docs, past pull requests, chat, and tickets, with
  sources.

**Done when:** a failed build or a review request on my work appears as an item needing
attention within minutes with a drafted next step, and a how-to question about a repository
gets an answer that cites where it came from.

#### 5. Several clients, one person

- Pair a device by scanning a code shown in the editor. Each device has its own credential.
- Choose what each device may do — read, capture, send, render, change settings — and
  default a new phone to the least it needs. Revoke or rotate a device on its own,
  effective immediately.
- Settings, queue, brief, journal, and knowledge belong to the person, not the device: a
  change on the phone appears in the editor and the other way round.
- One server owns that state. No client keeps a private copy of anything shared.

**Done when:** I change the brief time on the phone and the editor shows it; I revoke the
phone from the editor and the phone is locked out on its next call; both clients tell the
same story in the same order.

#### 6. Morning briefing

- A text brief at the time I choose: what arrived, what was absorbed without me, what needs
  me today, what is overdue, and the plan for the day.
- The same brief as audio, in a voice I picked, playable on the phone and in the editor and
  downloadable.
- Audio states its length and when it was rendered. New material marks it out of date, and
  re-rendering is one action.
- Voice, rate, delivery time, and length are shared settings, so every client agrees.
- Notify when it is ready; a missed brief is still waiting when I open a client.

**Done when:** I set a time, get both versions at that time, and a brief rendered before an
overnight arrival is clearly marked stale.

#### 7. Knowledge base

The memory that makes sections 1, 3, and 4 worth having.

- A durable, searchable record of ingested conversations, documents, tickets, and code.
- Natural-language questions from either client, answered with citations to the exact
  items and dates. No answer without a source.
- Summaries: what happened in this thread, this project, or this person's week.
- Record who knows about a topic, based on who actually discussed or changed it.
- Freshness: new material searchable within minutes; edits supersede old statements.
- Forget on request: removing a source removes it from retrieval and from answers, and the
  removal is journalled.

**Done when:** a question about last month's decisions gets an answer pointing at the
messages, pages, or commits behind it, and forgetting a source makes it unretrievable.

#### 8. Guidance and requests

Let me ask for work instead of only receiving it.

- Ask for something from any client. It becomes a request in a queue that the machine able
  to do the work picks up, and the result returns to the client that asked.
- Requests show their state honestly — waiting, running, done, failed, cancelled — and
  nothing is reported done unless the worker that did it said so.
- Results are journalled and, where they produce writing, arrive as a draft in the review
  queue rather than being sent.
- A request can name the policy or thread it concerns, so the result lands in the right
  place.

**Done when:** I ask my phone for a reply to a thread, watch it move from waiting to done,
and find the draft waiting for approval in the editor.

#### 9. Learning and control

- Proposals come with evidence and a reason: this policy was overridden four times out of
  ten, here is the change that would fix it.
- Accepting a proposal is an edit I make; nothing is applied silently, and the edit is
  journalled.
- A policy overridden too often is switched off automatically, with a warning first and a
  one-click restore.
- I choose the model provider — local or hosted — per person, can change it without a
  restart, and can see which model produced a given item or draft.
- One view shows connector health, the request queue, the last brief, storage use, and
  recent failures, each with the action to take.

**Done when:** I can see why mind suggested narrowing a policy, accept it, and watch the
next week's decisions follow the new rule.

#### 10. Running it

- A demo or replay world with seeded people and history, runnable beside the real one, so
  the product can be shown and tested without touching personal data.
- Retention, redaction, and backup cover everything new: knowledge base, journal, audio.
- Exports that a person can read and keep without mind installed.## 11. Multiple accounts (implemented)

**Status:** shipped for Gmail, Google Calendar, Outlook, GitHub, and the Google
Messages bridge. `LIVE.md` §1 documents the `accounts:` config shape. The rest of
this section is the design the implementation followed.

One person, several accounts per source: a work and a personal Google account, two
mailboxes at the same provider. Every connector today reads exactly one account —
`google:` holds a single refresh token, `googleAccessToken` caches a single token, and
Gmail calls `/users/me/`, so the mailbox is whoever owns the refresh token.

Not to be confused with multi-user (`DIRECTION.md` §2.1): every account here belongs to
the same person, so the per-operator metric is unaffected.

What already works, without any of this:

- A second account's calendar, if it is shared with the first (an extra calendar id in
  `calendar.sources`) or exposed as a private iCal URL (read-only).
- `operator.addresses` already lists every address I own, across domains.

What has to change:

- **Credentials.** `google.accounts` as a list of `{ label, refreshToken }`, with the flat
  `google:` block still meaning one account, labelled `default`. One OAuth client can
  hold refresh tokens for several accounts.
- **Token cache.** One slot per account. A single module-level token would silently hand
  a second account the first account's access token.
- **Gmail.** One adapter per account, each with its own `From:` address, and each signal
  tagged with its account so a draft is answered from the mailbox that received it.
  `selfAddress` is currently `operatorAddresses()[0]`, which is the first address in the
  list, not the address that was written to.
- **Calendar.** An optional `account` on every source, and `writeTo` resolving to an
  _(account, calendar id)_ pair rather than a bare calendar id.
- **Duplicates.** A message delivered to two mailboxes has two provider ids, so one
  conversation becomes two items. Deduplicate on the `Message-ID` header, which is the
  same in both copies — the same class of problem as the calendar merge key.
- **Outlook** takes the same shape, so the contract has to be per source, not per Google.

**Done when:** with two accounts configured, each item says which account it came from, a
reply is sent from the mailbox that received it, a conversation present in both is one
item, and disconnecting one account leaves the other running.

---

#### Order of work

1. Foundations, plus the demo world — nothing later can be tested without them.
2. Connectors and the knowledge base (1, 3, 7) — then multiple accounts (11), once one
   account per source works end to end.
3. Development workflow (4).
4. Multi-client access and shared state (5).
5. Brief in text and audio (6), then the phone app (2).
6. Requests (8), then learning and control (9).
7. Operations (10) throughout, not at the end.

#### Definition of done

- Every capability above is covered by tests that run in CI without a person clicking
  anything.
- No credentials, tokens, or personal content are committed anywhere.
- Clients stay usable when a connector, the model provider, or the server is unavailable,
  and say so in plain language.
- The documentation describes each capability from the person's point of view, not the
  code's.

#### Out of scope

Multi-tenant or team-wide deployment, autonomous sends without approval, and platforms
beyond the editor and the phone. Several accounts belonging to the same person is not
multi-tenancy — that is section 11.

## Appendix B. Early operator notes

Folded in from `todo`, the operator's first list of UI wishes, kept as written. Anything
still wanted should become a GitHub Issue. This is not a task list.

1. 'Signals' should allow custom date / time filters. ie. last hour, last 4 hours
2. clicking on a 'Signal' should bring up a screen / tab with relevant information including possible actions.
3. is ollama used yet? It should be used to analyze my actions and build learnings.
4. the ui seems monotone, add a touch of color, ui should be interactive (colors change on hover, alternating rows in tables have different colors and darken / lighten on hover), responsive and follow UI / UX best practices

5. are github signals live? I just approved a PR and am expecting a signal.
6. when a background job is refreshing, I would like the icon to pulsate blue. when it successfully completes, it can be green, if there is an error, red, warnings, yellow.

7. I should be able to edit fields inline. I should not need an explicit 'Edit' button. Same goes for 'Toggle', instead, make it a toggle button, use the Monaco editor for text areas, support syntax highlighting when possible (prompts are expected to be in Markdown).
8. the journal should be a place for me to append-only notes with a date / timestamp.
9. the colors can make text difficult to read - 'Approve & send' white on light green. the 'Discard' button does not look great. are these following UI / UX best practices?

10. would it be a good idea to be able to group multiple signals together? Perhaps they are related. The inverse should be true, I should be able to ungroup signals that were either grouped manually or automatically by AI. Will AI group signals? Will this be a part of the dedupe process or where will this fit?
