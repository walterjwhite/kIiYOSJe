# Specs

The build record: one folder per spec, with requirements, design where it was
needed, and a task list. Checked boxes are shipped code; an unchecked box is
either deferred with a reason in the list or not started.

30 specs, 270 tasks checked, 110 open. Regenerate this
table with `node scripts/spec-index.mjs`.

| Spec | Status | Tasks | Note |
| --- | --- | --- | --- |
| `adapter-packs` | in progress | 10 checked, 2 open |  |
| `adapters-onboarding` | in progress | 5 checked, 4 open |  |
| `attention-pipeline` | in progress | 32 checked, 6 open |  |
| `bitbucket-adapter` | not started | 0 checked, 6 open | decided: external adapter pack, not built here |
| `build-vs-buy` | in progress | 13 checked, 5 open |  |
| `calendar-view` | complete | 5 checked, 0 open |  |
| `ci-failure-linking` | not started | 0 checked, 7 open | specified; implementation open in a pull request |
| `clarifications` | in progress | 9 checked, 2 open |  |
| `conversations` | in progress | 12 checked, 1 open |  |
| `eval-harness` | in progress | 10 checked, 3 open |  |
| `focus-and-triage` | in progress | 23 checked, 3 open |  |
| `global-search` | in progress | 6 checked, 1 open |  |
| `goal-charters` | in progress | 13 checked, 2 open |  |
| `guidance-prompt` | not started | 0 checked, 8 open | not started; needs an issue with `human-approved-scope` |
| `injection-detection` | in progress | 9 checked, 2 open |  |
| `jenkins-adapter` | not started | 0 checked, 6 open | decided: external adapter pack, not built here |
| `jira-adapter` | in progress | 7 checked, 4 open |  |
| `knowledge-base` | in progress | 4 checked, 16 open | separate extension; actions tasks S5+ not built |
| `learning-loop-metrics` | in progress | 5 checked, 5 open |  |
| `learnings-files` | in progress | 13 checked, 3 open |  |
| `map-and-queue` | complete | 8 checked, 0 open |  |
| `operations` | in progress | 6 checked, 5 open |  |
| `pr-resolution` | in progress | 12 checked, 1 open |  |
| `review-queue-extension` | in progress | 30 checked, 6 open |  |
| `safety-send-gating` | in progress | 7 checked, 3 open |  |
| `sensitive-topics` | in progress | 10 checked, 2 open |  |
| `server-api` | in progress | 4 checked, 6 open |  |
| `steering-updates` | no task list | 0 checked, 0 open | no task list; steering edits are tracked by commit |
| `time-blocks` | complete | 7 checked, 0 open |  |
| `ux-improvements` | in progress | 10 checked, 1 open |  |

4 specs have no checked task, and each is a disclosed gap rather than an
omission: `bitbucket-adapter` and `jenkins-adapter` record the decision to ship as
external adapter packs, and `ci-failure-linking` and `guidance-prompt` are specified
but not landed.
