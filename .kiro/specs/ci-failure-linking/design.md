# Design — link CI and build-failure signals to the Goal or PR they belong to

## Flow

```
signal ingested (existing pipeline, unchanged)
        │
        ▼
work-context.ts  extractWorkContext(signal)          ← pure, no model, no I/O
        │  { repo, branch?, pr?, workflow? } | null
        ▼
linkWorkContext(db, signal, settings)                ← pipeline decision
        │
        ├─ pr/issue key? ──► goals already owning that githubKey?
        │                     exact match → auto-link (autolink gate)
        │                     repo-only  → suggestion
        ├─ no key ──► repo slug vs open Goal titles/charter drafts
        │             one match → auto-link; several → suggestion
        ▼
signal.thought_linked event (auto:true)  or  pending suggestion
        │
        ▼
Queue / signal detail shows context + link; charter hand-off unchanged
```

The extractor and linker run where the signal is already being processed — a new
phase in `ingest-phases.ts` beside the existing link step, or on demand when the
Queue/detail view asks "what work is this about". Both placements read the same
pure functions; the ingest placement writes links/events once, the read
placement computes per view. The spec chooses **ingest placement for links and
suggestions** (events are the record) with the extractor re-run on demand for
display, so a parser fix improves old signals without a migration.

## Pieces

| Piece                        | Where                                                          | Notes                                                                                                                                                                                                |
| ---------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `extractWorkContext(signal)` | `packages/pipeline/src/work-context.ts`                        | pure; subject+body → `{ repo, branch?, pr?, workflow? } \| null`; grammar shared with `github-key.ts`                                                                                                |
| `githubKey` reuse            | `packages/pipeline/src/github-key.ts`                          | PR/issue identity already solved; extractor feeds the same `owner/repo` + number shapes                                                                                                              |
| Goal-by-key lookup           | `packages/pipeline/src/work-link.ts`                           | for each candidate `thoughts` row in `goal` state, collect `githubKey` of signals already `thought_linked` to it; exact `pr:`/`issue:` match wins                                                    |
| Repo fallback                | same file                                                      | repo slug vs `thoughts.title`/`body` and `charters.draft` text of open goals; count matches to decide auto vs suggest                                                                                |
| Suggestion record            | `events` table                                                 | new kind `signal.link_suggested` with `{ thoughtId, workContext }` payload; confirm writes `signal.thought_linked` `actor:"user"`, dismiss writes nothing (or `signal.link_dismissed` for Learnings) |
| Autolink gate                | `packages/core/src/autolink-settings.ts`                       | `enabled`/`threshold` apply to auto-links only, same as `chooseLink`                                                                                                                                 |
| API                          | `packages/server/src/routes/signals-ingress.ts`, `thoughts.ts` | `POST /signals/:id/link-suggestion {thoughtId}` confirm, `DELETE` dismiss; `GET /signals/:id` gains `workContext` + `linkSuggestion` fields                                                          |
| UI                           | extension signal detail + Queue                                | render repo/branch/workflow line; "belongs to Goal X / PR #N"; confirm/dismiss buttons next to existing link picker                                                                                  |

## Decisions on the issue's open questions

- **Where extraction lives:** pipeline, not adapter transform and not a
  Direction `linkPrompt`. Adapter transforms rewrite what the operator sees;
  this context is metadata about the signal, needed even when no Direction
  matches. A Direction-level prompt would put a model call in a path that must
  stay deterministic and free.
- **Confidence:** suggest-first. Auto-link only on an exact `pr:`/`issue:` key
  match (the key already identifies the work item, not a guess). Repo-only and
  branch-only matches are suggestions. The model is not consulted for linking;
  `chooseLink`/`proposeLink` remain the path for content-based Goal matching.
- **`resolve`/awaiting-reply:** untouched. A linked failure signal is still a
  signal; `on_absorb`/`resolve` rules keep their current semantics. If the
  linked Goal's charter wants the failure to trigger agent work, that is the
  existing hand-off, not a new rule type.
- **Storage:** nothing new on `signals`. The extractor is pure and re-run on
  demand; links and suggestions are events, matching how manual links are
  already recorded. No migration.

## Failure modes

- Unparseable body → `null` context → today's behaviour exactly.
- Key matches a closed/parked Goal → treat as no match (open `goal` state only).
- Two Goals own the same key (operator linked the same PR's signals twice) →
  suggestion listing both, never auto-link.
- Suggestion stale (Goal closed after suggestion) → confirm re-validates state;
  a closed goal cannot be linked.

## Testing

- `work-context.test.ts`: fixture bodies for GitHub notification (`[org/repo]`
  subject, `/pull/N` and `/actions/runs/` links), CircleCI (project slug +
  branch), GitHub Actions text; negatives (newsletters, personal mail, bodies
  with repo-like strings that fail the grammar).
- `work-link.test.ts`: exact key auto-links once, second signal on same key
  links too; repo-only suggests; two-goal collision suggests; closed goal
  ignored; `autolink.enabled=false` suppresses auto-link but not suggestions.
- Route tests: confirm/dismiss endpoints, `GET /signals/:id` shape.
