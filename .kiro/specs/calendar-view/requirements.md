# Requirements — calendar view

## Introduction

Calendar events already enter the ledger as `kind='event'` signals: the
calendar adapter emits upcoming events across every Google calendar and iCal
feed, the pipeline stores them with `Starts:`/`Ends:` lines, and the Digest's
Time-sensitive section shows the ones whose prep window has opened. But there
is no place to _see the calendar_: "what does tomorrow look like, and what do
I need to walk into it prepared for?" is unanswerable without opening a real
calendar app.

This spec adds a read-only agenda screen. It follows the product rule that
nothing is pushed: the view is seen when the operator opens it.

## Requirement 1 — The agenda route

1. `GET /calendar?from=&to=` SHALL return the upcoming events as
   `{ snapshot: { at } | null, events: [...] }`. `from`/`to` are ISO datetimes;
   the defaults are now and now+14 days. Malformed values are 400.
2. The route SHALL read the ledger (`kind='event'` signals), never the network:
   no `listEvents` call per request. `snapshot` comes from the calendar
   adapter's `calendarSnapshot()` and reports `{ at }` only.
3. Events SHALL be deduplicated by the same `start|title` key `meetingItems`
   uses — the same meeting on three calendars is one row whose `sources` lists
   the distinct `<account>:<calendarId>` thread ids — and events failing
   `stillOnCalendar` SHALL be excluded. Events sort by start.
4. Each event SHALL carry `id` (the representative signal), `startsAt`,
   `endsAt` (one hour after start when `Ends:` is absent), `title`, `location`,
   `organizer`, `attendees`, `sources`, `needsPrep`, and `prep.signals`.
5. `prep.signals` SHALL be non-`event` signals whose `sender` exactly equals
   the organizer or one of the attendees, received within the last 30 days,
   with disposition `new` or `escalated`. Name/title matching is out.
   `needsPrep` SHALL be true when the prep window is open per `prepDueAt` and
   `MeetingSettings`, and the event has not ended.
6. When no calendar adapter is configured the route SHALL return
   `{ snapshot: null, events: [] }`.

## Requirement 2 — The Calendar screen

1. A `Calendar` section SHALL exist in the sidebar (`mind.calendar`), with a
   segmented range control: Today, Work week (Mon–Fri of the current week),
   Week (next 7 days), Multi-week (next 4 weeks). Default: Work week.
2. Events SHALL be grouped by local day; each row shows the local start–end,
   title, location, source-calendar count, and a prep badge. Clicking a row
   SHALL open `mind.signal.open` for the representative signal.
3. A needs-prep toggle SHALL filter the selected range to events with
   `needsPrep`.
4. The header SHALL show the snapshot age (`ago(snapshot.at)`), or say no poll
   has happened — honest staleness, no cutoff.

## Requirement 3 — What this is not

1. Read-only: no calendar writes (`OutboundEvent`/`createEvent` untouched).
2. Plan items (`plannedFor`, time blocks) are NOT merged in — "my plan" and
   "the world's schedule" stay separate.
3. No fuzzy attendee/prep matching, no recurring-event master/instance UI
   beyond what stored signals already are.
4. No changes to ingest, `meetingItems`, the Digest time-sensitive section, or
   send gates. No Android surface in v1.
