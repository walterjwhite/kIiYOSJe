# Tasks — resolve signals when their pull request or issue closes

- [x] 1. `githubKey()` with tests for adapter signals, PR and issue notification Message-IDs, and signals with no key
- [x] 2. `resolve` rules in the Direction schema and loader; a Direction without it is unchanged
- [x] 3. GitHub `githubStates()`: PR open, closed, merged; issue open, closed; unreadable; at most 50 per poll; honours `Retry-After`
- [x] 4. Gmail `trash()` and `untrash()`, `canTrash: true`; no new scope
- [x] 5. `decideResolution()`: autonomy bounds and the six gates, each named when it fails
- [x] 6. Server tick: candidates, states, decisions, one `actions` and one `events` row each, intent before the call
- [x] 7. Queue: "Move to Trash" for proposals, "Restore" after a move, in the Digest
- [x] 8. Sample Directions: `resolve` on `work/github-prs.yaml`; new `work/github-notifications.yaml` at `observe`
- [x] 8a. Settings "Sending": "Let Directions send replies on their own" and "Allow moving mail to Trash", off by default, env wins when set, master token only, confirm on enable, event on change (approved by the operator)
- [x] 9. Docs: README (the settings, `MIND_MAILBOX_WRITE_ENABLED`, the rule), `LIVE.md`, `.env.example`, `privacy-data.md`, CHANGELOG
- [x] 11. `on_absorb` (issue #16): schema value, `absorbRuleFor`, absorb pass without a GitHub adapter, no reply drafted for the Direction, migration 0019 `directions.resolve_rules`, sample `work/promotions.yaml`, README, CHANGELOG, DIRECTION.md §2
- [x] 9a. `security.md` (policy steering): add the Trash write to the assets and threat tables. Protected path; listed in `.kiro/specs/steering-updates/README.md`, not applied
- [ ] 10. Live check against a real PR, a real issue, and their notification emails (manual, unverified until run)
