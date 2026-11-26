# Tasks — operations

- [x] 1. Token and config created on first start, mode 600; server binds 127.0.0.1
- [x] 2. Backup module and retention module exist with tests
- [x] 3. Startup refuses group/world-readable token and credentials (done: `secret-files.ts` refuses to start when the token, `credentials.yml`, or `ai.yml` is readable by group or others, with the `chmod 600` in the message; `mind doctor` shows the check)
- [x] 4. Pre-migration backup and refusal of a newer schema (done: `migration-safety.ts` refuses a database with a migration this build does not know, and copies a database that holds data to `backups/pre-migration-*.db` (mode 600) before a pending migration; nothing is migrated if the copy fails. `migration-safety.test.ts`)
- [ ] 5. `mind restore` with schema check and safety copy (partial: packages/core/src/snapshot.ts restore keeps the displaced database, snapshot.test.ts; no schema check)
- [x] 6. `mind export` and `mind purge` (done: `mind export [file]` (every table, mode 600, without device token or pairing-code hashes) and `mind purge [--yes] [--all]`, refused while the server runs; `data-lifecycle.test.ts`)
- [ ] 7. `mind doctor` (partial: mind doctor in packages/cli/src/commands/local.ts checks token, database, provider and sources; no test)
- [x] 8. Graceful shutdown with WAL checkpoint (done: SIGINT and SIGTERM stop adapters and packs (5 s each at most), checkpoint the WAL, run PRAGMA optimize, close, and exit 0; checked by hand against the built server)
- [ ] 9. Clean-checkout quickstart exercised in CI (open: no quickstart CI job verified)
- [ ] 10. Uninstall and revoke docs listing every written path (open: not verified)
- [ ] 11. macOS and Windows CI and a supported-platforms statement (open: needs macOS and Windows CI runs)
