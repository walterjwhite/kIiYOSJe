# Tasks — UX improvements pass

- [x] 1. Spec: requirements above
- [x] 2. Shared table filters: `num`/`date` modes with `= ≠ < ≤ > ≥` + value input
       in webview-base.ts; tests
- [x] 3. Nav active state: SectionPanel reports the front panel's viewType, nav
       highlights the matching row, non-section panels clear it; nav tests
- [x] 4. Digest sections → sortable/filterable tables (time-sensitive, new signals,
       filed mail, moved to trash) incl. `rule` on Resolution for the
       acknowledge-trashed label; digest-view tests
- [x] 5. Model Trace: data-filter attrs on both dynamic tables + filtercell marking;
       clickable stat cards narrowing the table; trace tests
- [x] 6. Learnings: compact sortable table for files + LearningFilePanel detail
       (metadata, body, Edit file); problems still listed
- [x] 7. Acknowledge → Trash: `acknowledgeTrash` in sending.yml + env override +
       /admin/sending + Settings toggle; pipeline `trashOnAcknowledge` gated on
       switch/canTrash/pause/held; route wiring; resolution label; tests
- [x] 8. Activity: `activityDir()` in core config; nightly job appending a dated
       section to `<yyyy>/<mm>.<Month>/<monday-date>`; `GET /activity`; ActivityPanel
       + nav item below Learnings; tests
- [x] 9. Perf: parallel Analytics fetches; SectionPanel render-signature skip on
       the heavy panels
- [x] 10. Time-range selector: shared active style on Signals/Model Trace/System
        Events/Analytics
- [ ] 11. CHANGELOG, USAGE, README as needed; full gates (lint, tests, license,
        secrets); commits
