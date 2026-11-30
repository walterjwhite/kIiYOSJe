# Requirements — focus set and triage

## Introduction

The operator uses the Queue as a list of Goals with the signals that belong to each. An
unbounded list is overwhelming, and so is a stream of advertising, newsletters, and
company news mixed in with messages that need an answer. This spec keeps what is in front
of the operator small, without a rigid schedule, and sorts incoming signals by what they
need from the person and when.

It follows the product rule that nothing is pushed: everything here is seen when the
operator opens the Queue or the digest. No badge, counter, or notification is added.

## Requirement 1 — A focus set with a cap

1. A Goal MAY be marked as in focus. Goals that are not in focus are "Later".
2. The number of Goals in focus SHALL NOT exceed the operator's limit. The limit is a
   setting, default 3, from 1 to 20.
3. WHEN the operator tries to focus a Goal while the set is full THEN the server SHALL
   refuse with 409 and name the Goals currently in focus, so the operator can choose one
   to move to Later.
4. The Queue SHALL show only Goals in focus (and their sub-goals) by default. Later Goals
   SHALL be one toggle away. The toggle and the list SHALL NOT show how many Goals are in
   Later.
5. WHEN no Goal has ever been focused THEN the Queue SHALL show every Goal and say how to
   choose, so existing Goals do not vanish on upgrade.
6. A sub-goal SHALL be shown under its parent whenever the parent is shown. Focus is set on
   a Goal, and the limit counts Goals marked in focus, not their sub-goals.
7. Moving a Goal in or out of focus SHALL be one action and SHALL take effect at once. No
   date is required or asked for.
8. ~~The focus set is the batch the operator is working. The Queue SHALL offer a Focus
   mode toggle.~~ **Removed by `map-and-queue`:** the Queue is goals-only and the focus
   set is a filter (the Focus toggle), not a mode. There is no Focus mode.
9. ~~WHEN Focus mode is on and no signal linked to the focus set is awaiting action THEN
   the Queue SHALL say that everything in focus is handled and offer Next focus set. WHEN
   nothing is in focus THEN it SHALL say so and offer Next focus set. Neither shows a count.~~
   **Removed by `map-and-queue`:** the Queue no longer counts or lists linked signals, so
   there is nothing to announce as handled.
10. Terms: a **goal** is a Goal at any level (a sub-goal is a goal under another goal, to
    any depth); a **signal** is anything in the Queue, inbound or a drafted reply; the
    **focus set** is the goals being worked now.
11. Each goal SHALL have Done. Done closes the goal and takes it out of the focus set, and
    writes one `goal.done` event. WHEN the goal has open sub-goals THEN the operator SHALL
    choose: done as well, or moved up one level. WHEN signals are still waiting on it THEN
    the operator SHALL confirm that they will be marked handled, or cancel and leave the
    goal open. Confirming marks each waiting signal handled (acknowledged) and keeps its
    link to the closed goal as history; the `goal.done` event records the count. A closed
    goal is not re-opened by a later signal; that is not specified yet.
12. Next focus set SHALL offer every open goal not in focus, at any level, overdue first
    and then by deadline, with the first ones up to the limit ticked. Confirming moves the
    current focus set to Later and focuses the ticked goals.
13. A goal made by mistake SHALL be deletable from the Queue and from the goal page, after a
    confirmation that names its sub-goals. Deleting removes the goal, every sub-goal below it
    (at any depth), and their charters. Signals linked to any of them SHALL NOT be deleted:
    they are unlinked and return to the Queue. One `goal.deleted` event records counts and
    ids, not titles.
14. The goal page's Signals tab SHALL let the operator select signals and acknowledge them
    together, touching only signals linked to that goal.

## Requirement 1a — Interruptions in Focus mode

**Removed by `map-and-queue`:** there is no Focus mode, so nothing is held back. Urgent
signals appear in Map like any other unlinked signal. The `interruptions` and
`breakThroughMinutes` settings are gone from `focus.yml` and Settings.

## Requirement 2 — Later Goals resurface for a reason

1. A Later Goal SHALL be listed above the focus set when at least one of these holds:
   - a signal linked to it arrived after the operator last touched the Goal (`new_signal`);
   - its deadline (`escalateBy`) has passed (`deadline_passed`) or is within the deadline
     window (`deadline_near`, setting `deadlineDays`, default 3);
   - its review date (`reviewAt`) has passed (`review_due`).
     Goals brought back by `new_signal` SHALL be listed under "New signal arrived"; the rest
     under "Needs a look". The Digest SHALL list the signals behind `new_signal`, each with
     its goal.
2. A Goal listed for a reason other than `new_signal` SHALL say why, in words; a new signal
   is said by the section heading, and the signal itself is in the Digest.
3. A Goal SHALL leave the resurfacing lists when the operator touches it: focuses it, keeps
   it, or edits it. Touching a Goal updates its `updatedAt`.
4. Resurfacing SHALL be rule based. A model SHALL NOT decide it in this version (see
   "Not decided").
5. Resurfacing SHALL NOT notify. It is visible only when the Queue is open.

## Requirement 3 — Pruning

1. A Goal with no activity for `staleDays` (setting, default 30) is stale. Activity is the
   latest of the Goal's `updatedAt` and the receipt time of any signal linked to it.
2. A stale Goal SHALL be offered back once the Queue opens, as "Still want this?", with
   Keep, Later, and Drop. At most 3 are shown at a time.
3. Keep SHALL touch the Goal. Later SHALL remove it from focus. Drop SHALL close it
   (state `closed`) and keep its linked signals. Nothing is deleted.
4. Each choice SHALL be recorded as a `goal.pruned` event with the Goal id and the choice,
   and no title or content.

## Requirement 4 — Triage by what a signal needs

1. The classifier SHALL return a `category`: `action`, `meeting`, `news`, `newsletter`,
   `advert`, or `other`. A missing category is `other`.
2. A signal SHALL be filed (disposition `filed`), not turned into a Thought, when all hold:
   - its category is `news`, `newsletter`, or `advert`;
   - the classifier's confidence is at least `filingConfidence` (setting, default 0.85);
   - its kind is `information` or `other`, never a question, task, acknowledgement, or event;
   - it has no commitment and no deadline;
   - it matched no authored Direction (the catch-all matched), because the operator's own
     rules take precedence — except a Direction whose posture is `digest`, which opts in
     to filing: `digest` decides exactly like `absorb`, and its absorbed signals pass this
     check;
   - it was not held for a sensitive topic or for possible injection.
3. A filed signal SHALL be drafted for and sent to nobody.
4. A signal that does not meet all of these SHALL be handled as before. A wrong filing
   costs more than an extra Thought, so any doubt means no filing.
5. Filing SHALL be reversible: the operator can move a filed signal into the Queue from the
   digest, and that is recorded as a `signal.unfiled` event.
6. The signal's category SHALL be stored on the signal, and the decision SHALL be recorded
   on `signal.processed` with the reason. No message text is recorded.

## Requirement 5 — The end-of-day digest

1. The digest SHALL list the signals filed today, grouped as news and newsletters first and
   adverts last, and SHALL be pulled, never pushed.
2. The operator's interests (a settings list of words and phrases) SHALL put matching items
   under "For you", matched on whole words and word forms. A mute list SHALL move matching
   items to the end. Neither SHALL remove an item: everything filed today is in the digest.
3. The operator SHALL be able to mark today's digest as read. That SHALL set `reviewedAt` on
   each item and the digest SHALL then show nothing for today until something new is filed.
4. On request, the digest SHALL summarize the "For you" news and newsletter items, at most
   10 per request, with the configured model through the resilience policy. The summary SHALL
   be stored as the signal's `transformedSummary`, and the original SHALL stay one click away.
5. A model failure SHALL leave the items without a summary and SHALL NOT fail the digest.
6. Message text sent for summarizing SHALL be wrapped as data, like every prompt.
7. In the extension, the digest SHALL appear in the sidebar as a group — an Overview entry
   plus one entry per section (Time-sensitive, New signals, Filed, Removed) —
   and each section SHALL also open on its own page. A section page SHALL offer a bulk clear
   for its kind: Dismiss all for time-sensitive items, Mark all read for filed signals, Restore
   all for removed items inside the restore window, and Clear all to remove entries the
   operator has seen. New signals have nothing to clear. A cleared moved entry SHALL stay
   cleared (`digest.dismissed` on the trash action's id); the email itself stays in the
   mailbox's Trash, and a move still waiting for approval SHALL never be cleared this way.

## Requirement 5a — Sender fatigue suggestions

1. When one sender accounts for at least three `signal.unfiled` events inside 30 days,
   the digest SHALL show an advisory suggestion naming the sender and the count, with
   the unsubscribe link when the most recent pulled message carried one.
2. Pulls whose message matches a muted digest interest SHALL NOT count toward a
   suggestion, and a suggestion the operator dismissed SHALL NOT return.
3. The suggestion SHALL be advisory only: it SHALL open the sender's page only when the
   operator asks, SHALL send nothing, and SHALL NOT change filing, muting, or autonomy.

## Requirement 5b — Agent activity on a Goal

1. `POST /events/agent-activity` SHALL accept `{ goalId, agent, phase }` for the phases
   `started`, `heartbeat`, `finished`, and `failed`, SHALL reject unknown phases and
   unknown or non-goal `goalId`s, and SHALL append one `agent.goal_activity` event with
   `actor: "system"`. The route SHALL require the `capture` device scope.
2. `GET /goals` SHALL report `agentActivity: { agent, since }` per goal only while the
   goal's newest agent event is `started` or `heartbeat` and younger than the TTL
   (60 minutes); `finished`, `failed`, and older reports SHALL read as no activity.
3. Every agent event, of any phase, SHALL count as activity for `lastActivityAt` and
   `isStale`: a goal with a live agent SHALL NOT be offered back as stale. Agent
   activity SHALL NOT resurface a Later goal and SHALL NOT imply permission to send,
   approve, or act.
4. The Queue goal card SHALL show an "Agent working" chip naming the agent and how long
   ago it reported, only while `agentActivity` is present.

## Requirement 5c — Digest date/age filtering

1. `GET /digest` SHALL accept `range=1h|4h|12h|today|7d|30d|all` and explicit
   `since`/`until` ISO bounds with the same semantics as `GET /signals`
   (`signal-window.ts`). With no parameters the response SHALL be unchanged:
   every unread filed signal, however old.
2. The window SHALL apply to every signal-derived section — Filed (`forYou`,
   `news`, `adverts`) and New signals — filtering on `receivedAt`. Time-sensitive
   items, sender suggestions, and the Removed list are not windowed.
3. The response SHALL report `filedTotal`: unread filed signals in the window
   before the list cap, so the UI can say "showing newest N of M" instead of
   silently dropping the oldest backlog. `since`/`until` windows SHALL be able
   to reach items older than the newest-300 cap.
4. The Digest Overview and every per-section page SHALL offer the same
   segmented range control as Signals, sharing one selection
   (`digest-range.ts`), defaulting to All.

## Requirement 7 — Time-sensitive items in the digest

1. The digest SHALL list, above everything else and most pressing first (overdue, then now,
   then coming up, earliest first within each), four kinds of item: a meeting to prepare for,
   a conversation that ended because nobody replied, a Thought whose deadline has passed
   or is within four hours, and a reply that failed to send (or was interrupted) in the last
   14 days. The same meeting from two calendars is one item.
   1a. A meeting the calendar's last poll no longer returns (cancelled, or moved: its key includes its
   start) SHALL be left out, but only when that poll covered the meeting's start and its calendar
   answered in full. With no poll yet, or a failed calendar, it SHALL be kept.
2. A meeting SHALL appear when its preparation is due and stay until it ends. The event's
   start and end are read from the `Starts:` and `Ends:` lines of the calendar signal; with no
   end, one hour is assumed.
3. Preparation is due when the operator's working day begins (`meetings.yml`, `startTime`,
   default 09:00), except that a meeting starting before that time, or within `earlyMinutes`
   after it (default 60), is due when the previous working day ends (`endTime`, default
   17:00). Saturday and Sunday are skipped. Times are the server's local time.
4. A meeting starting within `imminentMinutes` (default 120), or already under way, SHALL be
   marked Now. Each item SHALL say its level and kind in words, never by colour alone.
5. An item SHALL be removable with Dismiss, which records `digest.dismissed` with the item id
   and changes nothing else. A dismissed item does not return.
   5a. Clicking an item SHALL open its signal, or its goal when it has no signal. When the goal's
   name is not already the item's title, it SHALL sit on the right of the card and open the
   goal.
6. The section SHALL be pulled, never pushed: nothing is sent, notified, or counted.
7. Meetings SHALL be switchable off (`enabled`), and all four settings SHALL be edited in
   Settings, Triage, Meetings, and through `GET` and `PUT /admin/meetings`.

## Requirement 7a — The spoken summary

1. The spoken and written daily summary SHALL say how many time-sensitive items there are and read
   out the three most pressing, each with its kind (Meeting, No reply, Deadline) and when or why,
   and SHALL say how many more are in the Digest. It SHALL use the same items as the Digest, so a
   dismissed item is not read.
2. With none, the summary SHALL not mention them.

## Requirement 6 — Records and privacy

1. A setting file for each of focus, triage, and the digest preferences SHALL live in the
   config directory, be validated with zod, and fall back to defaults when invalid.
2. Events SHALL carry ids, categories, reasons, and counts, not titles, subjects, senders,
   or text.
3. The digest preferences (interests and mute words) are the operator's own text and are
   not sent to the model except as the instruction for a summary the operator requested.

## Not decided

- **Whether an imminent meeting may ever interrupt.** It would be a deliberate exception to
  "nothing is pushed", recorded in `DIRECTION.md`. Today meetings are pull only (Requirement 7).
- **A model deciding when a Goal resurfaces.** Rules first, measure, then consider it.
- **Preferences as a file.** A settings list now. A YAML file later if it grows.
- **Filing newsletters to the knowledge base.** Parked with the knowledge base.
