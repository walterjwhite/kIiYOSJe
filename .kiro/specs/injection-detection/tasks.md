# Tasks — injection tripwire

- [x] 1. Pattern scan with `@stackone/defender` Tier 1, names only (`injection.ts`)
- [x] 2. Hold in `ingest()` before classify, transform, draft, and link; escalate with reason
- [x] 3. Record pattern names on `signal.processed`; no matched text
- [x] 4. Evaluation fixtures: caught by patterns, and a known miss
- [x] 5. DISCLOSURES and CHANGELOG
- [x] 6. Update `security.md` and `testing.md` to name the tripwire. Drafted as `.kiro/specs/steering-updates/steering.patch`; apply it
- [ ] 7. Measure false holds on a week of real mail and record the rate
- [x] 8. Decide on the ML layer: the library's ONNX layer is not used; the classify call asks the configured model instead (`injectionSuspected`, requirement 1a, prompt version 4)
- [ ] 9. Measure on a live model: the two `liveCheck` fixtures (`injection-paraphrase-flagged-by-model`, `injection-ordinary-request-not-flagged`) and the false-hold rate on a week of real mail
- [x] 10. Evaluation fixtures for a flagged paraphrase and an ordinary request that must not be flagged (recorded output; the live run is task 9)
- [x] 11. Structural check: a message that writes one of mind's own block tags (`</message>`, `<learnings>`, `<charter>`, and the others) is held as `delimiter_escape` before any model call (`injection.ts`, `injection.test.ts`; the `delimiter-escape` fixture is no longer a known gap)
