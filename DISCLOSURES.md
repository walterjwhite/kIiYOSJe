# Disclosures

This file must be complete before submission. Entries marked TODO need the
author's knowledge; do not guess.

## Official APIs used

Only official, documented, user-authorized APIs, each with the operator's own credentials.

| Integration     | API                                                                | Scopes                            | Docs |
| --------------- | ------------------------------------------------------------------ | --------------------------------- | ---- |
| Gmail           | Gmail API                                                          | `gmail.modify` (read, drafts, send, Trash; no permanent delete), from `packages/adapters/src/google/auth.ts` | TODO |
| Outlook         | Microsoft Graph                                                    | `Mail.ReadWrite`, `Mail.Send`, `offline_access` with a refresh token; `.default` with client credentials (`packages/adapters/src/outlook/auth.ts`) | TODO |
| Calendar        | Google Calendar API or an ICS URL the operator provides            | `calendar` (same Google token as Gmail); none for an ICS URL | TODO |
| Jira (read-only) | Jira Cloud REST API v3 on the operator's own site, with their own API token | the operator's own account and API token (HTTP Basic); read-only calls (TODO: confirm exact token scopes) | TODO: record the pages and date checked, see `.kiro/specs/jira-adapter` |
| Google Messages | Matrix client API of the operator's own `mautrix-gmessages` bridge | bridge access token               | TODO |
| Models          | the operator's configured provider (default: local Ollama)         | n/a                               | TODO |

The project does not claim provider verification, certification, or partnership.
It does not support Teams.

## External programs and downloaded files

| Item                 | How it is used                                                                                                                                   | Source                                        | License                                              |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------- | ---------------------------------------------------- |
| Piper text to speech | Run by the operator-installed `piper` command as a separate process to render the spoken summary. No Piper code is in this repository. Optional. | <https://github.com/OHF-Voices/piper1-gpl>    | GPL-3.0 (program); not distributed with this project |
| Adapter packs (optional) | Programs the operator installs themselves, run by mind as separate processes only after the operator enables them. mind ships none and has not reviewed any. | Chosen and installed by the operator | The pack author's, shown before install |
| Chatterbox (optional) | Run by `scripts/demo-video/lib/say-clone.py` in a Python environment the operator installs, to speak the demo narration in a voice cloned from a sample the operator provides. Weights download from Hugging Face on first use. Not distributed with this project. | <https://github.com/resemble-ai/chatterbox> | MIT |
| Piper voice files    | Downloaded once, only when the operator names a voice and leaves "Download voices" on, from the public `rhasspy/piper-voices` repository.        | <https://huggingface.co/rhasspy/piper-voices> | Per voice; see each voice's model card               |

The download is the only network use the audio feature adds. It is documented
in README "Audio summary (Piper)" and can be turned off in Settings.

## Pre-existing code

TODO: list any code, tooling, or content that existed before the submission
window, with file paths and origin. If none, write "None."

## AI-generated code

TODO: state which parts were written with AI assistance (tool and model), with
file paths or directories. Specs, steering, and hooks under `.kiro/` and most of
the source were produced in Kiro sessions; confirm and list precisely. From the
Gemini agent workflow onward, PRs opened by `.github/workflows/gemini-agent.yml`
carry the `ai-generated` label and name the run; list them from the label.
The workflow uses the official Gemini API (Google AI Studio) with the maintainer's
own key, through Google's `run-gemini-cli` action. It is development tooling and
is not part of the shipped product.

## Borrowed snippets

TODO: list any code or text copied from another project, with path, source URL,
and license. If none, write "None."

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

TODO: list contributors. State any contributor honestly; do not claim sole
ownership if it is not accurate.
