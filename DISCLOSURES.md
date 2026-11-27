# Disclosures

This file must be complete before submission. Entries marked TODO need the
author's knowledge; do not guess.

## Official APIs used

Only official, documented, user-authorized APIs, each with the operator's own credentials.

| Integration      | API                                                                         | Scopes                                                                                                                                             | Docs                                                                    |
| ---------------- | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Gmail            | Gmail API                                                                   | `gmail.modify` (read, drafts, send, Trash; no permanent delete), from `packages/adapters/src/google/auth.ts`                                       | TODO                                                                    |
| Outlook          | Microsoft Graph                                                             | `Mail.ReadWrite`, `Mail.Send`, `offline_access` with a refresh token; `.default` with client credentials (`packages/adapters/src/outlook/auth.ts`) | TODO                                                                    |
| Calendar         | Google Calendar API or an ICS URL the operator provides                     | `calendar` (same Google token as Gmail); none for an ICS URL                                                                                       | TODO                                                                    |
| Jira (read-only) | Jira Cloud REST API v3 on the operator's own site, with their own API token | the operator's own account and API token (HTTP Basic); read-only calls (TODO: confirm exact token scopes)                                          | TODO: record the pages and date checked, see `.kiro/specs/jira-adapter` |
| Google Messages  | Matrix client API of the operator's own `mautrix-gmessages` bridge          | bridge access token                                                                                                                                | TODO                                                                    |
| Models           | the operator's configured provider (default: local Ollama)                  | n/a                                                                                                                                                | TODO                                                                    |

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

None. The project was built from scratch inside the submission window. The first commit is `77be98b`, dated 2026-11-14.

## AI-generated code

AI tools were used throughout. They are development tooling and none of them is part
of the shipped product. The one runtime model call is the configured provider, described
in `privacy-data.md`. The operator (Walter White) chose the thesis, wrote the Directions,
directed every session, and reviewed and merged all changes. The model name used in each
session was not recorded, so it is not listed.

| Tool                | Used for                                                                                                        | Evidence in this repository                                                                                                                                                                      |
| ------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Kiro                | Main tool. Specs, steering, and hooks under `.kiro/`, and most of the source, tests, and docs.                  | `.kiro/specs/` (24 specs), `.kiro/steering/`, `.kiro/hooks/`. Kiro sessions leave no per-commit trailer, so the source is not attributed file by file.                                           |
| Gemini CLI          | Augmenting Kiro while building adapters, and code review. Also the automated issue-to-PR workflow.              | `.github/workflows/gemini-agent.yml` (set up in `f4a5a09`, retry logic in `98b5916`). Its PRs carry the `ai-generated` label and branch names `agent/<issue>-<slug>`. See the note below.        |
| GitHub Copilot CLI  | Augmenting Kiro while building adapters, and code review. Also a second, manually started issue-to-PR workflow. | `.github/workflows/copilot-agent.yml`.                                                                                                                                                           |
| Devin               | Augmenting Kiro while building adapters, and code review.                                                       | None in the repository. Stated by the operator.                                                                                                                                                  |
| Freebuff (Codebuff) | Augmenting Kiro while building adapters, and code review.                                                       | Six commits carry `Co-Authored-By: Codebuff <noreply@codebuff.com>`: `03efeb7` (2026-11-18), `dc901f3` (2026-11-21), `cebc2c4`, `830ceaa`, `10b0a1c`, `512ffeb` (2026-11-22; the goal charters). |

Where the tools touched the code:

- **Adapters** (`packages/adapters/src/`: Gmail, Outlook, Google Messages, Calendar, GitHub,
  Jira, the shared Google OAuth code, and adapter packs): written with Kiro and
  augmented by the other tools above. The per-tool split inside these files was not
  recorded.
- **Goal charters** (`packages/pipeline`, the extension charter tab, and
  `.kiro/specs/goal-charters`): the four commits listed above carry the Codebuff trailer.
- **Code review:** the review fixes of 2026-11-26 (`dc6f5b7`, `e58e1de`, and their docs
  commits) followed review by AI tools. Which tool found which issue was not recorded.
- **Agent workflows:** `gemini-agent.yml` and `copilot-agent.yml` send issue text and the
  files the agent reads to Google's Gemini API or GitHub's Copilot service, with the
  operator's own key or seat. The Gemini workflow uses Google's `run-gemini-cli` action.
  They are limited as described in `.kiro/steering/workflow.md`.

Agent workflow output: `gh pr list --label ai-generated --state all` returned no pull
requests on either this repository (then hosted under a private org) or a separate
repository that held only the privacy policy (checked 2026-11-27). Neither
repository has a PR from an `agent/<issue>-<slug>` branch. The agent workflows are
therefore set up in the repository, but no merged change came through them. The
Gemini, Copilot, Devin and Freebuff work happened in the operator's own sessions, and
the operator committed it.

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
commit authors are `dependabot[bot]` (dependency update PRs). The AI tools in the
section above made edits on the operator's behalf, under the operator's direction, and
the operator committed them. They are not contributors with their own identity, apart
from the `Co-Authored-By` trailers named there. Two email addresses that both belong to the
same person were merged into one in the git history on 2026-11-27. Author dates were
kept.
