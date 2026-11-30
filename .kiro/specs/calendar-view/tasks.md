# Tasks — calendar view

- [x] 1. `calendarAgenda` in `@mind/pipeline` (`calendar-events.ts`): window filter, `start|title` dedupe with `sources`, `stillOnCalendar`, exact-match prep, `needsPrep`; exported via index
- [x] 2. `GET /calendar?from=&to=` in `packages/server/src/routes/calendar.ts`, mounted in `app.ts` with the shared snapshot dep; route tests incl. no-adapter case
- [x] 3. `extension/src/calendar-view.ts` pure helpers (`rangeBounds`, `groupByDay`, `eventTimeLabel`) + unit tests
- [x] 4. `extension/src/calendar-panel.ts` + `mind.calendar` command + `Calendar` nav item and icon; host tests through the real routes
- [x] 5. `.kiro/specs/calendar-view/` + `CHANGELOG.md`
