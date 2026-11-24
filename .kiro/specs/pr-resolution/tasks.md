# Tasks — resolve signals when their pull request or issue closes

- [ ] 1. `githubKey()` with tests for adapter signals, PR and issue notification Message-IDs, and signals with no key
- [ ] 2. `resolve` rules in the Direction schema and loader; a Direction without it is unchanged
- [ ] 3. GitHub `githubStates()`: PR open, closed, merged; issue open, closed; unreadable; at most 50 per poll; honours `Retry-After`
- [ ] 4. Gmail `trash()` and `untrash()`, `canTrash: true`; no new scope
- [ ] 5. `decideResolution()`: autonomy bounds and the six gates, each named when it fails
- [ ] 6. Server tick: candidates, states, decisions, one `actions` and one `events` row each, intent before the call
- [ ] 7. Queue: "Move to Trash" for proposals, "Restore from Trash" after a move
- [ ] 8. Sample Directions: `resolve` on `work/github-prs.yaml`; new `work/github-notifications.yaml` at `observe`
- [ ] 8a. Settings "Sending": "Allow sending replies" and "Allow moving mail to Trash", off by default, env wins when set, master token only, confirm on enable, event on change (needs approval: send gate)
- [ ] 9. Docs: README (the settings, `MIND_MAILBOX_WRITE_ENABLED`, the rule), `LIVE.md`, CHANGELOG, `security.md` threat row via `steering-updates`
- [ ] 10. Live check against a real PR, a real issue, and their notification emails (manual, unverified until run)
