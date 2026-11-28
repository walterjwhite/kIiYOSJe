# Requirements — UX improvements pass

## Introduction

A batch of screen-level improvements asked for together: the sidebar should say which
screen is open, the shared table filters should compare numbers and dates, the Digest
sections should be tables, Model Trace should filter like everything else, Learnings
should stop being one huge list, Acknowledge should be able to move mail to Trash behind
a switch, mind should keep a weekly Activity file the operator can read and edit, and
switching screens should stop feeling slow.

Nothing here changes what the server stores or the gates a write must pass. The
Activity file is notes, not data: it lives outside the database, is regenerated
nightly, and is the operator's to edit.

## Requirement 1 — Active screen in the sidebar

1. The sidebar row for the screen currently open SHALL carry a persistent active
   style — a tinted background and the accent edge — distinct from the hover style.
   It SHALL work for top-level items and for children inside a group.
2. Opening a screen that is not a sidebar section (a goal, signal, or item detail)
   SHALL clear the highlight rather than leave a stale one.
3. The highlight SHALL follow the panel that is actually in front, including when a
   panel is revealed after being hidden.

## Requirement 2 — Number and date filter operators

1. A `th` MAY declare `data-filter="num"` or `data-filter="date"`. Its filter popup
   SHALL offer `=`, `≠`, `<`, `≤`, `>`, `≥` against a value the operator types, in
   addition to the existing `enum` (`=`/`≠`) and `text` (contains) modes.
2. The compared value SHALL be the cell's `data-sort-value` when present, else its
   `data-filter-value`, else its text. `num` compares as a number; `date` compares as
   a parsed date/time (ISO sort values compare correctly).
3. Active filters SHALL show as chips with the operator's wording, AND across columns
   exactly as today, and a cell whose value cannot be parsed SHALL simply not match a
   numeric/date comparison.
4. Existing `enum` and `text` columns SHALL be unchanged, and every table that gains
   `num`/`date` headers gets the behavior for free through the shared script.

## Requirement 3 — Digest sections as tables

1. Time-sensitive, New signals, Filed mail, and Moved to Trash SHALL render as
   `table.sortable` on the Overview and on their own section pages, with sortable
   headers and `data-filter` columns (dates and enums where they apply), replacing
   the card lists.
2. Clicking a row SHALL do what clicking the card did: open the signal, or the goal
   where the card offered that. Per-item actions (View, Acknowledge, Move to Map,
   Dismiss, Restore, Clear) SHALL remain as buttons in the last cell, and the section
   bulk actions SHALL be unchanged.
3. Moved to Trash SHALL distinguish a rule-driven move ("Pull request merged") from
   one the operator made by acknowledging ("Acknowledged — moved to Trash"), via the
   resolution's recorded rule.

## Requirement 4 — Model Trace filters and interactive stats

1. The model-calls table and the processed-signals table SHALL offer the shared
   cell filters: dates on When, enums on Step/Direction/Outcome/Matched by/Result,
   numbers on Time/Tokens/Model calls/Model time, text on Signal/Model/Went to.
2. The stat cards above the diagram SHALL be clickable where a filter makes sense:
   signals processed, used a model, no model call, model calls, and failed calls each
   narrow the table below; the clear chip removes the narrowing. Avg latency is a
   measurement, not a set — it SHALL NOT filter.
3. Clicking a stat SHALL say what it filtered (the existing filter label/chip
   treatment), and the graph's own node/edge/destination filters SHALL keep working
   unchanged.

## Requirement 5 — Learnings as one table with detail screens

1. The Learnings screen SHALL render everything it lists — learnings files,
   files that failed to load, suggested and answered Direction proposals, AI
   explanations, and reclassifications — in a single `table.sortable` with a
   Type column distinguishing them (`mine`, `problem`, `suggested`,
   `already answered`, `AI explanation`, `moved`) plus When, Item, Direction,
   and Detail columns. Every column SHALL be sortable and filterable.
2. Clicking a row SHALL open the matching detail: the learning's own panel
   (metadata, full body, path, Edit file) for a file, the proposal detail
   (evidence, Accept/Reject, next-step YAML) for a suggestion, and the file
   itself for a problem.
3. Panels SHALL NOT carry documentation prose — what the Type values mean or
   when the learning loop runs belongs in USAGE.md and learnings/README.md,
   not in the UI.

## Requirement 6 — Acknowledge can move mail to Trash (opt-in)

1. `sending.yml` SHALL gain `acknowledgeTrash` (default off), settable from Settings
   as "Acknowledge moves mail to Trash", with `MIND_ACK_TRASH_ENABLED` as the
   environment override that locks the switch, matching the other two.
2. `POST /signals/:id/acknowledge` SHALL, after the usual acknowledge, attempt the
   Trash move only when the switch is on AND the adapter can trash AND the pause flag
   is absent AND the signal is not held (sensitive topic or injection flag). The
   operator's click is the approval — the Direction's autonomy does not apply, the
   same way a Queue approval authorizes its own send — and the "Allow moving mail to
   Trash" switch stays the gate for automatic moves only.
3. The move SHALL record a `trash` action exactly like a rule-driven one, so it
   appears under Moved to Trash with Restore, and SHALL be safe to repeat. When a
   gate stops it, the acknowledge still succeeds and the response says why.
4. Bulk acknowledges that are a side effect of closing a goal SHALL NOT trash —
   only the explicit per-signal acknowledge does.
5. Non-mail signals are unaffected: with no `canTrash` adapter the acknowledge is
   exactly what it was.

## Requirement 7 — Activity

1. The sidebar SHALL have an Activity entry directly below Learnings. It SHALL list
   the weekly activity files newest first — week, file, last modified — as a
   sortable table, and Open SHALL open the file in the editor so it can be read and
   edited.
2. Entries live at `<activity dir>/<yyyy>/<mm>.<Month name>/<monday-date>` — one
   file per week, named for its Monday, no extension, e.g.
   `2026/11.November/23`. There is no active/archived split; the date path is the
   whole organization. The directory SHALL be `~/.data/mind/activity` by default,
   overridable with `MIND_ACTIVITY_DIR`.
3. A nightly job SHALL append a dated section for the day that just ended to that
   day's week file, generated only from data mind already stores: goals worked or
   completed, signals by outcome, replies sent, mail moved to Trash, and learnings
   accepted. It SHALL be deterministic (no model call), idempotent (one section per
   date — a second run the same day changes nothing), and never overwrite or
   reorder what the operator wrote.
4. The panel SHALL refresh when shown and on demand; it does not need live events —
   the file changes once a night.

## Requirement 8 — Faster screen switching

1. `AnalyticsPanel.load()` SHALL fetch its three sources concurrently instead of
   sequentially.
2. A panel SHALL skip the DOM rebuild when a reload returns data identical to what
   is already rendered, via a shared signature check on `SectionPanel`. Panels with
   the biggest renders (System Events, Map, Queue, Learnings, Digest, Signals,
   Analytics) SHALL use it.
3. These are mitigations, not a guarantee: the stale-on-show reload stays, because
   freshness is the point. The remaining cost is VS Code swapping webview panels.

## Requirement 9 — Time-range selector affordance

1. The active choice in the shared time-range segmented control (Signals, Model
   Trace, System Events, Analytics) SHALL be visibly distinct — accent fill or
   border — not just bold text. One shared style, applied everywhere the control
   appears.
