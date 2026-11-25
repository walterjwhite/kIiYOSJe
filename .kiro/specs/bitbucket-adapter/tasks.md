# Tasks — Bitbucket adapter

Status: spec drafted, not built. Start after the Jira adapter has run against a live site, so
the pattern is proven once before it is copied.

- [ ] 1. Check Atlassian's current Bitbucket Cloud docs for each "verify" item; record page and date.
- [ ] 2. `mapper.ts` (pure) and tests.
- [ ] 3. `client.ts`: auth, pull request queries, build statuses, `Retry-After`.
- [ ] 4. `adapter.ts`: poll, backoff, "not configured"; contract test with a fake client.
- [ ] 5. Register; credentials and docs; `DISCLOSURES.md`; `STATUS.md` says unverified.
- [ ] 6. Run against the operator's own workspace; update the spec with what differed.
