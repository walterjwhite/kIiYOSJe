# Design — goal charters

## Naming

"Brief" is already load-bearing in the product: `packages/server/src/routes/brief.ts`
serves `GET /brief` (mounted in `packages/server/src/app.ts`), described in its own
header as "today's summary payload" with a morning half and an evening half, and
referred to as "the brief" in `PLAN.md`, `STATUS.md`, `LIVE.md`, `references.md`,
`DIRECTION.md` and `CHANGELOG.md`. The removed Today *screen* did not remove the
route.

So this feature is the **goal charter**. Reasons the alternatives lost:

- `mandate` implies granted authority, which is the one thing a charter must not
  carry — it produces a Direction at `autonomy: observe` and nothing more.
- `playbook` implies a reusable procedure, which is what a Direction and a learning
  already are.
- `intake` is taken by `.github/workflows/agent-intake.yml`.
- `brief`, unchanged, would put `/thoughts/:id/briefs` next to `/brief` in the same
  API, and "the brief" would mean two things in the same UI.

`charter` is unused in the codebase today and is the standard word for "scope,
objectives and approach agreed before work starts", which is exactly this artifact.

Names: table `charters`, routes under `/thoughts/:id/charters`, events
`charter.created` / `charter.updated` / `charter.proposed` / `charter.accepted` /
`charter.abandoned` / `charter.steer`, proposal `source: "charter"`, spec
`.kiro/specs/goal-charters`.

## Why a child row, not a column

`thoughts` already carries `title`, `body`, `state`, `directionId`, `parentId`,
`nextAction`, `reviewAt`, `escalateBy`, `commitment`, `disputedReason`. A charter is
none of those: it is a short multi-turn artifact with its own status.

Putting the turns in `thoughts.body` would break the one thing that makes a charter
different from a shadow policy: provenance. The goal panel renders `body` verbatim
as the operator's notes, so a model sentence stored there becomes indistinguishable
from something the operator wrote.

A free-floating store keyed by goal id would also be wrong: a row with no foreign
key outlives the goal it describes. The foreign key gives the right lifecycle for
free. `foreign_keys` is already on in this codebase.

## Shape

New table in a new migration, added rather than editing an applied one:

```sql
charters(
  id             text primary key,
  thought_id     text not null references thoughts(id) on delete cascade,
  scope          text not null default 'goal',   -- 'goal' for v1
  signal_id      text references signals(id),    -- reserved, unused in v1
  status         text not null,                  -- collecting|proposed|accepted|abandoned
  question_count integer not null default 0,
  intent         text,
  turns          text not null default '[]',     -- JSON: [{ n, role, text, at }]
  draft          text,                           -- JSON: the unaccepted Direction config + learning
  created_at     text not null,
  updated_at     text not null
)
```

Turns as JSON because a charter is capped at three exchanges and is rendered, never
queried across. `draft` is a column rather than panel state for the reason in the
next section.

`scope` and `signal_id` are present from the start so per-message charters are a
later behaviour change rather than a second migration. They are unused in v1 and no
code path SHALL write them.

Index on `thought_id` for the goal panel read.

## Why the goal needs no new Direction column

`thoughts.directionId` already points a goal at a Direction. A goal-scoped policy is
therefore "this goal names this global Direction", and the Direction stays a file the
operator can read, diff and reuse. Nothing is added to `directions`, and reuse across
goals is the existing link.

Reuse of a charter's outcome is a one-way promotion: the accepted Direction YAML and
learning file are global and reusable; the charter itself stays disposable. That is
the same asymmetry the learning loop already has (DB evidence in, file proposal out).

## Flow

1. `POST /thoughts/:id/charters` creates a charter in `collecting` for a goal Thought.
2. The model gets the goal, its parent, the linked Direction if any, and the
   operator's turns, and returns either one question or a proposal.
3. Each question bumps `question_count`. At three, the next response must be a
   proposal or `insufficient`; the prompt states this, and the route rejects a fourth
   question so the cap does not depend on the model obeying.
4. A proposal is validated as Direction YAML (`autonomy: observe`), stored in
   `charters.draft`, and converted to a `DirectionProposal` (`kind: "new"`,
   `field: "direction"`, `proposedValue` = YAML, `rationale` = the operator's answers
   summarised), written as `direction.proposal` with `source: "charter"`.
5. Preview the draft, then accept: `status: accepted`, and the response carries the
   file edits. Abandon: `abandoned` plus `direction.proposal.resolved`.

## Previewing a draft

`PreviewDirectionRequestSchema` is `{ directionId, limit, since, classify }`, and the
route looks the id up in the `directions` table before matching. A proposal is not
saved, so the request grows a second form:

```ts
z.union([
  z.object({ directionId: z.string().min(1), limit, since, classify }),
  z.object({ draft: DirectionConfigSchema, limit, since, classify }),
])
```

Both forms run the same matcher over stored signals. The draft branch validates with
`DirectionConfigSchema`, builds the Direction in memory, and does not touch the
`directions` table or `directions/`. The existing `direction.previewed` event gains
`source: "charter"` and the charter id; it keeps recording the id-only shape when a
saved Direction is previewed. Refusing "both" and "neither" with 400 keeps the two
forms from being silently combined.

Writing unaccepted model output into `directions/` was the alternative and is worse:
the directory is authoritative and hot-reloaded, so a temp file there is one reload
away from becoming live policy.

## Confirming before work is discarded

Two different things can be closed, and only one of them is a real risk.

The **preview** is a result computed from the draft; discarding it costs one request,
so the confirmation there is a plain "discard this preview?" and the draft survives.

The **draft** is the expensive part. Because it is stored in `charters.draft` and the
charter row outlives the panel, closing the panel loses nothing: reopening the goal
shows the same draft at `proposed`. So the confirmation is not a save prompt — it
guards `abandon`, and it guards starting a new charter while one has an unaccepted
draft, offering "keep the draft for later" or "discard it".

The tab's own close button is the one case a webview panel cannot intercept: VS Code
gives `WebviewPanel` no veto on dispose. Making that prompt work means a custom editor
(`CustomEditorProvider` with `isDirty` and `saveCustomDocument`), which changes how the
panel is registered. That is a deliberate separate task, not a detail to assume —
persisting the draft is what makes the feature safe without it.

## Where reuse fits, and where it does not

Storage, the proposals view and the resolution lifecycle come for free. Two
amendments are needed:

- `DirectionProposal` gains `source`. Proposals from the loop are derived from counted
  decisions (`action.sent`, `action.discarded`); a charter proposal is derived from
  intent. Shown together without a label, the view implies evidence that does not
  exist.
- The suppression key (`kind|directionId|field|proposedValue`) is undefined for a new
  Direction, where `directionId` is null. Charter proposals key on the charter id and
  skip the 30-day cooldown when the charter itself changed.

## Prompts

The classifier and drafter already receive `<learnings>` delimited text. Charter turns
go in the same class of slot, below the system's own instructions, with the delimiters
stripped from the text, and charged against the same 4,000-character budget. A charter
has no other path into a decision: posture, gates and recipients are still read from
the Direction and configuration, so a charter that says "always send" has nowhere to
land.

## Per-message steering (v1)

`actions` already has `signal_id` and `thought_id`, so a steer needs no storage of its
own: it is an event against a pending action, applied when that action's draft is
regenerated. It is deliberately not persisted into the next signal's prompt, because
the predictable failure of a chat loop is that one throwaway remark silently becomes
standing policy. The second identical steer is the signal that it was not throwaway,
and the extension offers promotion there.

## Extension surface

A tab in the goal detail panel alongside `details` and `signals`: current question or
proposal, answers so far labelled by author, preview, accept, abandon. No free-form
history view. Steering a draft happens where the draft is, in the Queue, as a
"regenerate with this note" action.

## Not built

- Work: chasing people, filing, writing documents, calendar writes. Effects outside the
  `actions` ledger change the audit story, so it needs its own spec.
- Per-message charters. `scope`/`signal_id` exist but nothing writes them.
- A close-button prompt on the editor tab (custom editor). The draft is persisted
  instead, so closing is safe.
- Model-authored learnings without review (same reason the learnings spec defers it).
- Automatic promotion of repeated steers.
- Writing files. Accepting returns edits for the operator to apply and commit.
