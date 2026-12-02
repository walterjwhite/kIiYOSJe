# Disclosures

## Official APIs used

Only official, documented, user-authorized APIs, each with the operator's own credentials.
Endpoints and scopes below come from the adapter code under `packages/adapters/src/`. The
documentation pages were opened and returned HTTP 200 on 2026-11-27. Gmail, Google
Calendar, and GitHub have run against the operator's real accounts in observe-only
mode; the other adapters have run only against fixtures (see `STATUS.md`).

| Integration      | Endpoints the code calls                                                                                                                                                                           | Scopes and permissions                                                                                                                                                                                                                                                    | Documentation                                                                                                                                                                                                                                                   |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Gmail            | `gmail.googleapis.com/gmail/v1`: list, get, send, trash and untrash messages (`gmail/client.ts`). Tokens from `oauth2.googleapis.com/token`.                                                       | `https://www.googleapis.com/auth/gmail.modify`. Read, send, Trash; no permanent delete. Restricted scope, so the app stays unverified (see `LIVE.md`).                                                                                                                    | [Scopes](https://developers.google.com/gmail/api/auth/scopes), [messages](https://developers.google.com/gmail/api/reference/rest/v1/users.messages), [OAuth 2.0](https://developers.google.com/identity/protocols/oauth2)                                       |
| Google Calendar  | `www.googleapis.com/calendar/v3`: `events.list` and `events.insert` (`calendar/google.ts`). Same Google token as Gmail. An ICS URL the operator provides is fetched as a plain file.               | `https://www.googleapis.com/auth/calendar` (full access). Both calls would also work with the narrower `calendar.events`. None for an ICS URL.                                                                                                                            | [Events](https://developers.google.com/calendar/api/v3/reference/events)                                                                                                                                                                                        |
| Outlook          | Microsoft Graph v1.0: list, create and send messages, for `/me` or `/users/{user}` (`outlook/client.ts`). Tokens from `login.microsoftonline.com` (`outlook/auth.ts`).                             | Delegated, with a refresh token: `Mail.ReadWrite`, `Mail.Send`, `offline_access`. App-only, with client credentials: `.default`, which is whatever application permissions the admin granted. The code needs `Mail.ReadWrite` and `Mail.Send` as application permissions. | [List messages](https://learn.microsoft.com/en-us/graph/api/user-list-messages), [permissions](https://learn.microsoft.com/en-us/graph/permissions-reference), [OAuth flow](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow) |
| GitHub           | `api.github.com`: `GET /user`, `GET /search/issues`, `GET /repos/{repo}/pulls/{n}` and `/issues/{n}` (`github/client.ts`). Read-only; nothing is written.                                          | The operator's personal access token, with read access to pull requests and issues in the repositories to watch (fine-grained: Pull requests Read, Issues Read; Metadata Read is automatic). Nothing broader is needed.                                                   | [Search](https://docs.github.com/en/rest/search/search), [pulls](https://docs.github.com/en/rest/pulls/pulls)                                                                                                                                                   |
| Jira (read-only) | Jira Cloud REST API v3 on the operator's own site: `GET /rest/api/3/myself`, `GET /rest/api/3/search/jql`, `GET /rest/api/3/issue/{key}/comment` (`jira/client.ts`).                               | HTTP Basic with the operator's email and an API token. A classic token has no scope list and acts with the account's own permissions, which need Browse projects. A scoped token needs `read:jira-work` and `read:jira-user`.                                             | [REST API v3](https://developer.atlassian.com/cloud/jira/platform/rest/v3/intro/), [Basic auth](https://developer.atlassian.com/cloud/jira/platform/basic-auth-for-rest-apis/)                                                                                  |
| Google Messages  | Matrix client-server API of the operator's own `mautrix-gmessages` bridge: `whoami`, `sync`, and `PUT` of `m.room.message` (`gmessages/protocol.ts`).                                              | The bridge access token. The bridge is a separate program; none of its code is here.                                                                                                                                                                                      | [Matrix client-server API](https://spec.matrix.org/latest/client-server-api/)                                                                                                                                                                                   |
| Models           | The operator's configured provider, through the Vercel AI SDK (`packages/pipeline/src/model.ts`): local Ollama by default, or OpenAI, Anthropic, Google Gemini, or any OpenAI-compatible endpoint. | The operator's own API key (none for local Ollama).                                                                                                                                                                                                                       | [Ollama](https://docs.ollama.com/api/openai-compatibility), [OpenAI](https://platform.openai.com/docs/api-reference), [Anthropic](https://docs.anthropic.com/en/api/overview), [Gemini](https://ai.google.dev/gemini-api/docs)                                  |

The `kiro-cli` and `copilot` model options run those programs as child processes over ACP
rather than calling an HTTP API. They use the operator's own sign-in.

The project does not claim provider verification, certification, or partnership.
It does not support Teams.

## External programs and downloaded files

| Item                     | How it is used                                                                                                                                                                                                                                                     | Source                                        | License                                              |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------- | ---------------------------------------------------- |
| Piper text to speech     | Run by the operator-installed `piper` command as a separate process to render the spoken summary. No Piper code is in this repository. Optional.                                                                                                                   | <https://github.com/OHF-Voices/piper1-gpl>    | GPL-3.0 (program); not distributed with this project |
| Adapter packs (optional) | Programs the operator installs themselves, run by mind as separate processes only after the operator enables them. mind ships none and has not reviewed any.                                                                                                       | Chosen and installed by the operator          | The pack author's, shown before install              |
| Chatterbox (optional)    | Run by `scripts/demo-video/lib/say-clone.py` in a Python environment the operator installs, to speak the demo narration in a voice cloned from a sample the operator provides. Weights download from Hugging Face on first use. Not distributed with this project. | <https://github.com/resemble-ai/chatterbox>   | MIT                                                  |
| Piper voice files        | Downloaded once, only when the operator names a voice and leaves "Download voices" on, from the public `rhasspy/piper-voices` repository.                                                                                                                          | <https://huggingface.co/rhasspy/piper-voices> | Per voice; see each voice's model card               |

The download is the only network use the audio feature adds. It is documented
in README "Audio summary (Piper)" and can be turned off in Settings.

## Pre-existing code

Two things came before `main`, and both belong to the operator.

1. **A prototype repository, 2026-11-14 to 2026-11-18.** The operator wrote a first
   version in a separate repository that week: pipeline, database, extension
   skeleton, then adapters and the AI provider wiring. The monorepo began on
   2026-11-14 (`920ecd8`, "initial commit") and its first week of commits ported
   that prototype in. The prototype's own history is **not** an ancestor of
   `main`; it is preserved in this repository behind the two parity tags, and
   its first commit is `ce2f9f0` (2026-11-14, "Initial commit"). Its last commit
   is `3daa0d0` (2026-11-18, "sync"), tagged `mind-parity-baseline-2026-11-18`;
   `d0c7f53` ("Match monorepo extension recovery and token defaults") is tagged
   `mind-parity-v2-2026-11-18`. `git log --all --oneline` shows both histories.
   Both tags are pushed, so the prototype travels with a clone:
   `git ls-remote --tags` lists `mind-parity-baseline-2026-11-18` (tag object
   `00c4914`, commit `3daa0d0`) and `mind-parity-v2-2026-11-18` (tag object
   `66eecec`, commit `d0c7f53`). Every commit in both is dated 2026-11-14 or
   later, so nothing predates the submission window (Oct 30, 2026).

   **The port kept the prototype's author dates.** `main`'s first commits are
   dated 2026-11-14 at 10:19, 11:05, 11:25, 11:41 and 12:44 and 2026-11-16 at
   05:44 — the same minutes as the prototype — and the per-day commit counts are
   identical, because each commit was replayed with the date it was originally
   written. The dates are when the work happened, not when it was moved into
   this repository; the tags above carry the original objects at the same dates.
   Two repositories with matching timestamps are the point of the disclosure,
   not a backdated history.
2. **No third-party code.** No file was taken from another project; the
   licence boundaries and the ideas read from other projects are in
   `references.md`.

What this means for the claims below: the prototype is the operator's own work
from inside the window, it is disclosed rather than folded into `main`'s history,
and the tags are the evidence.

## History and identifiers

**The history was rewritten once, on 2026-11-27.** Two email addresses that
belonged to the same person were merged into one with `git filter-repo`, which
changed the hash of every commit. Author dates were kept, no commit was added,
removed, or backdated, and [docs/commit-map.txt](docs/commit-map.txt) maps the
old hash to the current one for each of the 616 commits that existed **up to the
rewrite**, one line per commit, old hash in the first column and new hash in the
second (the prototype's first commit was `77be98b` and is now `ce2f9f0`). It is a
copy of `.git/filter-repo/commit-map`, which `git filter-repo` keeps in the local
`.git` directory: that path is untracked and does not exist in a clone, so the map
is committed as a normal file for the same reason the tags are pushed. Commits made after the rewrite kept the hash they were created with
and are not in the map — `f82c4f6`, `02bf29a` and `0671052` are three of them — so
a hash that appears in neither column is a later commit, not a missing one.
Hashes quoted in this repository are from the current history; where a pre-rewrite
hash is quoted, look it up in that map.

**The repository name** `kIiYOSJe` is the name this repository was created under
and is the operator's own identifier, not a third-party mark or product name. It
is also the default config directory (`~/.config/kIiYOSJe/mind/`). Renaming
either would invalidate a live install's token, `sensitive.yml`, and Directions,
so both are left as they are and disclosed here. The product is `mind`.

## AI-generated code

AI tools were used throughout. They are development tooling and none of them is part
of the shipped product. The one runtime model call is the configured provider, described
in [`.kiro/steering/privacy-data.md`](.kiro/steering/privacy-data.md). The operator (Walter White) chose the thesis, wrote the Directions,
directed every session, and reviewed and merged all changes. The model name used in each
session was not recorded, so it is not listed.

| Tool                | Used for                                                                                                                                                                                                               | Evidence in this repository                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Kiro                | Main tool for the first two weeks. Specs, steering, and hooks under `.kiro/`, and most of the source, tests, and docs. The 2026-11-29 to 2026-12-01 merges are the later, scripted part; see the measured split below. | `.kiro/specs/` (30 specs), `.kiro/steering/` (15 files), `.kiro/hooks/` (10 hooks). Kiro sessions leave no per-commit trailer, so the source is not attributed file by file. See README "How Kiro was used".                                                                                                                                                                                                                                                                                                                                              |
| Gemini CLI          | Augmenting Kiro while building adapters, and code review. Also the automated issue-to-PR workflow.                                                                                                                     | `.github/workflows/gemini-agent.yml` (set up in `773e0b8`, retry and shared publish reworked in `a7cfa98`). Its PRs carry the `ai-generated` label and branch names `agent/<issue>-<slug>`. See the note below.                                                                                                                                                                                                                                                                                                                                           |
| GitHub Copilot CLI  | Augmenting Kiro while building adapters, and code review. Also a second, manually started issue-to-PR workflow.                                                                                                        | `.github/workflows/copilot-agent.yml`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Devin               | Augmenting Kiro while building adapters, and code review.                                                                                                                                                              | Five commits authored as `Devin` (refs #87) on the branch `agent/97-ci-failure-linking`; they reached `main` squashed, as #97. Otherwise stated by the operator.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Freebuff (Codebuff) | Augmenting Kiro while building adapters, and code review.                                                                                                                                                              | Commits carry `Co-Authored-By: Codebuff <noreply@codebuff.com>`; `git log --grep='Co-Authored-By: Codebuff'` lists them. On `main`: `9dd44ef` (2026-11-18), `4fb85b5` (2026-11-21), the four goal-charter commits `0cf7b40`, `a645a76`, `8b8113b`, `9e2e398` (2026-11-22), `41732f7` (2026-11-30) and the Codebuff commits after it — that `git log --grep` command is the authority for the tail, so this line cannot go stale. The prototype's copies of the same work (`d0c7f53`, `c59200f`, `dc3da8f`, `895ed09`, `0728512`, `8c65bb4`) carry it too. |

Where the tools touched the code:

- **Adapters** (`packages/adapters/src/`: Gmail, Outlook, Google Messages, Calendar, GitHub,
  Jira, the shared Google OAuth code, and adapter packs): written with Kiro and
  augmented by the other tools above. The per-tool split inside these files was not
  recorded.
- **Goal charters** (`packages/pipeline`, the extension charter tab, and
  `.kiro/specs/goal-charters`): the four charter commits above (`0cf7b40`,
  `a645a76`, `8b8113b`, `9e2e398`) carry the Codebuff trailer.
- **Code review:** the review fixes of 2026-11-26 (`4423da3`, "send-path and safety bugs
  found in review", with its docs commit `95e21bc`) followed review by AI tools. Which
  tool found which issue was not recorded.
- **Agent workflows:** `gemini-agent.yml` and `copilot-agent.yml` send issue text and the
  files the agent reads to Google's Gemini API or GitHub's Copilot service, with the
  operator's own key or seat. The Gemini workflow uses Google's `run-gemini-cli` action.
  They are limited as described in `.kiro/steering/workflow.md`.

Agent workflow output: on 2026-11-27 `gh pr list --label ai-generated --state all`
returned no pull requests on this repository or on a separate repository that held
only the privacy policy, and this section said so. That changed on 2026-11-29, when
the agent hub began opening pull requests under `agent/<issue>-<slug>`. As of
2026-12-01 there are **35** labelled pull requests — 33 merged (the first is #8),
1 open, 1 closed unmerged — merged in three days: 16 on 2026-11-29, 12 on
2026-11-30, 5 on 2026-12-01 (UTC; commit dates in `git log` are the operator's
local time, five hours behind). Every one was opened from this repository's own
`walterjwhite` account, and [docs/agent-prs.md](docs/agent-prs.md) lists all 35
by number, title, merge time, size and the reviews the pull request carries; it
is generated from `gh pr list --label ai-generated --state all --json …` and
nothing in it is counted by hand.

What "reviewed and merged by the operator" means here, precisely: the operator
read the diff and merged it. **No agent pull request carries an approval review,
and 30 of the 33 have no review of any kind.** The three exceptions (#85, #90, #92)
carry a code-scanning comment from `github-advanced-security`, which is a bot
reporting a finding, not an approval. Each pull request had to pass `agent-guard`
and the CI gates before it could merge, and the issue it closes is named in its
body, but neither of those is a human review and neither is offered as one.

Several merged seconds apart — #93 and #95 in 17 s, #23/#24, #38/#39 and
#41/#43 likewise, #101 and #98 in 32 s. That is a batch of finished pull
requests being squash-merged in order, and the merge times say exactly that; the
review claim above does not ask a judge to read them any other way.

**What this means for the Kiro claim.** By lines, Kiro is still the main tool:
the 33 merged agent pull requests added 16,305 lines and removed 1,057, against
153,680 added and 24,106 removed by every commit on `main`, about 11% of the
insertions. The rest of the source — the pipeline, adapters, extension, server,
tests and docs — is the two weeks before them, written in Kiro sessions. The
honest one-line version is: Kiro built most of the source, and the last three
days' merges are agent work whose per-pull-request record is above.

The Gemini, Copilot, Devin, and Freebuff work before 2026-11-29 also happened in
the operator's own sessions, and the operator committed that directly; from
2026-11-29 the agent workflows opened the pull requests instead, and the
paragraph above is the record of that.

Not recorded: which Devin session produced which change, and which tool found which
issue in code review.

## Borrowed snippets

None. No code or text was copied from another project. Ideas that came from other
projects, and what changed because of them, are listed in `references.md`, which also
covers the licence boundaries (AGPL and GPL projects were read for behaviour and never
pasted).

## Third-party dependencies

See `package-lock.json`. `npm run license:check` verifies the license set;
`npm sbom` produces a bill of materials for each release.

Notable runtime dependency: `@stackone/defender` 0.9.6 (Apache-2.0, depends only
on `nanoid`, MIT). Its pattern layer scans inbound message text for known
prompt-injection phrasing, in process, with no network call. Its optional ML
layer is not installed. No code from it is copied or modified in this repository.

`stemmer` 2.0.1 (MIT, no dependencies) reduces words to a stem so "approving
budgets" matches "approve budget". No code from it is copied or modified.

Also, all unmodified and none with install scripts: `cockatiel` 4.0.0 (MIT; retry,
timeout, circuit breaker, and concurrency cap for model calls), `chrono-node` 2.10.3
(MIT; reads deadlines from message text), `email-reply-parser` 3.0.0 (MIT; removes
quoted replies and signatures), `email-addresses` 5.0.0 (MIT; parses address headers),
and `node-ical` 0.27.6 (Apache-2.0; reads calendar feeds, with `rrule-temporal` and
`temporal-polyfill`, MIT). Why each was chosen is in `.kiro/specs/build-vs-buy`.

`monaco-editor` 0.58.0 (MIT) is the embedded Markdown editor for a goal's Description.
`scripts/build-monaco.mjs` bundles it with `esbuild` 0.28.2 (MIT) into
`extension/dist/monaco` (about 5 MB), and the VSIX ships that bundle with Monaco's
`LICENSE` and `ThirdPartyNotices` beside it. Both are dev dependencies of the extension,
unmodified; nothing is loaded from a network at run time.

## Authorship

One human author: Walter White, who is responsible for all of it. The only other
commit authors on `main` are `dependabot[bot]` (dependency update PRs). One branch,
`agent/97-ci-failure-linking`, also carries five commits authored as `Devin` (refs #87);
the operator squash-merged that work into `main` as #97. The AI tools in the
section above made edits on the operator's behalf, under the operator's direction, and
the operator committed them. They are not contributors with their own identity, apart
from the `Co-Authored-By` trailers named there. Two email addresses that both belong to the
same person were merged into one in the git history on 2026-11-27. Author dates were
kept.
