---

## inclusion: auto

# Structure

```
packages/core       schema, config, credentials, logger, typed HTTP helpers
packages/pipeline   dedupe → normalize → match → classify → decide → record; charter elicitation
                    eval/ holds labelled fixtures and eval Directions (data only);
                    src/eval/ holds the runner
packages/adapters   gmail, outlook (Graph), gmessages (Matrix), calendar
packages/server     Hono app, routes, auth, startup
packages/cli        `mind` client for the local API
packages/demo-data  synthetic personas replayed through the real pipeline
extension           VS Code client: Queue, Thoughts, Signals, Journal, goal charter panel, webviews
directions          operator-authored YAML (source of truth), hot-reloaded
learnings           operator-authored Markdown notes added to classify and draft prompts
mockup              standalone HTML/JS design prototype, no build step
scripts             repo checks with no build step (check-licenses.mjs)
```

## Layering rules

- The pipeline is the only place decisions happen. Adapters never decide, the API
  never decides, the extension never decides.
- Adapters implement one contract (`start`/`stop`/optional `send`) and are
  in-process modules. A broken source logs "not configured" and returns; it must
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
- The token is read from `~/.config/kIiYOSJe/mind/token`; the extension never
  asks for or stores provider credentials itself.
