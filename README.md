# mind

A local attention manager: it ingests signals from your accounts, matches
them against Directions you write, drafts or sends replies, and surfaces
only what needs your judgement. See [PLAN.md](PLAN.md) for the design,
[STATUS.md](STATUS.md) for what's actually implemented and verified,
[DIRECTION.md](DIRECTION.md) for what the project is betting on,
[LIVE.md](LIVE.md) for running it against your own accounts, and
[references.md](references.md) for prior art and where each idea came from.

Everything runs on your machine. The server is the one source of truth;
the VS Code extension is the only client right now.

## Requirements

- Node.js ≥ 24
- [Ollama](https://ollama.com) running locally (default AI provider, free,
  no API key) — or an OpenAI/Anthropic/Google/Copilot API key, any
  OpenAI-compatible endpoint, or the Kiro/Copilot CLI over ACP

- Optional: [Piper](https://github.com/OHF-Voices/piper1-gpl) for the spoken
  daily summary (`pip install piper-tts`). Without it everything else works and
  the Audio button explains what is missing. See
  [Audio summary](#audio-summary-piper).

Sources are optional and additive: Gmail, Outlook, Google Calendar, GitHub pull
requests, and SMS via a self-hosted Google Messages bridge. Each one
stays idle until its credentials exist, and each can hold several accounts
belonging to the same person — a signal records which account it came from,
and a reply leaves from that account. [LIVE.md](LIVE.md) has the setup
and the order to add them in.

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

- **Queue** — two columns. Left: your **Goals** (Thoughts you are focusing
  on); drag an item onto one to link it, and new items are linked
  automatically when the model is confident enough (Settings). Right:
  everything awaiting action that is not linked to a goal. The **Transcript**
  and **Audio** buttons give the day's summary as text and as speech
  (rendered locally with Piper). Items are drafted replies and surfaced
  signals nobody has acknowledged. Each item says when it needs you and why
  (some can wait), and offers the actions that fit it. Drag to reorder;
  **Details** opens the conversation, thought, and history; **Regenerate with a
  note** steers one reply without making the note a rule. Approving a drafted
  reply here is the only place a send is authorized. Clicking a goal opens its
  panel: **Details**, **Signals**, and **Charter** — a bounded exchange of at
  most three questions that drafts a Direction at `autonomy: observe` for you
  to preview, accept or abandon.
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
  the learning loop works out from what you approved and discarded (it runs once
  a night, 00:00 to 04:00 by default), and the reclassification log.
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
  one, or changing its permissions, takes effect on its next request. The Android client lives in [`android/`](android/);
  CI builds its debug APK and uploads it as an `android-debug-apk` artifact.
- **Settings** — which signal fields are shown, automatic goal linking (on or
  off, and the minimum confidence), and the audio summary's voice, speed,
  tone and Piper command.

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

## Demo data

To try it without connecting real accounts:

```bash
npm run demo:seed     # generates synthetic signals and runs them through the real pipeline
npm run demo:serve    # starts the server against the demo database
npm run demo:summary  # prints what happened
npm run demo:reset    # wipes the demo database
```

See `packages/demo-data/README.md` for details.

## Configuration

Everything lives under `~/.config/kIiYOSJe/mind` (mode 600) and
`~/.data/kIiYOSJe/mind`. `MIND_CONFIG_DIR` and `MIND_DATA_DIR` relocate those
directories; `MIND_DB_PATH` relocates the database alone, which is how
`demo:serve` points the server at `demo.db`. `MIND_ADAPTERS=none` registers no
live source, which is how `demo:serve` keeps real mail and calendar events out
of the demo database; the server applies the same lock whenever `MIND_DB_PATH`
names `demo.db`.

- `config/ai.yml` — provider, models, base URL, API key, and optionally `contextTokens` (see [Long messages](#long-messages))
- `config/credentials.yml` — Google, Outlook, GitHub, and Google Messages
  bridge credentials, one or more accounts per source (mode 600, never
  committed)
- `config/notifications.yml` — notification quiet period
- `config/display.yml` — which signal fields the extension shows
- `config/decision.yml` — `confidenceMargin` (0 to 0.2, default 0.05, added to every Direction's threshold) and `injectionModelCheck` (default true: the classify call also asks the model whether a message tries to instruct mind, and a flagged message is held). Also in Settings, Model calls
- `config/meetings.yml` — when a meeting appears in the Digest: `startTime` and `endTime` (your working day, 24-hour `HH:MM`, defaults `09:00` and `17:00`), `earlyMinutes` (default 60: a meeting starting before your day begins or within this long after it is prepared at the end of the previous working day), `imminentMinutes` (default 120), and `enabled`. Also in Settings, Triage
- `config/autolink.yml` — automatic goal linking: `enabled`, `threshold`
- `config/learning.yml` — the nightly window for the learning loop: `windowStart`, `windowEnd` (24-hour `HH:MM`, local time; default `00:00` to `04:00`), and `reproposeAfterDays` (1 to 365, default 30: how long an accepted or rejected suggestion keeps an identical one from coming back). Also in Settings
- `config/audio.yml` — voice, speed, tone, speaker, Piper command, voice download
- `config/sending.yml` — the Sending switches in Settings: `sendEnabled` (Directions at `autonomy: send` may send on their own) and `mailboxWriteEnabled` (mind may move mail to Trash). Both off by default; `MIND_SEND_ENABLED` and `MIND_MAILBOX_WRITE_ENABLED`, when set to `true` or `false`, win and lock the switch
- `config/directions/` — your Directions (see above)
- `config/token` — API bearer token
- `config/paused` — send kill-switch flag
- `data/mind.db` — database; `data/demo.db` — demo database
- `data/backups/`, `data/snapshots/` — rotating copies and named archives
- `data/voices/` — downloaded Piper voices; `data/audio/` — the rendered
  summary (`summary.wav`) and the text it was made from

Environment overrides: `MIND_AI_PROVIDER`, `MIND_AI_API_KEY`, `MIND_AI_BASE_URL`,
`MIND_CLASSIFY_MODEL`, `MIND_DRAFT_MODEL`, `MIND_CONTEXT_TOKENS`, `MIND_RETENTION_DAYS`,
`MIND_SEND_ENABLED`, `MIND_MAILBOX_WRITE_ENABLED`, `MIND_LOG_LEVEL`, `MIND_DIRECTIONS_DIR`, `MIND_DB_PATH`,
`MIND_ADAPTERS` (set it to `none` to start no live source), `MIND_LEARNINGS_DIR`,
`MIND_CONFIG_DIR`, `MIND_DATA_DIR`, `MIND_TEST_TOKEN` (honored only under the test runner),
`MIND_ALLOWED_HOSTS` and `MIND_ALLOWED_ORIGINS` (below).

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

**Sending.** A send is claimed and recorded before the provider is called, so a double click
or a retried request sends once. If mind stops mid-send, the next start marks that reply
failed with an `action.send_interrupted` event; check your Sent folder before writing it
again. An approval is for the text you were shown: if the draft was edited or steered since,
the server refuses it and you approve the current text.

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

`GET /health`, `GET /brief`, `GET|POST /thoughts`, `PATCH /thoughts/:id`,
`GET /directions`, `PUT /directions/:id`, `GET /actions`, `PATCH /actions/:id`,
`POST /actions/:id/send`, `POST /actions/:id/discard`, `POST /signals`,
`GET /signals`, `PATCH /signals/:id`, `GET /signals/:id/explain`,
`POST /signals/:id/undo`, `POST /directions/preview`, `GET /metrics`,
`GET /metrics/signals`, `GET /metrics/coverage`,
`GET /proposals`, `GET /proposals/:id`, `POST /proposals/run`, `GET /stream/events`
(`?kindsOnly=1` for kinds only), `GET /events?exclude=<prefix>`, `POST /admin/pause`,
`POST /admin/resume`, `GET /admin/status`, `GET /admin/ai-config`,
`PUT /admin/ai-config`, `GET /admin/notifications`,
`PUT /admin/notifications`, `GET /events`, `GET /queue`, `PUT /queue/order`,
`PUT /queue/plan`, `GET /queue/:id`, `PUT|DELETE /signals/:id/thought`
(link a signal to a thought or goal, or unlink it),
`GET|PUT /admin/display`, `GET|PUT /admin/autolink`, `GET|PUT /admin/audio`,
`GET /summary` (the transcript), `POST /summary/audio` (render it with Piper),
`GET /summary/audio` (the WAV). `POST /thoughts` accepts `"state": "goal"` to
create a goal. Goal charters: `GET|POST /thoughts/:id/charters`,
`GET /thoughts/:id/charters/:charterId`, and `POST .../ask`, `.../turns`,
`.../propose`, `.../accept`, `.../abandon`; steering one reply is
`POST /actions/:id/steer`.

`GET /stream/signals` and `GET /stream/events` are Server-Sent Events for other local
programs (read-only, same bearer token, resume with `Last-Event-ID`, `?since=<ISO>`,
`?omitBody=1`). The first consumer is a separate extension, Mind Knowledge, which keeps its own
searchable copy of your signals with local embeddings and an `@knowledge` chat. It is a different
product in a different repository and is not part of this entry. It receives full message bodies
over this stream, stores them on your machine, and in chat sends retrieved excerpts to whichever
chat model you pick there. Nothing in mind reads from it yet
(`.kiro/specs/knowledge-base/tasks.md`).

`POST /signals` returns the full ingest result — `disposition`, `signalId`,
`thoughtId`, `actionId`, and `reason` — so a caller can follow the ids without
re-querying by adapter and external id.

## Tests

```bash
npm test
```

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
```

The report gives surface recall, surface precision, false-absorb rate, direction
accuracy, gate violations (must be 0), and signals per Thought. Fixtures marked
`known` are documented gaps and are listed apart, not counted. The recorded run
checks the pipeline's plumbing and its rules. It says nothing about model quality
until a `--live` run is attached to a change. Fixtures live in
`packages/pipeline/eval/`.

**Fixtures from your own misclassifications.** Each time you pull a signal out of the
Digest with "Move to Queue", the nightly and idle learning run writes a candidate fixture
for it to `eval-candidates.json` in the data directory (mode 600). The configured model
rewrites the message as an invented one first, and the sender is replaced, so no real name,
address, or number is kept; with no model, no candidate is made. Review the file and copy the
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
