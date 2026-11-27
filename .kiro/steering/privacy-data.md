---

## inclusion: auto

# Privacy and data handling

The operator's mail and messages are the product's raw material and its biggest
liability. Collect little, keep briefly, send out only what the one declared
egress needs, and let the operator delete or export everything.

## Data inventory

| Data                                 | Location                              | Retention                            | Leaves the machine?                                                                           |
| ------------------------------------ | ------------------------------------- | ------------------------------------ | --------------------------------------------------------------------------------------------- |
| Signals (normalized message content) | SQLite                                | `MIND_RETENTION_DAYS`                | Only the text of a signal in a classifier or drafting prompt to the configured model provider. A learning run also sends short excerpts (about 300 characters each) of up to 8 recent messages from one sender, with the operator's replies to them, when it drafts a Direction, and of up to 8 corrections for one Direction (the message, the draft mind wrote, and what the operator wrote instead) when it drafts a learning |
| Thoughts, actions, events            | SQLite                                | rows stay; `actions.original_body` (the first draft kept for learning) is redacted after `MIND_RETENTION_DAYS` | No                                                                                            |
| Directions                           | `~/.config/kIiYOSJe/mind/directions/` | operator-owned                       | No                                                                                            |
| Learnings                            | Markdown under `learnings/`           | operator-owned                       | Yes: the text of each applicable learning is added to classifier and drafting prompts         |
| Goal charter turns                   | SQLite                                | same as signals                      | Yes: operator answers for a linked goal are added to classifier and drafting prompts          |
| Learning window                      | `learning.yml` in config             | operator-owned                       | No                                                                                            |
| Sending switches                     | `sending.yml` in config              | operator-owned                       | No                                                                                            |
| Knowledge base extension (separate product) | its own store in VS Code's extension storage (LanceDB) | its own; mind's retention does not reach it | Not by mind. It reads full signal bodies from the local `/stream` routes, embeds them with local Ollama, and in `@knowledge` chat sends retrieved excerpts to the chat model you select there, which can be a cloud model |
| Fixture candidates                   | `eval-candidates.json` in the data directory (mode 600) | operator-owned; delete any time | A signal you pulled out of the digest is sent to the configured model to be rewritten as an invented message. `eval-candidates.real.json` (development only, `MIND_DEV_REAL_FIXTURES`) keeps real text and is never produced in production |
| Sensitive topics                     | `sensitive.yml` in config             | operator-owned                       | Topic names go into the classifier prompt (names only, never the keywords)                    |
| Model call settings                  | `resilience.yml` in config            | operator-owned                       | No                                                                                            |
| Signals held for the model           | SQLite                                | until processed, then as signals     | Sent to the model provider when retried, like any signal                                      |
| Focus, triage, and digest settings   | `focus.yml`, `triage.yml`, `digest.yml` in config | operator-owned                       | No, except the digest interests, which go to the model only as the instruction for a summary you request |
| Meeting settings                     | `meetings.yml` in config            | operator-owned                       | No                                                                                            |
| Filed signals                        | SQLite                                | same as signals until retention removes them | Same as any signal: classified before it is filed                                             |
| Conversations                        | SQLite (`goal_conversations`), `clarify.yml` | same as signals; settings operator-owned | Yes, when a reply is not plain thanks: the reply text (up to 4,000 characters), the numbered questions still waiting, and any goal guidance go to the configured model to classify it |
| Open questions on a goal             | SQLite (`goal_questions`)             | same as signals unless kept as audit | Yes, when you press Suggest more: the goal title and notes and about 2,000 characters of one linked signal go to the configured model. Questions you send go out as a reply you approve |
| Adapter packs                        | `<config dir>/adapters/<id>/`, `adapters.yml` | until you remove them | Only if the pack sends it: a pack is code you installed, mind has not reviewed it and cannot see where it sends what it reads. It gets the messages it reads, the drafts it is asked to send, and its own credentials section, nothing else |
| Credentials, token                   | `~/.config/kIiYOSJe/mind/`            | until revoked                        | Credentials go only to their own provider                                                     |
| Logs                                 | `mind.log` in the data directory (JSON mode) or stdout; `server.log` when `scripts/build-server.sh` starts the server | operator-owned; not rotated by mind | No, and contain no content                                                                    |
| Status file                          | `status.json` in the data directory (mode 600) | rewritten on change; removed by `mind purge` | No. Counts, adapter ids, and flags only                                                       |
| Backups, snapshots, exports          | `backups/` (nightly copy, 14 kept; `pre-migration-*.db`), `snapshots/` (`mind snapshot`), the file `mind export` writes | operator-owned; `mind purge --all` removes backups and snapshots | No                                                                                            |
| Paired devices                       | SQLite (`devices`, `pairing_codes`)   | until revoked; codes expire in 10 minutes | No. Only a hash of each device token and pairing code is stored; export leaves the hashes out |
| Audio summary                        | `data/audio/` (WAV and its text), `data/voices/` | re-made when the summary changes; `mind purge` removes audio | No. A voice model file may be downloaded from huggingface.co once, when the setting allows it; no message content is sent |
| Other settings                       | `decision.yml`, `autolink.yml`, `audio.yml`, `display.yml`, `notifications.yml` in config | operator-owned | No                                                                                            |

Keep this table current whenever a column, file, or adapter is added.

## Rules

1. **One deliberate egress:** classifier and drafting calls to the configured
   model provider. It must stay visible in config. Local Ollama is the default so
   egress can be zero. Any other outbound call needs a spec and an explicit
   decision.
2. **Minimize prompt content.** Strip quoted history and signatures, truncate,
   and include only fields the task needs. Learnings and goal charter answers are
   capped at 4,000 characters per call and are the operator's own text; the docs
   warn against secrets and real personal data in them. A redaction marker left by
   retention is never sent. Never include credentials, other
   people's addresses beyond the thread, or attachments unless a Direction needs them.
3. **No content in logs, errors, metrics, or issue reports.** Error messages the
   operator may paste into a bug must be safe by construction. A model call's error
   object carries the prompt, so it is logged as type, status, and code only.
4. **Retention is enforced,** not advisory. The default is 30 days. After that a job (every
   6 hours) replaces the body of a signal, the turns and draft of a charter, and the first
   draft kept for learning with a redaction marker. The rows stay: sender, subject,
   summary, decisions, events, and the draft replies in `actions`. `mind purge` removes
   everything.
5. **Operator controls:** `mind export`, `mind purge`, backup, and restore exist
   and are tested. Purge removes the database, status file, and caches.
6. **Provider terms:** before enabling a cloud model, the operator should know
   the provider's data-use terms. Docs state which providers receive content.
7. **Fixtures and demo data are synthetic.** Never commit real messages, names,
   or addresses, including in screenshots and the demo video.
8. **Backups inherit sensitivity.** The `backups/` and `snapshots/` directories are created
   mode 700, and the pre-migration copy and the export file are mode 600. The docs say they
   contain message content.
9. **Multi-user is not supported.** Do not add shared-state features without the
   ownership decision recorded.
10. Do not describe the project as encrypting data at rest unless it does.
    The honest statement today: protected by file permissions and disk encryption
    the operator provides.
