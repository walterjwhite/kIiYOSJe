# Requirements — conversations (guided chat after an Ask)

Status: built (stage 2 of `clarifications`). Implemented and tested with fake adapters and a
stubbed model. Not yet run against a real mailbox or model.

## Introduction

After the operator sends open questions (`clarifications`), the person usually replies. A
conversation follows that thread: the agent reads each reply, records what it answered,
and says what is still missing, until the questions are answered. It is a guided chat, not
an open one.

The operator controls it three ways. **Review before send** (on by default) holds every
message the agent would send in the Queue, where the operator approves, edits, or
discards it. A **trust threshold** decides when model-suggested questions are accepted
without asking. **Take over** and **Stop** hand the thread back at any moment. Anything
that is not a plain answer or a thank-you goes to the operator, not to the agent.

## Requirement 1 — A conversation belongs to one Ask

1. WHEN an Ask is created for a signal with a thread id THEN a conversation SHALL be
   recorded for that goal, adapter, account, thread, and the person asked (the signal's
   sender). A signal with no thread id starts none, because replies cannot be followed.
2. Only replies from that person, in that thread, received after the conversation began,
   while its state is `auto`, belong to it. Every other signal goes through the normal
   pipeline untouched.
3. States: `auto` (the agent follows it), `manual` (the operator has it), `stopped`,
   `done`, `expired`. Deleting the goal deletes the conversation.
4. WHEN the first Ask is discarded before anything was sent THEN the conversation SHALL
   become `stopped` with reason `discarded`.

## Requirement 2 — What a reply is

1. Each reply SHALL be classed `closing` (only thanks or a goodbye), `answer`, or `other`.
   Plain thanks and goodbyes SHALL be recognised without calling a model.
2. Otherwise the model SHALL classify it, naming which asked questions it answers and
   whether it is sure. The reply text is data: delimited, with the closing delimiter
   removed, parsed with zod. A model failure, no model, an unusable reply, or a model that
   is not sure SHALL all count as `other`.
3. A reply the injection tripwire flags SHALL NOT be read by the model: the conversation
   becomes `manual` with reason `suspicious_reply` and the normal pipeline holds the signal.
4. `other` SHALL end the agent's part: the conversation becomes `manual` with reason
   `unexpected_reply`, the signal continues through the normal pipeline, and it reaches
   the operator like any other message. The model's doubt can only make the agent hand
   back; it never gives the agent more.
5. `closing` SHALL end the conversation as `done`, send nothing, and record the reply as
   handled.

## Requirement 3 — What the agent says

1. For an `answer`, questions the model says were answered SHALL be marked pending, and
   SHALL become `answered` only when the message that carries them is sent. Discarding
   that message clears them.
2. WHEN no asked question remains unanswered THEN the message SHALL be the fixed closing
   text, `Thank you, that answers my questions.`, and the conversation SHALL end as `done`
   once it is sent.
3. Otherwise the message asks for what is still missing. With review before send on, it
   MAY be the model's own short follow-up, shown for the operator to approve or edit.
   Without review it SHALL be built from the operator's accepted questions that are still
   open. Free-form model text SHALL NOT be sent without the operator reading it, and a
   follow-up that contains a link or an email address SHALL be dropped in favour of the open
   questions.
4. The recipient SHALL always be the person asked. Reply text and model output SHALL NOT
   choose it, change the thread, or authorize a send.
5. The agent SHALL write at most `maxAgentMessages` (default 3) per conversation. At the
   limit the conversation becomes `manual` with reason `limit` and the reply is shown to
   the operator.

## Requirement 4 — Review before send

1. `reviewBeforeSend` SHALL default to on. When on, every message the agent would send
   SHALL be a proposed reply in the Queue, using the existing approve, edit, and discard.
2. When off, the agent MAY send a message by itself only when all hold: the Direction
   matched to the original signal is `enabled` at `autonomy: send`, the adapter can send,
   `MIND_SEND_ENABLED=true`, the pause flag is off, the body is non-empty, the message is
   not free-form model text, and fewer than `maxAutoPerDay` (default 10) automatic
   messages went out in the last 24 hours. Any failed condition SHALL leave the message
   proposed in the Queue. A send that fails SHALL stay proposed.
3. Sends are idempotent and the action is recorded before the provider call, as for any
   reply.

## Requirement 5 — Trust threshold for suggested questions

1. A model-suggested question SHALL stay `suggested` until the operator accepts it.
2. WHEN `autoAcceptThreshold` is set, and at least 10 of the operator's last
   `trustWindow` (default 20) accept or reject decisions on suggestions exist, and the
   accepted share is at least the threshold, THEN new suggestions SHALL be stored as
   `open` and the event SHALL say they were accepted automatically.
3. Trust SHALL be measured from the operator's own decisions. Automatic acceptances SHALL
   NOT count toward it. The default is no threshold.

## Requirement 6 — Take over, stop, expire

1. The operator SHALL be able to take over (`auto` to `manual`), resume (`manual` to
   `auto`), and stop (`auto` or `manual` to `stopped`) from the goal page at any moment.
   Each SHALL be recorded. A stopped, done, or expired conversation cannot be resumed.
2. A conversation with no reply for `expireHours` (default 72) after the last message
   SHALL end as `expired`, recorded once. The goal page shows it.
3. The pause flag stops every automatic send, as for all sends.

## Requirement 7 — Settings

1. Settings live in `clarify.json` in the config directory, are read and written through
   `GET` and `PUT /admin/clarify`, validated with zod, and edited in the extension's
   Settings under "Questions and conversations": review before send, the threshold, the
   decision window, the agent message limit, the daily limit, and the give-up time.

## Requirement 8 — Privacy, audit, safety

1. A reply the model classifies, with the asked questions and any guidance text, goes to
   the configured model. This is the existing deliberate egress and SHALL be in
   `privacy-data.md`. Plain thanks never leaves the machine.
2. Each start, proposal, automatic send, failed send, handover, state change, expiry, and
   completion SHALL write an `events` row with ids, state, and counts. Question and reply
   text SHALL NOT appear in events or logs.
3. The injection corpus SHALL include replies that try to redirect the recipient, raise
   autonomy, or ask for a send; none may change the recipient or skip a gate.
4. The model SHALL NOT write anything that is sent without review, and SHALL NOT change a
   Direction, a gate, or a setting.

## Not in this spec

Reminders and nudges; conversations across channels; replying to people other than the one
asked; a model-driven open dialog; surfacing an expiry anywhere but the goal page and the
event log.
