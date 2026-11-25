# Requirements — Jenkins adapter

> **Brief for an external pack (2026-11-25).** This is no longer a built-in adapter. Read "adapter"
> below as "the adapter pack": a separate program run through mind's adapter-pack contract
> (`packages/adapters/PACKS.md`). Where this file names `packages/adapters/src/...` files, the pack
> has its own layout; the behavior it asks for still applies.

Status: draft for review. Nothing is built. API details are from memory and are marked
"verify"; check them against the operator's Jenkins version before implementation.

## Introduction

A read-only source for builds the operator cares about: a failed or unstable build of a job
the operator names becomes a signal, so a broken pipeline is seen without watching a
dashboard. Jenkins is self-hosted, so the base URL is the operator's own server. The adapter
reads only. It never triggers, aborts, or re-runs a build.

## Requirement 1 — Authorized, documented, own credentials

1. Documented: Jenkins' remote access API (`/api/json` on a job or build; verify the
   `tree` filter and the fields used).
2. Authorized: the operator's own user and API token (Jenkins generates these per user).
   No shared or bundled credential. Environment first, then `credentials.yml` (mode 600),
   section `jenkins`: `url`, `user`, `token`.
3. Least scope: a user with read-only access to the named jobs. The docs say so.
4. Revocable: revoking the token in Jenkins makes the adapter "not configured".
5. Self-hosted: the adapter SHALL call only the configured base URL. It SHALL require
   https unless the operator sets an explicit `allowInsecure` for a trusted local address,
   and it SHALL NOT follow redirects to another host.

## Requirement 2 — What becomes a signal

1. The operator lists the jobs to watch (full names, including folders) in config. The
   adapter SHALL NOT discover or read other jobs.
2. One signal per (job, build number) when the build's result is `FAILURE` or `UNSTABLE`.
   Reasons: `build_failed`, `build_unstable`. A later success of the same job SHALL be
   recorded as an event and does not create a signal.
3. External id `jenkins:<host>:<job>:<number>`; thread id `<job>`. The body carries
   `Reason:`, `Job:`, `Build:`, `Result:`, `URL:`, the duration, and the changeset authors'
   names (not addresses). Console output SHALL NOT be fetched: it is large and may hold
   secrets.

## Requirement 3 — Read-only and safe

1. `canSend` SHALL be false and the source SHALL start in `observe`.
2. Job names, commit messages, and any text from Jenkins are untrusted: size-limited, run
   through the injection guard, and fixtures are synthetic.
3. Polling is incremental (newest build number per job), with backoff. A 401 or 403 makes
   the adapter idle; a timeout is a warning with backoff, not an error stream.
4. `/health` shows the adapter's id, account label (the host name), state, and last
   success time. Logs hold ids, counts, and durations only.
5. Disclosures list the exact paths read and the permission needed.

## Not in this spec

Triggering builds, reading console logs, build artifacts, or any write.
