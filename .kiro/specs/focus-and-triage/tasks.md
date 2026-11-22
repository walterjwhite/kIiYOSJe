# Tasks — focus set and triage

- [x] 1. Migration 0016: `thoughts.focused_at`, `signals.category`
- [x] 2. Settings: `focus.json` (limit, staleDays, deadlineDays), `triage.json` (filing on or off, confidence), `digest.json` (interests, mute)
- [x] 3. Pure focus rules in core: resurfacing reasons, stale goals, cap check (`focus.ts`)
- [x] 4. Server: `GET /goals` with focus, reasons, and stale; focus and unfocus with the cap; keep, later, drop; `escalateBy` editable
- [x] 5. Extension: Focus and Later buttons, a swap prompt when full, the Later toggle without a count, "Needs a look", "Still want these?", Dates…
- [x] 6. Settings view: Focus, and Adverts, news, and newsletters (filing, interests, mute)
- [x] 7. Classifier `category` (classify prompt version 3) and the filing rule in `ingest()` (`triage.ts`)
- [x] 8. Digest: `GET /digest`, mark read, move to Queue
- [x] 9. Digest summaries on request, capped at 10, stored as `transformedSummary`
- [x] 10. Digest view in the extension
- [x] 11. Evaluation fixtures: three filed, five that must not be filed, one mislabelled action
- [ ] 11a. Run `--live` to see whether the model gives the right category on the seven `liveCheck` fixtures. Filing depends on it.
- [ ] 12. Meetings: event start time on the signal, "up next" in the Queue (not decided, see requirements)
- [ ] 13. A model for resurfacing, only if the rules prove too blunt
- [ ] 14. Policy steering and docs: `product.md` (focus, filing), `privacy-data.md` (`focus.json`, `triage.json`, `digest.json`), `structure.md`. Add them to `.kiro/specs/steering-updates`.
- [ ] 15. Measure on the live week: how many filed signals the operator moved to the Queue (`signal.unfiled`). Each one is a wrong filing; raise the confidence if there are any.
