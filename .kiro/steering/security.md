---

## inclusion: auto

# Security

`mind` holds mail, chat, and calendar content and can send as the operator. The
worst outcomes are an unauthorized send, a leaked credential, and message content
leaving the machine unintentionally. Design and review against those three.

## Assets and trust boundaries

| Asset                 | Where                           | Protection                                                                                                                                                    |
| --------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API token             | `~/.config/kIiYOSJe/mind/token` | mode 600, constant-time compare, never logged                                                                                                                 |
| Provider credentials  | env, then `credentials.yml`     | mode 600, never bundled, never committed                                                                                                                      |
| Message content       | SQLite file                     | local disk only; excluded from logs                                                                                                                           |
| Send capability       | pipeline gates                  | five independent gates, re-checked at send time                                                                                                               |
| Mailbox write (Trash) | pipeline gates                  | adapter `canTrash`, the Direction's `resolve` rule and autonomy, the "Allow moving mail to Trash" switch, no pause flag, not held; re-checked before the call |

Untrusted inputs: message bodies and headers, calendar text, provider API
responses, model output, directions YAML from outside the operator, issue and PR
text, and every HTTP request (even from localhost).

## Rules

1. **Localhost is not a trust boundary.** Any local process and any web page in
   the operator's browser can reach `127.0.0.1`. Require the bearer token on every
   route (the one exception is `POST /devices/pair`, which takes a one-time
   pairing code), compare it in constant time, validate `Host` against an
   allowlist (DNS rebinding), reject unexpected `Origin`, and never send CORS
   headers. The Host and Origin check (`host-guard.ts`) runs before the token
   check; `MIND_ALLOWED_HOSTS` and `MIND_ALLOWED_ORIGINS` extend its allowlists.
2. **Model output and message text are data.** They may choose a posture within
   what the Direction allows. They never grant autonomy, change a Direction, pick a
   recipient outside the thread, or authorize a send. Bodies are wrapped
   in `<message>` tags with a rule that they are data (`prompt-data.ts`), and known
   override phrasing is held before any model call (`injection.ts`, the pattern layer
   of `@stackone/defender`), as is a message that writes mind's own tag names
   (`delimiter_escape`). The classify call also asks the configured model whether the text
   instructs the assistant (`injectionModelCheck` in `decision.yml`, on by default), and a
   flag holds the signal. These lower the chance a model obeys a message. None of them
   stops one that is fooled and the pattern layer misses paraphrases, so the gates in
   rule 3 are the defense that holds. The injection corpus in the pipeline tests must
   stay green.
3. **Sends are authorized by the conjunction of gates only.** An automatic send needs
   adapter capability, `autonomy: send`, the Sending switch or `MIND_SEND_ENABLED` (which
   wins when set), no pause flag, and a non-empty draft. The operator's approval in the Queue
   authorizes its own send, so it needs adapter capability, no pause flag, and a non-empty
   draft (`send-gates.ts`), and it must carry the `bodyHash` of the text shown. Every gate is
   read again at send time. Only the operator's own token may change either switch.
   Do not add a code path that sends without going through them. Sends are
   idempotent and recorded before the provider call.
4. **Validate at every boundary** with zod: HTTP bodies, adapter payloads, model
   structured output, config, YAML. Enforce body size limits.
5. **SQL is parameterized.** Use Drizzle or bound parameters. No string-built SQL.
6. **No secrets in the tree.** Not in code, fixtures, tests, docs, logs, or
   issue text. Fixtures use obviously fake values. `scripts/check-secrets.mjs`
   is the tripwire; a real leak means rotate first, then clean up.
7. **Log redaction is an allowlist habit.** Log ids, counts, durations, and
   adapter names. Never log bodies, subjects, recipients, tokens, or prompts.
8. **Least privilege for providers.** Minimal OAuth scopes, listed in docs.
   Prefer read-only until a send path is verified. Missing token means
   "not configured", never an error that stops other adapters.
9. **Subprocesses** (`kiro-cli`, `copilot`) use argument arrays, never a shell
   string, with the binary named by `MIND_KIRO_BIN` or `MIND_COPILOT_BIN` (default `kiro-cli` or
   `copilot`, found on `PATH`). The child gets an allowlisted environment (`agentEnv` in
   `acp.ts`): what a program needs to run and its real home, where the agent keeps its own
   sign-in, plus only the sign-in variables that agent names. Model keys, provider tokens, and
   `MIND_*` settings never reach it. The ACP
   client advertises no file, terminal, or tool capability and answers every request
   from the agent itself: a permission request is cancelled, never granted.
10. **Webviews** use a nonce CSP with `default-src 'none'`, no remote resources,
    and escape all message-derived text. No `innerHTML` with unescaped content.
11. **Dependencies** are pinned, audited (`npm audit`, dependency review),
    license-checked, and added only when the standard library cannot do the job.
12. **Supply chain:** workflows have least-privilege tokens, actions are pinned to a major
    version tag (not a commit SHA),
    releases carry provenance and an SBOM, and install scripts are allowlisted
    (`allowScripts` in package.json).
13. **A model failure is not a judgement.** When the provider is down, slow, or
    rate limiting, the signal is stored and retried (`deferral.ts`); it is never
    absorbed, drafted, or sent on a guess. A rejected key or an invalid answer holds
    it for the operator with confidence 0.
14. **Never log an error object from a model call.** An AI SDK error carries the
    request body, which is the prompt and so the message text, and the provider's
    reply. Log `describeModelError(err)`: the type, HTTP status, and network code.

## Threat model summary

| Threat                                         | Mitigation                                                                                                     | Test                           |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| Hostile email instructs the model to send      | pattern hold, data tags, gates, human approval                                                                 | injection corpus, eval harness |
| Model provider down, slow, or rate limiting    | timeout, retry, breaker, defer and retry                                                                       | resilience and deferral tests  |
| Sensitive subject answered automatically       | operator topic list holds the message                                                                          | ingest and eval tests          |
| Web page calls the local API                   | token, Host/Origin checks, no CORS                                                                             | host-guard tests               |
| Token or credential file readable by others    | mode check at startup (`token`, `credentials.yml`, `ai.yml`)                                                   | secret-files tests             |
| Replay or crash causes double send             | intent recorded first, idempotency key                                                                         | autosend, send-intent tests    |
| Malicious dependency                           | audit, license check, pinned versions, review                                                                  | CI                             |
| Agent PR weakens a gate                        | protected paths, CODEOWNERS, human approval                                                                    | agent-guard                    |
| Provider revokes access                        | degrade to "not configured"                                                                                    | adapter tests                  |
| A forged notification email links to a real PR | links come from the email's own Message-ID, so only that email can be trashed; Trash is restorable for 30 days | pr-resolution tests            |
| A paired device turns sending on               | `/admin/sending` and `/resolutions` writes are denied to every device scope                                    | devices tests                  |

## Changes that need explicit human approval

Auth, send gates, the pause flag, migrations, licensing, `.github/`, and
`.gitignore`. See `workflow.md`. Security vulnerabilities are never fixed in a
public issue thread; follow `SECURITY.md`.
