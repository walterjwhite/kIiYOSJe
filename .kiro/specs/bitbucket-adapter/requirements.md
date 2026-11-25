# Requirements — Bitbucket adapter

> **Brief for an external pack (2026-11-25).** This is no longer a built-in adapter. Read "adapter"
> below as "the adapter pack": a separate program run through mind's adapter-pack contract
> (`packages/adapters/PACKS.md`). Where this file names `packages/adapters/src/...` files, the pack
> has its own layout; the behavior it asks for still applies.

Status: draft for review. Nothing is built. API details are from memory and are marked
"verify"; they MUST be checked against Atlassian's current Bitbucket Cloud documentation
before implementation.

## Introduction

A read-only source for pull requests that are waiting on the operator, modelled on the
GitHub adapter (`packages/adapters/src/github`). Replies to reviewers stay in Bitbucket;
this source only brings the decision to the operator's attention. It posts nothing.

## Requirement 1 — Authorized, documented, own credentials

The six tests in `licensing.md` apply and SHALL be answered in `DISCLOSURES.md`:

1. Documented: Bitbucket Cloud REST API 2.0 (verify the current base path and the search
   or query parameters for pull requests).
2. Authorized: the official API with the operator's own credential. No scraped session.
3. Own credentials: the operator supplies their own token. Verify which method Atlassian
   currently supports for scripts (app passwords were being replaced by API tokens or
   OAuth consumers). Nothing is bundled or shared. Environment first, then
   `credentials.yml` (mode 600), section `bitbucket`.
4. Least scope: read access to repositories and pull requests only, listed in the docs.
5. Revocable: the operator revokes the credential at Atlassian; a missing or rejected one
   makes the adapter "not configured" without affecting other adapters.
6. Provider-email test: reading one's own pull requests with one's own token and honouring
   rate limits is a use the terms describe. Record the terms page checked and its date.

Bitbucket Data Center and Server are out of scope (different API and auth).

## Requirement 2 — What becomes a signal

One signal per (pull request, reason), reasons:

1. `review_requested`: the operator is a requested reviewer on an open PR.
2. `changes_requested`: a PR the operator authored has a reviewer asking for changes.
3. `build_failed`: a PR the operator authored has a failed build status (verify the
   statuses endpoint).
4. `assigned`: not offered unless Bitbucket has the concept (verify).

External ids are stable per (workspace, repository, number, reason). The thread id is
`workspace/repo#number`. The body carries `Reason:`, `Author:`, `Repository:`, `URL:`,
and an excerpt of the description, like the GitHub adapter, so a Direction can match it.

## Requirement 3 — Read-only and safe

1. `canSend` SHALL be false. It SHALL start in `observe`.
2. Pull request text is untrusted. Excerpts are size-limited, the injection guard runs as
   for mail, and fixtures are synthetic.
3. Polling is incremental with backoff, honours `Retry-After`, and a 401 or 403 makes the
   adapter idle with one log line per backoff window.
4. The adapter calls only `https://api.bitbucket.org` and the operator's configured
   workspace. `/health` shows its id, account label, state, and last success time.
5. Logs hold ids, counts, and durations. Never titles, bodies, or tokens.
6. The `pr-resolution` rule MAY later learn Bitbucket states (a closed PR resolves its
   signals); that is out of scope here.

## Not in this spec

Posting comments, approving, merging, or re-running builds.
