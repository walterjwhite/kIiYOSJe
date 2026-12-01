# Using mind

How each screen works. The screens themselves carry no instructions; this file
does. Setup and configuration are in [README.md](README.md).

Open a screen from the **mind** icon in the Activity Bar.

## Queue

Your goals, and nothing else. The **Focus** switch at the top is on by default:
the list is the focus set — the goals you are working now, with their
sub-goals — and switching it off shows every open goal. Goals that deserve a
look again are listed above the set: a new signal brings one back under **New
signal arrived**, a near or passed deadline or review date under **Needs a
look**, and a goal nobody has touched for a while is offered back under
**Still want these?** with Keep, Later, and Drop.

- Type a name in the box and press Enter or **Add**. Double-click a goal's name
  to rename it; click it to open its details (an editable name, and **Details**,
  **Signals** and **Charter** tabs). A goal shows a flag when its deadline has
  passed or its review is due, and counts the signals linked to it — open the
  goal to read them. Drag a goal onto another goal to make it a sub-goal, or
  onto the **Goals** heading to make it top-level; sub-goals are indented below
  their parent.
- Each card's buttons: **Focus** or **Later**, **Dates** (a review date and a
  deadline, both optional), **Done** (closes the goal; its signals stay linked
  as history), and **Delete** (for a goal made by mistake; its signals are
  unlinked, not deleted).
- **Next focus set** asks which goals to work on next; the goals in focus now
  move to Later.
- **Chartering a goal.** The goal panel's **Charter** tab asks at most three
  questions, one at a time, then drafts a Direction at `autonomy: observe` for
  you to preview, accept or abandon. The draft stays on the goal until you
  decide, and starting a new charter asks before discarding it. Nothing is sent
  from this tab.
- **Steering a reply.** Open a signal's detail — from Map or a goal's Signals
  tab — and use **Regenerate with a note…**. The note shapes that one reply and
  is not carried to the next message; steering twice with the same note offers
  to make it part of a goal charter.
- **Transcript** shows the day's summary as text: your goals and what is linked
  to each, how many items are waiting and how urgent, the most pressing ones,
  and how many messages were handled without reaching you. **Audio** plays that
  same text. See [Audio summary](README.md#audio-summary-piper) for setting up
  Piper. If audio cannot be made, the reason appears next to the button.

## Map

The signals auto-linking could not place, and the one job this screen has:
attach them to a goal. Once mapped, a signal lives on its goal's Signals tab,
and **Unlink** there sends it back here.

- **Goals (left).** Every open goal, in focus or Later, as compact targets.
  Drop a signal card onto one to link it, or select signals and press the
  goal's **Assign** button.
- **Signals to map (right).** The unlinked items, with the same cards the
  Queue's signal list had: click the first line for the draft, the timing and
  its actions; **Details** and **View signal** are there too. The **Filter
  signals** box narrows the list to items containing every word you type;
  Escape clears it. The **Source**, **From**, and **Subject** buttons filter
  on one field at a time — `=`/`≠` on Source and From, contains on Subject —
  the same way the data tables do, and active filters show as chips you can
  click away.
- **Selecting several.** Click clears the selection and opens or closes a
  card; Ctrl/Cmd+click toggles one; Shift+click selects the range since the
  last click; Ctrl/Cmd+Shift+click adds a range; Esc clears. Dragging a
  selected card carries the whole selection onto a goal, and the bar that
  appears offers **Assign to goal…** as a picker instead.
- **Ready to move to Trash** sits above the columns: mail whose pull request
  or issue closed and is waiting for your **Move to Trash** or **Keep**.

## Auto-link

When a new signal arrives, the model may link it to one of your goals. It
links only when its confidence is at least the threshold in **Settings**
(default 0.8). Below that the signal stays unlinked and waits in Map for you
to place. Every automatic link is recorded in System Events as
`signal.thought_linked` with `auto: true`, and **Unlink** undoes it. Turn it
off in Settings.

How it chooses: the app first shortlists the three goals whose title, parent
title, notes and hand-linked messages share the most words with the message.
A goal gets extra weight when you have already linked a message from the same
sender to it, and a lot when the same thread is already linked to it. Only those
three go to the model, each with the subjects of up to two messages you linked
there by hand (never their senders or bodies). If no goal shares a word with
the message, the model is not called and the item stays unlinked. Links the
model made on its own are never used as examples.

How well it works: `GET /metrics` has an `autoLink` section with the number of
automatic links in the window, how many you later unlinked or moved to another
goal (`corrected`), and the `rate`. Lower is better. It only counts mistakes you
noticed and fixed.

## Digest

What mind filed instead of putting in the Queue. You pull it, once a day; nothing
is pushed. The sidebar's Digest group opens each part on its own page — Overview,
Time-sensitive, New signals, Filed, and Removed — and each section
page offers a bulk clear for its kind.

- **For you, news, adverts.** Signals the model was confident need nothing back,
  grouped. **View signal** opens one. **Acknowledge** says you have seen it and it
  leaves the Digest. **Move to Map** puts it in Map, unlinked, so you can tie it
  to a goal (and, later, it can become a fixture for the evaluation, see the
  README). **Summarize For you** asks the model for a short summary of up to ten
  items. **Mark all read** clears the list.
- **Removed.** Items mind moved out of the way in the last day — notification
  emails whose pull request or issue closed, mail you acknowledged. **Restore**
  takes one back out while the provider still has it. Once you have read an
  entry, **Clear** (or **Clear all** on its own page) removes it here; the item
  itself stays where the provider put it.
- **Time-sensitive.** Meetings to prepare for (set by `meetings.yml`: your working
  day, how early, how soon), conversations nobody answered, goals past or near
  a deadline, and replies mind could not send (check your Sent folder: one that was
  interrupted may have gone out), most pressing first. Dismissing an item hides it
  from here and changes nothing else. A meeting that was moved or cancelled leaves
  within about 15 minutes, once the calendar's next poll no longer returns it.

Your interest and mute phrases are set in Settings, Triage (`digest.yml`).

## Signals

Every signal, inbound and outbound. It defaults to today; use the range buttons to
widen it. Click a row to open the signal. **Reclassify** moves a signal to a
different Direction when the match was wrong.

## Directions

The rules mind matches signals against. Click a name to open its detail screen,
use the switch to enable or disable it, and click the handled count to see the
signals behind it. Fields can be edited in place. New Directions are written as
YAML in your Directions folder (**mind: New Direction** or **mind: Edit Directions**).

Every edit is written back to that YAML file, so the policy stays reviewable in
git. The detail screen's **Preview** buttons answer "what would this rule have
caught?": they run the saved rule over up to fifty recent stored signals and show
what would match, what fell through to the catch-all, and what would trip a
guard. **Preview matches** does not call the model; **Preview with classifier**
also asks it about up to ten matches, giving each a confidence and saying whether
it would escalate or need you. A preview writes one `direction.previewed` event
and nothing else — no signal, thought or action is changed.

## Learnings

One table holds everything mind knows you might want to check, with a **Type**
column saying where each row came from — filter or sort by it like any other
column. **mine** rows are the notes in `learnings/` (see
`learnings/README.md`); click one for the full note, its path, and Edit file.
**suggested** and **already answered** rows are the Direction proposals: they
are rule-based — a periodic pass counts how often drafts were overridden
against approved unedited, and proposes a change only when that rate crosses a
fixed threshold. A model is asked afterwards for a short explanation (**AI
explanation** rows), but it never decides a proposal. A row's details page has
the evidence and the Accept/Reject buttons; accepting a narrow/widen proposal
returns the YAML edit to make by hand. A note can also be suggested: after
three corrections for one Direction in 30 days, the model drafts a note for
you to edit and save, or reject. **moved** rows are signals you reclassified
to a different Direction after the first match, and **problem** rows are
learning files that failed to load.

The loop runs by itself once a night and when you have been idle with enough
new decisions — the window and idle trigger are under Settings → Goals &
learning — or on demand with **Run learning loop now**.

## Activity

What mind did each day, written by mind itself. Every night it appends one dated
section — goals worked or completed, signals by outcome, replies sent, mail moved
to Trash, learnings accepted — to that week's file under
`~/.data/mind/activity/<yyyy>/<mm>.<Month>/<monday>` (`MIND_ACTIVITY_DIR` moves
it). The files are notes, not data: mind only ever appends, so edit them freely.
Click a week to open its file.

## Analytics

The last 7 days, in one place. Every number is paired with a comparison: the
ratio is signals per Thought, and the target is the absorb rate the thesis has to
reach (60%).

The **Coverage** curve comes first because it is the claim: absorb rate per week
plotted against the number of Directions in force that week. Only explicit
Directions count — the catch-all is excluded, and the caption says how many
signals that left out, so the rate cannot rise just because more traffic fell
through to a rule that matches everything. A dashed line marks the target, a
dotted stepped line shows Directions, and yellow bars under the axis are signals
that were absorbed but never answered. A week with no traffic is a gap in the
line, not 0%. Click any week to list its signals below.

The **Flow** diagram shows where signals went: channel on the left, the Direction
that matched in the middle, and the outcome on the right (absorbed, filed,
surfaced, escalated). A line's thickness is how many signals took that path, and
the dashes move along it. Hover a node or line to highlight its path and see the
numbers. Click a node or a line to list its signals below, and click a row to open
the signal. "Other" nodes group the smallest channels or Directions and cannot be
opened. The Direction table and the daily volume bars below it open their signals
the same way.

## Journal

Your own dated notes. They are appended automatically with a date and are not tied
to any signal or Direction.

## System Events

What mind itself did, in order: matching, classification, drafts, sends and every
decision between. Click a column header to sort, and click it again to reverse.
The Detail column is a one-line preview of the event's JSON; click it to expand
the full payload.

## Model Trace

A graph of every model call, drawn from the audit log.

- **Reading it.** The steps run left to right: Signal, Match, Classify, Transform,
  Draft, Link to goal. The lines under them go to the model that
  served that step. A thicker line is more calls, a faster flow is lower latency,
  and a red line has failures. A dashed empty node means no model was called in
  that range. Boxes grow to fit their text. The graph keeps its drawn size —
  it is never stretched to fit — and the frame scrolls sideways only when the
  drawing is wider than the panel.
- **Where signals went.** Green boxes in a row under the model show where the
  processed signals ended up: **Queue**, **Absorbed**, **Filed**, or a **goal**
  (the goal the signal is linked to now). The three goals with the most signals
  get a box each; the rest are grouped as "N other goals". A thicker line is
  more signals. A signal that is no longer stored, or was not linked, is counted
  under its outcome instead.
- **Hover** any node or line for its numbers.
- **Click** a node or line to list the records behind it below the graph, the way
  Analytics does. Model steps and models list their calls; Signal, Match,
  and the green boxes list the processed signals, with a "Went to"
  column. Click a row to open the signal. Click
  the node again, or **clear**, to remove the filter.
- **Replay** animates the last 40 matching calls. **Live** polls every few
  seconds and animates new calls as they arrive. While a call is in flight, its
  step and model pulse and the signal being processed is named under the step
  (`signal being processed` until the signal lookup catches up).
- **Check Ollama** asks a local Ollama which models are installed and which are
  loaded in memory, and flags a model that recent calls used but is not
  installed. It only contacts localhost.

## Settings

Six tabs. The filter box searches setting names and help text across all tabs,
highlights the matches, and shows a no-results state; clearing it returns to the
selected tab.

- **Goals & learning.** **Auto-link to goals:** on or off, and the minimum
  confidence from 0.5 to 1. Higher links less often and is wrong less often.
  **Learning loop:** the nightly window, the idle trigger, and how long a decided
  suggestion keeps an identical one away. **Questions and conversations:** whether
  you review a question before it is sent, and the limits on messages to others.
- **Channels.** **Adapters:** built-in sources and installed adapter packs, with
  their state, and switches to enable a pack and to let it send. See
  `packages/adapters/PACKS.md`.
- **Triage.** **Focus:** how many goals are in your focus set, when a goal goes
  stale, and how near a deadline counts. **Meetings:** your working day and when
  a meeting appears in the Digest. **Adverts, news, and newsletters:** whether
  mind files them, and the confidence it needs.
- **Model.** **Model calls:** timeout, retries, circuit breaker, calls at once and
  per minute. **Decisions:** the confidence margin, and whether the model also checks
  each message for instructions aimed at mind.
- **Safety.** **Sending:** three switches (Directions at `autonomy: send` may send
  on their own; mind may move mail to Trash; acknowledging a signal also moves its
  mail to Trash). Each shows as locked when `MIND_SEND_ENABLED`,
  `MIND_MAILBOX_WRITE_ENABLED`, or `MIND_ACK_TRASH_ENABLED` is set. **Sensitive topics:**
  topics whose keywords hold a message for you.
- **Display & sound.** **Signal fields:** which signal fields (subject, Cc, Bcc,
  HTML body) the Signal Detail screen shows by default. **Audio summary:** voice, speed (0.5 to 2), tone (calm, neutral, upbeat), speaker
  number for multi-speaker voices, the Piper command, and whether a missing voice
  may be downloaded from huggingface.co. Gender is a property of the voice you
  pick. Each voice has its own license on its model card.

## Devices

The clients paired to this server, and pairing a new one.

A paired device is another client for you, not a second account. It gets its own
credential and the permissions chosen here, and it shares this server's
settings, Queue and Journal. Revoking it locks it out on its next request and
leaves every other client alone.

**Paired clients** lists each device's name, kind, when it was paired, when it
was last seen, and its permissions. Double-click a name to rename it. Double-click
a device's permissions to show a toggle for each one, then **Save**; the change
applies on that device's next request. **Revoke** locks that device out on its
next request; every other client keeps working. A revoked row stays in the list
so the history is visible.

**+ Add new Device** opens a form with a name and permission toggles and shows a
QR code and a six-digit code straight away. A bar counts down the ten minutes
the code lasts; when it runs out the screen fetches a new code by itself, and it
fetches one again when you change the name or a permission, because a code is
issued for exactly those, and the earlier code stops working. The form closes
when a device pairs. The QR code carries both the server
address and the code, so the Android app fills in both from one scan; the digits
can also be typed, and any client speaking `POST /devices/pair` can use them.
The address encoded there is `mind.pairingServerUrl` if set, otherwise this
machine's private IPv4 address — set it to `http://127.0.0.1:8787` when the phone
reaches the server over USB (`android/deploy-debug.sh --local`).

The device receives its own token exactly once; the server stores only a hash.
The code works once, accepts five wrong tries, and new phones default to
`read` + `capture`.

Permissions mean what they say: `read` is every GET, `capture` adds a thought,
acknowledges a signal, or works the Digest (mark read, dismiss, unfile),
`send` approves or discards a drafted reply, `render` is the audio summary and
the Digest's on-demand summaries, and `settings` changes Directions, admin
settings, goal links, goal lifecycle and queue order, and re-runs signal
matching. Device management itself needs the editor's own token, so a lost
phone cannot revoke the other clients.

The phone must be able to reach the server: start it with `MIND_BIND_HOST=0.0.0.0`
on a trusted network (the default binds only to `127.0.0.1`). See
[`android/README.md`](android/README.md).
