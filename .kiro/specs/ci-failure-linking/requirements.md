# Requirements — link CI and build-failure signals to the Goal or PR they belong to

## Introduction

CI and GitHub notification emails already arrive as ordinary signals: matched by
sender-scoped Directions, surfaced to the Queue, and disconnected from the work
that produced them. The repo slug, branch, workflow, and PR number sit unextracted
in the body, so a failure notification cannot be tied to the Goal or pull request
whose agent should fix it.

This spec adds a deterministic work-context extractor and a conservative linker.
Extraction needs no model: the common notification shapes (CircleCI, GitHub
Actions, GitHub notification emails) carry `owner/repo`, branch names, workflow
names, and PR numbers in fixed positions. Linking reuses machinery that already
exists — `githubKey()` keys, `signal.thought_linked` events, the autolink
threshold, and the charter hand-off path — and stays advisory: nothing is sent,
no autonomy is raised, and a wrong suggestion costs one click to dismiss.

## Requirement 1 — Extract work context without a model

1. A pure function SHALL extract `{ repo, branch?, pr?, workflow? }` from a
   signal's stored `subject` and `body`, covering at minimum:
   - GitHub notification emails (`[owner/repo]` subjects, `github.com/owner/repo`
     and `/pull/N` or `/actions/runs/` links in the body);
   - CircleCI emails (build/failure notices naming the project slug and branch);
   - GitHub Actions-flavoured text (`workflow`/`job` names, `/actions/runs/<id>`
     URLs, `on branch <name>` phrasing).
2. Extraction SHALL be deterministic and total: it returns `null` or a partial
   record, never throws, and never calls a model or the network.
3. Only fields that parse exactly SHALL be reported. A repo slug SHALL match the
   same `owner/repo` grammar `github-key.ts` already enforces; anything else is
   dropped, not guessed.
4. The extracted record SHALL be recomputed on demand and SHALL NOT be stored on
   the signal row — no migration, and a re-run after a parser fix sees every
   signal.

## Requirement 2 — Link the signal to the work it belongs to

1. When extraction yields a `pr:owner/repo#N` or `issue:owner/repo#N` key (the
   same grammar as `github-key.ts`), the linker SHALL look for an existing Goal
   that already owns signals carrying that key: a `thoughts` row in `goal`
   state whose linked signals resolve to the same `githubKey`.
2. A link SHALL be recorded the way manual links are — a
   `signal.thought_linked` event — with `auto: true` and the extraction that
   justified it in the payload, so Learnings and the Queue can show and undo it.
3. Auto-linking SHALL happen only on an exact key match (same repo and number).
   Repo-only or branch-only matches SHALL produce a suggestion, never a link.
4. Suggestions SHALL be surfaced for one-click confirm or dismiss; confirming
   writes the same `signal.thought_linked` event with `actor: "user"`.
5. When no Goal owns the key, the linker SHALL fall back to matching the repo
   slug against open Goals' titles and charter drafts; a single unambiguous
   repo match MAY auto-link, two or more SHALL suggest only.
6. The existing autolink settings (`enabled`, `threshold`) SHALL gate automatic
   linking exactly as they gate model-proposed links; suggestions are unaffected
   by the threshold because the operator confirms them.
7. A signal that already has a `thoughtId` SHALL NOT be re-linked automatically;
   the suggestion path may still offer alternatives.

## Requirement 3 — Surface the link where the operator and agents look

1. Signal detail and the Queue SHALL show the work context: repo, branch,
   workflow, and the linked Goal or PR key, with the same fields the extension
   already renders for a manual link.
2. When a Goal is linked, the existing charter/agent hand-off path SHALL be
   reachable from the signal — the failure arrives with its work context instead
   of as an isolated surface-able item.
3. When extraction finds context but no confident Goal, the signal SHALL show
   "possible match: <Goal>" with confirm/dismiss, matching the suggestion
   affordance used elsewhere.

## Requirement 4 — Privacy and safety

1. Repo names, branch names, workflow names, and PR numbers are work data: they
   stay in the local database, appear only on surfaces the operator already sees,
   and SHALL NOT be sent to a model provider as part of extraction (there is no
   model call) or logged beyond the existing event payload.
2. No signal content leaves the machine; no sends, no drafts, no autonomy
   changes. Linking is advisory until the operator or an agent acts on it.
3. Failure modes degrade to today's behaviour: unparseable bodies produce no
   context and no link.

## Acceptance criteria

- [ ] Failing test first: a stored CI-failure signal is linked to the Goal that
      owns signals for the same `pr:`/`issue:` key.
- [ ] Fixture tests for the extractor: GitHub notification, CircleCI, GitHub
      Actions shapes, plus negative cases (newsletters, personal mail).
- [ ] Dry-run/preview reports what would link without writing, in the spirit of
      `POST /directions/preview`.
- [ ] Suggestions require confirmation; auto-link only on exact key match.
- [ ] `npm run lint && npm run test:coverage && npm run license:check && node
      scripts/check-secrets.mjs` pass.

## Related spec, steering, and docs

- `.kiro/specs/pr-resolution/` — `githubKey()` and the `pr:`/`issue:` grammar
  this spec reuses.
- `.kiro/specs/goal-charters/` — the charter hand-off the linked signal feeds.
- `.kiro/specs/map-and-queue/` — Goal/Thought model and Queue surfaces.
- `.kiro/steering/privacy-data.md` — work data stays local.
- `packages/pipeline/src/link.ts`, `link-context.ts`, `github-key.ts`,
  `packages/core/src/autolink-settings.ts`.
