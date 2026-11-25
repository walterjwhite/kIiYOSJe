# Tasks — adapter packs

Status: built and tested with fake packs and an example pack on Linux. The Windows behaviour
is tested with the platform passed in and has not run on a Windows machine. No real third-party
pack has run. Needs an issue with `human-approved-scope` before it merges.

- [x] 1. Decide the open questions in `design.md`: Node example, folder-only install, per-pack
      settings by file, and Linux, macOS, and Windows.
- [x] 2. `adapter-packs.ts` in core: manifest schema, id rules, `adapters.json`, paths; tests.
- [x] 3. `packs/protocol.ts`: zod schemas for protocol 1; tests for malformed, oversized and CRLF lines.
- [x] 4. `packs/process.ts`: spawn with a scrubbed environment, framing, timeouts, restart
      with backoff, rate limit; tests against a fake pack program.
- [x] 5. `packs/adapter.ts` and `registry.ts`: `PackAdapter`, enable and disable without a
      restart, `AdapterRegistry.unregister`; the send gate (`canSend` and the per-pack switch).
- [x] 6. Routes: `GET /adapters`, install, enable, disable, send switch, delete; path and
      symlink checks.
- [x] 7. `/health`: per-adapter state, last success, version, publisher.
- [x] 8. Extension: Settings "Adapters" section; install command with the manifest
      confirmation; enable, disable, send switch, remove.
- [x] 9. Docs: protocol reference, a fixture-only example pack, the honest-limits page
      (not a sandbox), `privacy-data.md`, `DISCLOSURES.md`, `CHANGELOG.md`. (`structure.md` is policy steering and was not touched.)
- [x] 10. A pack cannot set its own adapter id or fields; its text takes the normal injection check in `ingest`. (Purge: there is no `mind purge` command in the code yet, so nothing to extend.)
- [ ] 10a. A Windows run of the pack tests and the example pack, and a CI job on Windows (needs a change under `.github/`).
- [ ] 11. A live check with one real pack the operator trusts, with sends off.
