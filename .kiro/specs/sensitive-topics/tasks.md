# Tasks — sensitive topics and word matching

- [x] 1. Settings with defaults and validation (`sensitive-settings.ts`)
- [x] 2. `GET/PUT /admin/sensitive`
- [x] 3. Settings section in the extension
- [x] 4. Keyword and model-tag detection (`sensitive.ts`), whole words, stemmed
- [x] 5. Hold in `ingest()` after `decide()`; names recorded, never text
- [x] 6. Stemmed phrase matching for topic, project, and `matchPrompt` (`match.ts`, `text-match.ts`)
- [x] 7. Evaluation fixtures: sensitive topic held, stemmed scope match
- [x] 8. Update `privacy-data.md` (data inventory: `sensitive.yml`) and `product.md` (policy steering: needs `human-approved-scope`)
- [x] 9. The classifier prompt lists the operator's topic names and asks for exact tags (classify prompt version 2). Four fixtures marked `liveCheck` need a `--live` run before this is trusted
- [x] 10. Classify prompt version 5: tag a topic only when the message involves its substance, not routine mentions (issue #24)
- [ ] 11. Per-Direction topic lists, if the global list proves too blunt
- [ ] 12. Measure holds per topic in `/metrics` once there is real traffic
