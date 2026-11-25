# Tasks — Jira adapter

Status: phase 1 (read-only) is built and unit-tested with a fake client. It has not run
against a real Jira site, so every endpoint shape below is unverified. Phase 2 is not built.

- [ ] 1. Check Atlassian's current documentation for each "verify" item; record the page,
      the date, and the answers in `requirements.md`.
- [x] 2. `adf.ts` with tests (pure).
- [x] 3. `mapper.ts` with tests (pure).
- [x] 4. `client.ts`: Basic auth with the operator's API token, JQL search, comments,
      `Retry-After`, https-only site. No test calls it.
- [x] 5. `adapter.ts`: poll loop, relative window, backoff, "not configured"; tests with a fake reader.
- [x] 6. Registered in `registerDefaultAdapters`; credentials under `jira:` (`site`, `email`,
      `token`) or `JIRA_SITE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN`; `MIND_JIRA_POLL_MS`.
- [x] 7. `DISCLOSURES.md` entry; `STATUS.md` says unverified (see DISCLOSURES).
- [ ] 8. Run against a live site (operator's own); update this spec with what differed.
      Check in particular: the search endpoint, `currentUser()` JQL, ADF samples, rate limits.
- [ ] 9. Phase 2, after 8: comment posting behind its own switch and the send gates.
- [x] 10. Bitbucket and Jenkins specs written (`bitbucket-adapter`, `jenkins-adapter`). Both are external adapter packs, not built in.
- [ ] 11. A `/health` line for the Jira adapter showing its site name (host only).
