# Tasks — adapters and onboarding

- [x] 1. Gmail, Outlook (Graph), Calendar, and Matrix adapters implemented (unverified against live accounts)
- [x] 2. Missing credentials degrade to "not configured"
- [ ] 3. Contract test run over every adapter, including 401, 429, 5xx, revoked token (open: no shared contract suite across adapters; per-adapter mapper tests only)
- [ ] 4. `/health` reports `not configured | observe | ok | failing` with last success time (partial: adapter packs report not configured, observe, failing with lastSuccessAt, packs/adapter.ts, manager.test.ts; built-in adapters and the /health route do not)
- [ ] 5. Per-adapter onboarding doc: OAuth client setup, exact scopes, verify, revoke (partial: LIVE.md covers Gmail scope and setup; no per-adapter doc with verify and revoke steps)
- [ ] 6. Backoff with jitter and one operator message per window on failure (partial: packs/adapter.ts has jittered backoff and one log line per window; built-in adapters not covered)
- [ ] 7. Live-account verification per adapter, in observe first (issue: "Verify each adapter against a live account") (open: needs live accounts)
- [ ] 8. Scopes confirmed against current provider docs and listed in README (open: needs a human check against provider docs)
- [ ] 9. Request send scopes only after verification; document the upgrade step (open: depends on live verification)
