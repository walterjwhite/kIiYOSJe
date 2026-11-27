# Using mind

How each screen works. The screens themselves carry no instructions; this file
does. Setup and configuration are in [README.md](README.md).

Open a screen from the **mind** icon in the Activity Bar.

## Queue

Two columns.

- **Goals (left).** A Goal is a Thought you have decided to focus on. Type a
  name in the box and press Enter or **Add**. Double-click a goal's name to
  rename it; click it to open its details (an editable name, and **Details**,
  **Signals** and **Charter** tabs). A goal shows a flag when its deadline has
  passed or its review is due. Drag a goal onto another goal to make it a
  sub-goal, or onto the **Goals** heading to make it top-level; sub-goals are
  indented below their parent. **Show linked** shows or hides the records linked
  to every goal at once; they are hidden by default.
- **Chartering a goal.** The goal panel's **Charter** tab asks at most three
  questions, one at a time, then drafts a Direction at `autonomy: observe` for
  you to preview, accept or abandon. The draft stays on the goal until you
  decide, and starting a new charter asks before discarding it. Nothing is sent
  from this tab.
- **Steering a reply.** Open a Queue item's detail and use **Regenerate with a
  note…**. The note shapes that one reply and is not carried to the next message;
  steering twice with the same note offers to make it part of a goal charter.
- **Not linked to a goal (right).** Everything awaiting action that is not
  linked to a goal. The tabs (Today, Upcoming, Backlog, All) are your plan for
  the day. The **Filter signals** box narrows the current tab to items that
  contain every word you type, in any text the item shows (channel, sender,
  summary, timing, Direction, draft, plan, age). Escape clears it.

The two columns scroll separately, and each keeps its place when you move a
signal.

**Goals in both columns** (the switch at the top) trades the signal list for a
second list of goals. The left column shows every goal with its linked records;
the right column shows the goals alone, as places to drop records. Select records
as described below and drag them from one goal to another. Switch it off to get
the signal list back.

Each item is two lines: the channel, sender and when it needs you, then its
summary. Click the first line to open the item and see its draft, the reason it
is timed that way and its actions. **Details** shows the conversation, the
thought and the history. Approving a drafted reply here is the only place a send
is authorized.

### Linking items to goals

- Drag an item onto a goal or a sub-goal to link it.
- **Unlink** on a linked item undoes it.
- New items can be linked automatically; see [Auto-link](#auto-link).

### Selecting several items

Selection follows the usual list conventions.

| Action               | Result                                                                                |
| -------------------- | ------------------------------------------------------------------------------------- |
| Click                | Clears the selection and opens or closes that item                                    |
| Ctrl/Cmd+click       | Adds or removes that one item                                                         |
| Shift+click          | Selects every item between the last item you clicked and this one (within one column) |
| Ctrl/Cmd+Shift+click | Adds that range to the current selection                                              |
| Esc                  | Clears the selection                                                                  |

When anything is selected, a bar appears above the list. Use it to plan the
selected items for Today, Tomorrow or the Backlog, or to link them to a goal from
the **Link to goal** list. You can also drag any selected item: the whole
selection moves onto a goal or onto the Today or Backlog tab.

### Planning and order

- Drag a single item up or down to reorder; Alt+Up and Alt+Down move a focused
  item.
- Drop an item on the **Today** or **Backlog** tab to plan it. **Plan…** on an
  item picks a date.
- Unplanned items that are due today or overdue are offered as one click:
  **Add them to today**.

### Transcript and audio

**Transcript** shows the day's summary as text: your goals and what is linked to
each, how many items are waiting and how urgent, the most pressing ones, and how
many messages were handled without reaching you. **Audio** plays that same text.
See [Audio summary](README.md#audio-summary-piper) for setting up Piper. If audio
cannot be made, the reason appears next to the button.

## Auto-link

When a new item reaches the Queue, the model may link it to one of your goals. It
links only when its confidence is at least the threshold in **Settings** (default
0.8). Below that the item stays unlinked for you to place. Every automatic link is
recorded in System Events as `signal.thought_linked` with `auto: true`, and
**Unlink** undoes it. Turn it off in Settings.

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
is pushed.

- **For you, news, adverts.** Signals the model was confident need nothing back,
  grouped. **View signal** opens one. **Acknowledge** says you have seen it and it
  leaves the Digest. **Move to Queue** turns it into a Thought to act on (and, later,
  can become a fixture for the evaluation, see the README). **Summarize For you**
  asks the model for a short summary of up to ten items. **Mark all read** clears
  the list.
- **Moved to Trash.** Notification emails whose pull request or issue closed,
  moved in the last day. **Restore** takes one back out; Gmail keeps Trash 30 days.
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

Three things. **Your learnings** are the notes in `learnings/` (see
`learnings/README.md`). **Suggested changes** are narrow and widen proposals for a
Direction. They are rule-based: a periodic pass counts how often drafts were
overridden against approved unedited, and proposes a change only when that rate
crosses a fixed threshold. A model is asked afterwards for a short explanation,
shown as an Insight, but it never decides a proposal. Accepting one returns the
YAML edit to make by hand. A note can also be suggested: after three corrections
for one Direction in 30 days, the model drafts a note for you to edit and save, or
reject. The reclassification log lists signals moved to a different Direction
after the first match.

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
  that range. Boxes grow to fit their text.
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
  seconds and animates new calls as they arrive.
- **Check Ollama** asks a local Ollama which models are installed and which are
  loaded in memory, and flags a model that recent calls used but is not
  installed. It only contacts localhost.

## Settings

Six tabs.

- **Goals & learning.** **Auto-link to goals:** on or off, and the minimum
  confidence from 0.5 to 1. Higher links less often and is wrong less often.
  **Learning loop:** the nightly window, the idle trigger, and how long a decided
  suggestion keeps an identical one away. **Questions and conversations:** whether
  you review a question before it is sent, and the limits on messages to others.
- **Channels.** **Adapters:** built-in sources and installed adapter packs, with
  their state, and switches to enable a pack and to let it send. See
  `packages/adapters/PACKS.md`.
- **Triage.** **Focus:** how many goals are in your focus set, when a goal goes
  stale, how near a deadline counts, how urgent signals interrupt (`breaks`,
  `never` or `immediately`), and whether one due within a set time always shows.
  **Meetings:** your working day and when a meeting appears in the Digest.
  **Adverts, news, and newsletters:** whether mind files them, and the confidence it
  needs.
- **Model.** **Model calls:** timeout, retries, circuit breaker, calls at once and
  per minute. **Decisions:** the confidence margin, and whether the model also checks
  each message for instructions aimed at mind.
- **Safety.** **Sending:** the two switches (Directions at `autonomy: send` may send
  on their own; mind may move mail to Trash). Each shows as locked when
  `MIND_SEND_ENABLED` or `MIND_MAILBOX_WRITE_ENABLED` is set. **Sensitive topics:**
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

Permissions mean what they say: `read` is every GET, `capture` adds a thought or
acknowledges a signal, `send` approves or discards a drafted reply, `render` is
the audio summary, and `settings` changes Directions, admin settings, goal links
and queue order. Device management itself needs the editor's own token, so a
lost phone cannot revoke the other clients.

The phone must be able to reach the server: start it with `MIND_BIND_HOST=0.0.0.0`
on a trusted network (the default binds only to `127.0.0.1`). See
[`android/README.md`](android/README.md).
