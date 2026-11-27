# Tasks — use a public library where one fits

- [x] 1. Injection scan: `@stackone/defender` Tier 1 (`injection-detection`)
- [x] 2. Word matching: `stemmer` and `Intl.Segmenter` (`text-match.ts`, `match.ts`, `sensitive.ts`)
- [x] 3. Model calls: timeout, retry with backoff, circuit breaker, concurrency cap with `cockatiel`; settings in `resilience.yml`
- [x] 3a. Hold a signal and retry it later when the provider is down (`deferral.ts`, `deferred-retry.ts`): stored as `new`, retried after 1 min doubling to 1 h, 8 tries, then escalated with the reason
- [x] 3b. `/health` reports the circuit state, calls running and queued, and signals held
- [x] 4. Quote and signature stripping: `email-reply-parser` chosen on 15 synthetic cases (13 against 6 and 9)
- [ ] 4a. Run the same comparison on a week of real mail shapes (redacted) before trusting the 13 of 15; the cases are synthetic
- [x] 4b. Forwarded message: read (note, then forwarded name, date, subject, and up to 1,500 characters of its text, keeping its start and end; a forward marker inside a quoted reply chain is ignored), flagged `forwarded`. Legal disclaimer: removed only from the end of the text, and only a paragraph that announces a notice or carries two boilerplate phrases, flagged `disclaimer`. Calendar bodies are not normalized. Both flags are booleans on `signal.processed` (`normalize.ts`, `normalize-forward.test.ts`) Outlook forwards with no marker line are read as forwards when the subject starts with `FW:` or `Fwd:` (`normalize-forward.test.ts`).
- [x] 5. Deadline grounding with `chrono-node` against `receivedAt`
- [x] 5a. Covered by ingest tests that fail without the grounding (a 2023 model date, and a date from the text). The evaluation set scores disposition, not dates, so it is not the place for it
- [x] 6. Address parsing with `email-addresses` in the Gmail mapper (Outlook needs none)
- [x] 7. iCalendar with `node-ical`: TZID, RRULE, EXDATE, hostile rules
- [ ] 7a. Run it against a real ICS feed from your calendar
- [x] 8. ACP: the SDK was evaluated and not adopted yet; the client now refuses requests from the agent
- [ ] 8a. Re-evaluate `@agentclientprotocol/sdk` against the real Kiro and Copilot agents
- [x] 9. HTML email: remote images are blocked by the inherited CSP (by reading)
- [ ] 9a. Confirm it in a running VS Code with a message that has a remote image
- [ ] 10. Re-run this audit before each release; add rows for new hand-written code
