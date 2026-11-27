# Design — operations

## Paths

| Purpose                    | Default                                                                                       |
| -------------------------- | --------------------------------------------------------------------------------------------- |
| Config, token, credentials | `~/.config/kIiYOSJe/mind/` (override `MIND_CONFIG_DIR`)                                       |
| Database and status        | `~/.data/kIiYOSJe/mind/` (override `MIND_DATA_DIR`, `MIND_DB_PATH`)                           |
| Directions                 | `~/.config/kIiYOSJe/mind/directions/` or `MIND_DIRECTIONS_DIR`; repo `directions/` is samples |
| Backups                    | `<data>/backups/` (follows `MIND_DATA_DIR`); snapshots in `<data>/snapshots/`                 |

## Startup sequence

1. Check file modes of the token, `credentials.yml` and `ai.yml` (`secret-files.ts`). A Node
   version check is not built.
2. Open the database. `PRAGMA integrity_check` is not run anywhere yet, `mind doctor` included.
3. If migrations are pending: back up, apply, log versions.
4. If the schema is newer than known: exit with a clear message.
5. Start adapters (each isolated), then listen on `127.0.0.1:8787`.

## Backup

Use `better-sqlite3`'s `db.backup()` so the copy is consistent while the server
runs. The nightly copy (every 24 hours from start, 14 kept) is written straight to
`backups/mind-<date>.db`; the directory is mode 700, and writing a temp file with mode 600 and
renaming it is not built. The copy taken before a migration uses `VACUUM INTO` and is mode 600.

## Doctor output

One line per check: `ok`, `warn`, or `fail` with the fix. Exit non-zero on any
`fail`. Output is safe to paste into an issue.

## Windows and macOS

POSIX mode checks do not apply on Windows; the check logs a note and relies on
the per-user profile ACL. Supported platforms are stated in the README after CI
runs on them.
