# Requirements — Jira adapter

Status: phase 1 (read-only) is built and tested against a fake client only. Phase 2 (comments)
is not built. The Jira API details below are from
memory and MUST be checked against Atlassian's current documentation before
implementation; each is marked "verify".

## Introduction

A Jira ticket with vague requirements is the case that motivated `clarifications`.
Without a Jira source, such a ticket reaches mind only if Jira emails it. This adapter
reads the operator's own Jira Cloud site and turns tickets that are waiting on the
operator into signals, so they are matched, linked to goals, and surfaced like any
other. Posting a comment, so open questions can go back to the ticket, is a second
phase behind its own switch.

Jira is a source for attention, not a task manager. Commitments are captured and
linked, not worked (product non-goals).

## Requirement 1 — Authorized, documented, own credentials

All six tests in `licensing.md` apply and SHALL be answered in `DISCLOSURES.md` before
release:

1. Documented: Jira Cloud REST API v3 (verify the current search endpoint; the older
   `GET /rest/api/3/search` was being replaced by a JQL-only search).
2. Authorized: the official REST API with the operator's own token. No scraped browser
   session, no cookies.
3. Own credentials: the operator supplies the site URL and either an Atlassian API
   token with their account email, or an OAuth 2.0 (3LO) app they register (verify
   which the operator's site allows). Nothing is bundled or shared.
4. Least scope: reading uses read scopes only (for OAuth, `read:jira-work`; verify).
   Posting comments needs `write:jira-work` and SHALL be a separate, later credential.
5. Revocable: the operator revokes the token at Atlassian; a missing or rejected token
   makes the adapter "not configured" and does not affect other adapters.
6. Provider-email test: reading one's own tickets with one's own token and honouring
   rate limits is a use the provider's terms describe. The spec records the terms page
   checked and its date at implementation.

Jira Data Center and Server are out of scope for v1 (different auth and base URL).

## Requirement 2 — What becomes a signal

The adapter SHALL emit one signal per (issue, reason, trigger), where the reason is:

1. `assigned`: the issue is assigned to the operator and was updated in the window.
2. `commented`: a new comment by someone else on an issue the operator reported or is
   assigned.
3. `reporter_update`: the status of an issue the operator reported changed.

Each signal carries the issue key as its thread id, the site and key in `externalId`
(stable across polls), the summary as the subject, and a plain-text rendering of the
latest description or comment as the body. Mentions are out of scope for v1 because
JQL cannot select them reliably (verify).

## Requirement 3 — Read-only by default, observe first

1. `canSend` SHALL be false in v1. A new Jira source SHALL start in `observe`:
   ingest, classify, record, write nothing.
2. A later phase MAY add `send` as "post a comment on the issue", with a separate
   `sending.json` switch (default off) and the same gate conjunction as any send:
   adapter capability, `autonomy: send`, `MIND_SEND_ENABLED=true`, no pause flag,
   non-empty body. A human approval in the Queue is the only place a send is
   authorized.
3. Comments posted by the adapter SHALL be idempotent, recorded before the provider
   call, and SHALL NOT mention or notify anyone the operator did not name.

## Requirement 4 — Untrusted content

1. Issue text is untrusted. Jira's rich text (Atlassian Document Format) SHALL be
   converted to plain text by a pure, tested function that drops macros, embedded
   media, and links' hidden targets.
2. Bodies SHALL be size-limited, and the injection guard SHALL run as for mail.
3. Fixtures SHALL be synthetic. No real site, account, or ticket text in tests or docs.

## Requirement 5 — Polling and failure

1. Poll on an interval (default 5 minutes), incrementally by `updated`, with backoff.
2. Honour `Retry-After` and rate limits. A 401 or 403 sets the adapter to "not
   configured" with one log line per backoff window; other adapters continue.
3. `/health` SHALL show the adapter's id, account label (the site name, not an address
   or token), state, and last success time.
4. Logs hold ids, counts, durations, and adapter names. Never subjects, bodies, or
   tokens.

## Requirement 6 — Configuration and docs

1. Credentials are read from the environment first, then `credentials.yml` (mode 600).
   The site URL is configuration, the token is a credential.
2. Docs list the exact scopes, how to revoke, and the observe-first behaviour. Examples
   use fake values.
3. `privacy-data.md` and `STATUS.md` say the adapter is implemented but unverified until
   it has run against a live site.

## Out of scope: Bitbucket and Jenkins

Both fit the same pattern, a read-only "waiting on me" source modelled on the GitHub
adapter, and each needs its own spec:

- **Bitbucket (Cloud):** pull requests awaiting review, changes requested, failed
  builds on my PRs. Verify the current auth method (app passwords were being replaced
  by API tokens).
- **Jenkins:** failed or unstable builds of jobs the operator names. Self-hosted, so the
  base URL and a per-user API token are configuration; the adapter must reach only the
  host the operator configured.

Neither is started until Jira's adapter has run against a live site, so one pattern is
proven before it is copied.
