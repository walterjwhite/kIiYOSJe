# Tasks — Bitbucket adapter

Decision, 2026-11-25: **Bitbucket is provided as an externally installed adapter pack, not built into
mind.** A pack is a separate program with an `adapter.json` manifest that mind runs after the operator
installs and enables it (`packages/adapters/PACKS.md`, spec `adapter-packs`). Nothing for Bitbucket is
added to `packages/adapters` and no dependency is added to this repo. The `requirements.md` here is
kept as the brief for whoever writes the pack: what to read, what never to do (this source posts
nothing), and what to verify against the provider's current documentation.

What mind guarantees to a pack is in `adapter-packs`: its own folder and a scrubbed environment, its
own credentials as `MIND_PACK_<KEY>`, no database access, sending off until the operator allows it.
What mind cannot guarantee: where a pack sends what it reads. The operator reviews the pack's code.

The tasks below are the pack author's checklist. None is done in this repo.

- [ ] 1. Check Atlassian's current Bitbucket Cloud docs for each "verify" item; record page and date.
- [ ] 2. `mapper.ts` (pure) and tests.
- [ ] 3. `client.ts`: auth, pull request queries, build statuses, `Retry-After`.
- [ ] 4. the pack's program: poll, backoff, "not configured"; contract test with a fake client.
- [ ] 5. Manifest (`adapter.json`: id, name, version, publisher, license, hosts, no `send`), credentials section, README. Not registered in mind: the operator installs it from a folder.
- [ ] 6. Run against the operator's own workspace; update the spec with what differed.
