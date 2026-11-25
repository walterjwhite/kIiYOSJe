# Design — Jira adapter

Status: draft for review.

## Layout (follows `structure.md`)

```
packages/adapters/src/jira/
  client.ts    network only: auth header, JQL search, issue comments, Retry-After
  adapter.ts   start/stop, poll loop, backoff, "not configured"
  mapper.ts    pure: issue + comment -> NewSignal; reason, externalId, threadId
  adf.ts       pure: Atlassian Document Format -> plain text
  mapper.test.ts, adf.test.ts, adapter.test.ts (fake client)
```

`mapper.ts` and `adf.ts` are pure and unit-tested. `client.ts` is the only file that
touches the network and is not called from tests.

## Polling

One query per reason, each limited to the window since the last cursor (verify JQL):

- assigned: `assignee = currentUser() AND updated >= "<cursor>"`
- commented: `(reporter = currentUser() OR assignee = currentUser()) AND updated >= "<cursor>"`
  then fetch comments newer than the cursor and keep those not authored by the operator
- reporter_update: `reporter = currentUser() AND updated >= "<cursor>"`, kept only when
  the status changed

The cursor is the newest `updated` seen, stored with the adapter state, not in message
content. The first poll looks back seven days.

## Signal shape

| Field | Value |
| --- | --- |
| `externalId` | `jira:<site>:<KEY>:<reason>:<comment id or updated stamp>` |
| `threadId` | the issue key, so a later comment by the operator and the auto-link share a thread |
| `sender` | the other person's display name and account id, no email unless Jira returns one |
| `subject` | the issue summary |
| `body` | plain text from `adf.ts`, with a `Reason:` line like the GitHub adapter so a Direction can match it |
| `kind` | `ticket` |

## Capabilities by phase

- Phase 1: `canSend: false`. Reads only. `observe`.
- Phase 2: `send(draft)` posts a comment with `POST /rest/api/3/issue/{key}/comment`
  and an ADF body built from the plain text (verify). It needs `write:jira-work`, a
  `sending.json` switch, and the standard send gates. The comment text is exactly the
  approved draft.

## Credentials

- `JIRA_SITE_URL` (config), `JIRA_EMAIL` and `JIRA_API_TOKEN` (credentials), or an OAuth
  client for 3LO. Environment first, then `credentials.yml`.
- Missing or rejected: log once, state `not configured`, return from `start()`.

## Tests

- ADF conversion: paragraphs, lists, code, mentions, links, macros (dropped), empty.
- Mapper: each reason, stable `externalId` across polls, the operator's own comments
  excluded, hostile text left as text.
- Adapter with a fake client: cursor advance, dedupe, 401 to "not configured", backoff,
  `Retry-After`.
- Contract test: `start`, `stop`, optional `send`; degrades to "not configured".
- Phase 2: the send gates refuse without each condition; an empty body is refused;
  idempotency key reused on replay.
- Pipeline: a Jira fixture goes through ingest to a Thought with a stub model.

## Unverified until a live run

Endpoint shapes, JQL details, OAuth scopes, rate limits, and the ADF subset Jira really
returns. The spec records each as "verify" and the first live run updates it.
