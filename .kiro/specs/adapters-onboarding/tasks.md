# Tasks — adapters and onboarding

- [x] 1. Gmail, Outlook (Graph), Calendar, and Matrix adapters implemented (unverified against live accounts)
- [x] 2. Missing credentials degrade to "not configured"
- [x] 3. Contract test run over every adapter, including 401, 429, 5xx, revoked token (done: `packages/adapters/src/contract`, run over gmail, outlook, calendar, gmessages, github, jira, and a pack; missing credentials, 401, revoked token, 429 with Retry-After, 5xx, stop, send capability)
- [x] 4. `/health` reports `not configured | observe | ok | failing` with last success time (done: every adapter reports `state`, `lastSuccessAt`, and `reason` through `describe()`; built-in adapters report `not configured`, `ok`, or `failing`, and only packs report `observe`, because a built-in adapter cannot see which Directions are observe-only. `health-route.test.ts`)
- [ ] 5. Per-adapter onboarding doc: OAuth client setup, exact scopes, verify, revoke (partial: LIVE.md covers Gmail scope and setup; no per-adapter doc with verify and revoke steps)
- [x] 6. Backoff with jitter and one operator message per window on failure (done: `packages/adapters/src/poller.ts`, shared by the built-in adapters: backoff with jitter, capped at 30 minutes, at least the `Retry-After`, one log line per backoff window)
- [ ] 7. Live-account verification per adapter, in observe first (issue: "Verify each adapter against a live account") (open: needs live accounts)
- [ ] 8. Scopes confirmed against current provider docs and listed in README (open: needs a human check against provider docs)
- [ ] 9. Request send scopes only after verification; document the upgrade step (open: depends on live verification)
