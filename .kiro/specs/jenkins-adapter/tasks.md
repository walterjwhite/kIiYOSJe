# Tasks — Jenkins adapter

Status: spec drafted, not built. Start after the Jira adapter has run against a live site.

- [ ] 1. Check the operator's Jenkins version for each "verify" item; record the answers.
- [ ] 2. `mapper.ts` (pure) and tests.
- [ ] 3. `client.ts`: https-only base URL, no cross-host redirects, `tree`-limited reads.
- [ ] 4. `adapter.ts`: watched jobs, newest build per job, backoff, "not configured"; contract test.
- [ ] 5. Register; credentials and docs; `DISCLOSURES.md`; `STATUS.md` says unverified.
- [ ] 6. Run against the operator's own server; update the spec with what differed.
