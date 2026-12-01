# Agent pull requests, one row each

Generated 2026-12-01 with:

```bash
gh pr list --repo walterjwhite/kIiYOSJe --label ai-generated --state all --limit 100 \
  --json number,title,state,mergedAt,author,additions,deletions,changedFiles,reviews,headRefName
```

Every row is a pull request carrying the `ai-generated` label, which the agent
workflows apply to what they open. Nothing here is counted by hand.

**35 labelled pull requests: 33 merged, 1 open, 1 closed unmerged.**
Merged by day (UTC): 2026-11-29 16, 2026-11-30 12, 2026-12-01 5.
The merged rows added 16,305 lines and removed 1,057.

| Pull request                                              | Title                                                                             | Merged (UTC)            |        Lines | Files | Reviews on the pull request          |
| --------------------------------------------------------- | --------------------------------------------------------------------------------- | ----------------------- | -----------: | ----: | ------------------------------------ |
| [#8](https://github.com/walterjwhite/kIiYOSJe/pull/8)     | fix(extension): bridge Markdown editor clipboard through the extension host       | 2026-11-29 13:55:23 UTC |    +125 / -2 |     4 | none                                 |
| [#10](https://github.com/walterjwhite/kIiYOSJe/pull/10)   | fix(extension): shim navigator.clipboard for the Markdown editor                  | 2026-11-29 14:33:00 UTC |     +36 / -3 |     2 | none                                 |
| [#18](https://github.com/walterjwhite/kIiYOSJe/pull/18)   | fix: name nightly backups after the database they hold                            | 2026-11-29 18:01:45 UTC |    +74 / -17 |     4 | none                                 |
| [#19](https://github.com/walterjwhite/kIiYOSJe/pull/19)   | fix: run the demo on its own ai.yml via MIND_AI_CONFIG                            | 2026-11-29 18:06:11 UTC |   +140 / -20 |    12 | none                                 |
| [#20](https://github.com/walterjwhite/kIiYOSJe/pull/20)   | fix: document and sanitize POST /signals, accept non-email senders                | 2026-11-29 18:14:07 UTC |   +100 / -21 |     4 | none                                 |
| [#21](https://github.com/walterjwhite/kIiYOSJe/pull/21)   | fix: replace deprecated generateObject with generateText output                   | 2026-11-29 18:34:53 UTC |     +23 / -8 |     3 | none                                 |
| [#22](https://github.com/walterjwhite/kIiYOSJe/pull/22)   | chore: bump biome.json schema to the installed 2.6.9                              | 2026-11-29 18:35:55 UTC |      +1 / -1 |     1 | none                                 |
| [#23](https://github.com/walterjwhite/kIiYOSJe/pull/23)   | fix: stop promising fixed demo outcomes in seed output and docs                   | 2026-11-29 18:38:03 UTC |     +88 / -3 |     6 | none                                 |
| [#24](https://github.com/walterjwhite/kIiYOSJe/pull/24)   | test: add scanner-report fixtures to the eval set                                 | 2026-11-29 18:38:20 UTC |    +113 / -0 |     3 | none                                 |
| [#36](https://github.com/walterjwhite/kIiYOSJe/pull/36)   | test: stop githubStates tests from using ambient credentials                      | 2026-11-29 20:02:54 UTC |      +3 / -2 |     3 | none                                 |
| [#37](https://github.com/walterjwhite/kIiYOSJe/pull/37)   | fix: rotate pre-migration backups per migration pair                              | 2026-11-29 20:07:47 UTC |     +58 / -1 |     3 | none                                 |
| [#38](https://github.com/walterjwhite/kIiYOSJe/pull/38)   | fix: give the demo its own config dir and API token                               | 2026-11-29 20:09:28 UTC |    +103 / -6 |     6 | none                                 |
| [#39](https://github.com/walterjwhite/kIiYOSJe/pull/39)   | docs: set demo expectations — hardware, seed duration, auto-disable               | 2026-11-29 20:09:45 UTC |     +27 / -2 |     3 | none                                 |
| [#41](https://github.com/walterjwhite/kIiYOSJe/pull/41)   | docs: frame demo hardware note as a floor, not a target                           | 2026-11-29 21:15:59 UTC |     +30 / -5 |     2 | none                                 |
| [#43](https://github.com/walterjwhite/kIiYOSJe/pull/43)   | Isolate the demo in its own data dir                                              | 2026-11-29 21:16:16 UTC |   +216 / -97 |    10 | none                                 |
| [#45](https://github.com/walterjwhite/kIiYOSJe/pull/45)   | Carry over the demo.db WAL sidecars with the database                             | 2026-11-29 23:56:32 UTC |     +55 / -4 |     5 | none                                 |
| [#48](https://github.com/walterjwhite/kIiYOSJe/pull/48)   | Point the demo-video pipeline at the isolated demo layout                         | 2026-11-30 00:17:08 UTC |    +55 / -15 |     7 | none                                 |
| [#52](https://github.com/walterjwhite/kIiYOSJe/pull/52)   | Unblur fictitious senders and fix mask false positives in demo video              | 2026-11-30 14:01:37 UTC |   +260 / -96 |     6 | none                                 |
| [#58](https://github.com/walterjwhite/kIiYOSJe/pull/58)   | Re-match stored signals after Direction changes                                   | 2026-11-30 19:23:29 UTC |    +367 / -2 |     5 | none                                 |
| [#80](https://github.com/walterjwhite/kIiYOSJe/pull/80)   | feat(android): full parity with the VS Code extension (#60)                       | 2026-12-01 04:01:14 UTC | +7833 / -477 |    37 | none                                 |
| [#82](https://github.com/walterjwhite/kIiYOSJe/pull/82)   | feat(directions): add digest posture that files absorbed signals                  | 2026-11-30 18:45:22 UTC |   +127 / -21 |    16 | none                                 |
| [#83](https://github.com/walterjwhite/kIiYOSJe/pull/83)   | fix(demo-video): gate pass-1 sources on capture provenance                        | 2026-11-30 19:23:33 UTC |   +402 / -25 |    10 | none                                 |
| [#84](https://github.com/walterjwhite/kIiYOSJe/pull/84)   | docs(specs): design for linking CI/build-failure signals to Goals and PRs         | 2026-11-30 20:07:32 UTC |    +198 / -0 |     3 | none                                 |
| [#85](https://github.com/walterjwhite/kIiYOSJe/pull/85)   | feat(digest): suggest unsubscribe for repeatedly pulled senders                   | 2026-11-30 20:07:47 UTC |    +454 / -6 |    11 | github-advanced-security (commented) |
| [#86](https://github.com/walterjwhite/kIiYOSJe/pull/86)   | feat(goals): surface in-flight agent work in the Queue                            | 2026-11-30 20:23:15 UTC |   +496 / -21 |    16 | none                                 |
| [#89](https://github.com/walterjwhite/kIiYOSJe/pull/89)   | feat(search): global search across the ledger via FTS5                            | 2026-11-30 21:33:25 UTC |  +1263 / -11 |    23 | none                                 |
| [#90](https://github.com/walterjwhite/kIiYOSJe/pull/90)   | fix(extension): withhold bearer token from workspace-configured servers           | 2026-11-30 21:48:49 UTC |   +242 / -12 |     7 | github-advanced-security (commented) |
| [#91](https://github.com/walterjwhite/kIiYOSJe/pull/91)   | feat(goals): time blocks — plan spans of time on a goal                           | 2026-11-30 21:27:05 UTC |    +737 / -7 |    14 | none                                 |
| [#92](https://github.com/walterjwhite/kIiYOSJe/pull/92)   | feat(calendar): read-only agenda view over event signals                          | 2026-11-30 21:55:35 UTC |   +1151 / -1 |    19 | github-advanced-security (commented) |
| [#93](https://github.com/walterjwhite/kIiYOSJe/pull/93)   | feat(digest): date/age range filtering on GET /digest and the Digest UI           | 2026-12-01 02:53:11 UTC |   +438 / -54 |    14 | none                                 |
| [#95](https://github.com/walterjwhite/kIiYOSJe/pull/95)   | feat(core): let paired devices use the Queue, Digest and Directions (#88)         | 2026-12-01 02:53:28 UTC |    +112 / -0 |     3 | none                                 |
| [#96](https://github.com/walterjwhite/kIiYOSJe/pull/96)   | chore: Server: deviceAccess denies endpoints the Android parity work (#60) needs  | closed                  |    +113 / -5 |     4 | none                                 |
| [#97](https://github.com/walterjwhite/kIiYOSJe/pull/97)   | chore: Implement CI/build-failure signal linking (ci-failure-linking spec)        | open                    |  +1962 / -21 |    20 | none                                 |
| [#98](https://github.com/walterjwhite/kIiYOSJe/pull/98)   | fix(demo): isolate demo Activity files and add demo:signal-remove                 | 2026-12-01 12:51:55 UTC |   +361 / -21 |    11 | none                                 |
| [#101](https://github.com/walterjwhite/kIiYOSJe/pull/101) | docs: address the submission review — disclosures, Kiro write-up, Direction, demo | 2026-12-01 12:51:23 UTC |   +617 / -96 |    14 | none                                 |

## What the review column means

`none` is literal: that pull request carries no review of any kind. The three
rows that are not `none` have a code-scanning comment from
`github-advanced-security` — a finding written by a bot, not an approval — and
no row carries an approval review. The operator read the diff and merged it from
the repository's own account (`walterjwhite`), and `agent-guard` plus the CI
gates had to pass first, but "reviewed" here means a person read the change
before merging, not that a review is recorded on the pull request.

Several merged seconds apart (#23 and #24, #38 and #39, #41 and #43, #93 and
#95, #101 and #98). That is a queue of finished pull requests being
squash-merged in order, not a claim that each was examined separately at that
second.

## What the label does and does not say

The label is applied by the workflow that opened the pull request, so it says
which pull requests automated agents opened, not which agent wrote which line.
#101 and #98 carry Codebuff trailers; the rest came through the agent hub, and
the tool behind each one is named in the pull request body where the workflow
recorded it. Kiro is not one of the workflows: it ran in the operator's own
sessions, so its work is in commits with no label and no trailer.
