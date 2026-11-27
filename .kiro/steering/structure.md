---

## inclusion: auto

# Structure

```
packages/core       schema, config, credentials, settings files, devices, logger, typed HTTP helpers,
                    data lifecycle (export, purge), migration safety
packages/pipeline   dedupe → normalize → match → classify → decide → record; charter elicitation
                    eval/ holds labelled fixtures and eval Directions (data only);
                    src/eval/ holds the runner
packages/adapters   gmail, outlook (Graph), gmessages (Matrix), calendar, github, jira, google (shared
                    OAuth), packs (installed adapter packs, run as child processes), poller.ts (shared
                    polling and backoff), contract/ (the suite every adapter runs)
packages/server     Hono app, routes, auth, startup
packages/cli        `mind` command: a client for the local API, plus local operations (doctor,
                    export, purge, orphans, snapshots) that open the database directly
packages/demo-data  synthetic personas replayed through the real pipeline
extension           VS Code client: Queue, Digest, Signals, Directions, Learnings, Analytics, Journal,
                    Devices, Settings, goal and charter panels, webviews
android             Android client (Kotlin): Queue, approvals, pairing
directions          operator-authored YAML (source of truth), hot-reloaded
learnings           operator-authored Markdown notes added to classify and draft prompts
mockup              standalone HTML/JS design prototype, no build step
scripts             build scripts (build-server.sh, build-extension.sh), repo checks with no build step
                    (check-licenses.mjs, check-secrets.mjs, check-migrations.mjs, check-pr-scope.mjs)
```

## Layering rules

- The pipeline is the only place decisions happen. Adapters never decide, the API
  never decides, the extension never decides.
- Adapters implement one contract (`start`/`stop`/optional `send`) and the built-in ones are
  in-process modules. An adapter pack is a separate program the server runs as a child process. A broken source logs "not configured" and returns; it must
  never take the other sources down.
- Routes for the focus set and digest: `GET /goals`, `GET /digest`, and the settings
  routes `/admin/focus`, `/admin/triage`, `/admin/digest`.
- The server is the single source of truth. The extension holds no private copy
  of shared state.
- The operator's Direction YAML (`~/.config/kIiYOSJe/mind/directions/`, or
  `MIND_DIRECTIONS_DIR`) is authoritative over the `directions` table. The repo's
  `directions/` holds samples, loaded only by the demo. Accepting a
  learning-loop proposal returns the YAML edit to make by hand, because a reload
  would revert a DB-only change.
- One adapter per file group under `packages/adapters/src/<source>/`; mapping is
  pure and unit-tested, network access stays in `client.ts`/`adapter.ts`.
- Migrations live in `packages/core/migrations`; never edit an applied migration,
  add a new one.
- A goal charter produces a draft Direction at `autonomy: observe`. Accepting it
  opens the document for the operator to save; no code path writes
  `directions/` or enables a send from a charter.

## Extension rules

- Commands are prefixed `mind.`; every user-visible string says what it does.
- Webviews set a strict CSP with a per-render nonce and no remote resources.
- The token is read from `~/.config/kIiYOSJe/mind/token`. The extension never asks for or
  stores mail, chat, or calendar credentials. The model API key it asks for in
  **Configure AI Provider** goes straight to the server (`ai.yml`) and is not kept by the extension.
