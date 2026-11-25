# Design — resolve signals when their pull request or issue closes

## Flow

```
GitHub adapter poll (5 min)
  └─ server: prResolutionTick(db, adapters)
       1. candidates = signals matched by a Direction with `resolve`,
          received ≤ 30 days ago, no `signal.resolved` event yet
       2. keys = githubKey(signal) for each (pure, pipeline/github-key.ts)
       3. states = githubAdapter.githubStates(keys ≤ 50)   ← adapter: network only
       4. for each candidate whose PR or issue is closed (or merged):
            pipeline/resolve.ts decides from the Direction rule + autonomy + gates
            → records intent, acknowledges, and (if every gate passes) calls
              gmailAdapter.trash(externalId)
```

The pipeline decides; the adapters only read state and perform a requested write
(`structure.md` layering).

## Pieces

| Piece                       | Where                                                  | Notes                                                                                                                                                              |
| --------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `githubKey(signal)`         | `packages/pipeline/src/github-key.ts`                  | pure; `pr:` from `threadId` for `github*` adapters; `pr:` or `issue:` from the `Message-ID` in the dedupe key for mail; null otherwise                             |
| `resolve` in Direction YAML | `@mind/core` schemas + `directions-loader.ts`          | zod: `[{ when: "pr_closed" \| "pr_merged" \| "issue_closed", do: "acknowledge" \| "trash" }]`                                                                      |
| `githubStates(keys)`        | `packages/adapters/src/github/client.ts`, `adapter.ts` | PR: `GET /repos/{owner}/{repo}/pulls/{n}`, `merged_at` → merged, `state: closed` → closed. Issue: `GET /repos/{owner}/{repo}/issues/{n}`, `state: closed` → closed |
| `trash(id)`, `untrash(id)`  | `packages/adapters/src/gmail/client.ts`                | `POST users/me/messages/{id}/trash` and `/untrash`; `canTrash: true`                                                                                               |
| `decideResolution(...)`     | `packages/pipeline/src/resolve.ts`                     | pure; returns `observe` / `acknowledge` / `propose-trash` / `trash` / `blocked(gate)`                                                                              |
| tick                        | `packages/server/src/pr-resolution.ts`                 | started with the other jobs in `startServer()`; skipped when no GitHub adapter                                                                                     |
| Queue action                | extension Queue + `/actions`                           | "Move to Trash" for `propose-trash`; "Restore" for mail moved in the last day is in the Digest, not the Queue                                                                                             |

## Gates (Requirement 4)

`decideResolution` checks, in order, and names the first that fails:
`adapter_cannot_trash`, `rule_not_trash`, `autonomy`, `mailbox_write_disabled`
(the "Allow moving mail to Trash" setting, or `MIND_MAILBOX_WRITE_ENABLED` when
set), `paused`, `held`. The send gates in `decide.ts`
are not changed; this is a separate path with the same shape. The gates are
re-checked immediately before the provider call.

## Example Directions

`directions/work/github-prs.yaml` (adapter signals):

```yaml
resolve:
  - when: pr_closed
    do: acknowledge
```

A new sample `directions/work/github-notifications.yaml` (notification email):

```yaml
name: github-notifications
scope: { kind: person, value: notifications@github.com }
posture: surface
autonomy: observe # raise to send once the observe week shows it is right
resolve:
  - when: pr_closed
    do: trash
  - when: issue_closed
    do: trash
```

## `on_absorb` (issue #16)

`runResolution` splits a Direction's rules. The GitHub rules go through the flow
above. `on_absorb` rules go through `runAbsorbPass`, which needs no GitHub adapter:
candidates are signals of that Direction with `disposition = absorbed`, kind not
`event`, no `thought_id`, received in the last 30 days, and no `resolve` or `trash`
action yet. Each goes through the same `resolveOne` and `decideResolution`, with
`key` and `state` null.

Ingest must not draft a reply for such a signal (a draft is a model call, makes a
reply wait, which holds the move, and at `send` could be sent to the advert's
sender). The rules live in the files, so the loader copies them to
`directions.resolve_rules` (migration 0019) and ingest checks it with
`hasAbsorbRule`. A value that does not parse counts as no rule. The pass itself
still reads the files.

## Privacy and records

The tick reads ids and keys only. Events carry the signal id, PR key, state, rule,
outcome, and failed gate. Nothing is logged with a subject, body, or address.
`privacy-data.md` gains no new data; the setting and `MIND_MAILBOX_WRITE_ENABLED` are
added to the config docs.
