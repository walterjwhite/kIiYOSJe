# Requirements — resolve signals when their pull request or issue closes

## Introduction

A review request becomes several signals: the GitHub adapter's own PR signal, and
GitHub's notification emails in Gmail ("review requested", comments, "merged").
Issues work the same way through their notification emails. When the PR is closed
or merged, or the issue is closed, every one of them is finished, but each stays in
the Queue or the inbox until the operator clears it by hand.

This spec lets a Direction say what happens to its signals when the pull request
or issue they belong to closes: acknowledge them in mind, and optionally move the
notification email to Gmail's Trash. The adapter reports the fact (the PR's
state), the pipeline decides, and the Direction is where the operator writes the
rule. No model is involved, and nothing is hard-coded per sender.

Moving mail to Trash is a write to the operator's mailbox. It gets its own gates,
built the way the send gates are, and it is reversible: Gmail keeps Trash for 30
days, and mind can restore what it moved.

## Requirement 1 — Link a signal to a pull request or issue without the model

1. A signal SHALL be linked by a fixed key, `pr:owner/repo#number` or
   `issue:owner/repo#number`, derived from stored fields only:
   - a GitHub adapter signal: its `threadId` (always a PR);
   - a GitHub notification email: its `Message-ID` (kept in the dedupe key), whose
     form is `<owner/repo/pull/number…@github.com>` for a PR and
     `<owner/repo/issues/number…@github.com>` for an issue. On the operator's mail,
     27 of 41 stored GitHub notifications have the PR form and 9 the issue form.
2. A signal whose key cannot be derived SHALL NOT be linked. The classifier's
   opinion that a signal is "about a PR" SHALL NOT create a link.
3. The key SHALL be derived when the rule runs, so no column or migration is added.

## Requirement 2 — The adapter reports pull request and issue state

1. The GitHub adapter SHALL offer the state of a list of keys, read from the GitHub
   REST API with the operator's token: a PR is `open`, `closed`, or `merged`; an
   issue is `open` or `closed`.
2. A PR or issue the token cannot read SHALL be reported as unknown and SHALL
   resolve nothing.
3. The adapter SHALL NOT infer that a PR closed because it left a search result
   (a removed review request also does that).
4. Checks SHALL be bounded: at most 50 keys per poll, honouring rate limits and
   `Retry-After`, with the poll on the adapter's existing 5-minute cadence.

## Requirement 3 — A Direction says what happens when the PR closes

1. A Direction MAY have `resolve`, a list of rules. Each rule has `when`
   (`pr_closed`: closed or merged; `pr_merged`: merged only; `issue_closed`: an issue
   closed for any reason) and `do` (`acknowledge` or `trash`). `trash` implies
   acknowledge.
2. A Direction without `resolve` SHALL behave exactly as before.
3. The rule SHALL apply to signals that matched that Direction, were received in
   the last 30 days, and have not been resolved by a rule before.
4. The Direction's `autonomy` SHALL bound what the rule may do:
   - `observe`: record what it would have done; change nothing.
   - `draft`: acknowledge in mind; offer "Move to Trash" in the Queue for the
     operator to approve. Nothing in the mailbox changes on its own.
   - `send`: acknowledge, and move the email to Trash when every gate in
     Requirement 4 passes.

## Requirement 4 — Gates for moving mail to Trash

A move to Trash SHALL happen only when all of these are true, checked at the time
of the move:

1. The signal's adapter can trash (`canTrash`; Gmail yes, GitHub no).
2. The matched Direction's rule says `trash`, and its autonomy is `send` (or the
   operator approved it in the Queue).
3. Moving mail to Trash is allowed: the "Allow moving mail to Trash" setting, or
   `MIND_MAILBOX_WRITE_ENABLED`, which wins when set. It is separate from sending,
   and off by default.
4. Sends are not paused (the existing pause flag stops this too).
5. The signal is not held: no sensitive topic, no injection tripwire, and no reply
   draft still waiting. A held signal gets nothing automatic at all, not even the
   acknowledge, so a hold is never cleared without the operator.

Any one failed gate SHALL stop the move and SHALL be recorded with the gate's name.
The intent SHALL be recorded before the provider call, and the call SHALL be safe
to repeat.

## Requirement 5 — Records and undo

1. Every resolution SHALL write one `actions` row and one `events` row
   (`signal.resolved`): the signal id, the key, the PR or issue state, the rule, and what
   was done or would have been done. No subject, body, or address.
2. A signal moved to Trash SHALL offer "Restore" in the Digest (not the Queue: it is news, not a decision) while Gmail still has
   it (Gmail's `untrash`), and acknowledging SHALL be undoable as it is today.
3. `/health` SHALL report the PR check as part of the GitHub adapter's state.

## Requirement 6 — Least scope and degradation

1. No new OAuth scope SHALL be requested: `gmail.modify` already allows Trash and
   untrash. Permanent delete (which needs full mailbox access) SHALL NOT be used.
2. Without a GitHub token, PR state is unknown and nothing resolves; other
   adapters are unaffected.

## Requirement 7 — Trash what a Direction absorbs (`on_absorb`)

Issue #16. An operator who always deletes a class of email (an advert from one
sender) writes a Direction for it and says what happens once it absorbs.

1. A rule MAY have `when: on_absorb`. It applies to a signal the Direction matched,
   whose disposition is `absorbed`, that is not a calendar event, and that does not
   belong to a Thought. It needs no GitHub adapter and no key.
2. The Direction's `autonomy` and the gates in Requirement 4 apply unchanged:
   `observe` records, `draft` acknowledges and proposes "Move to Trash", `send`
   moves the email only when every gate passes. Held signals (sensitive topic,
   injection tripwire, a reply waiting) get nothing automatic.
3. The model SHALL NOT trigger the move. The signal reached `absorbed` through the
   Direction's match, its `confidenceMin` plus the operator's margin, and the
   sensitive and injection checks; a signal that failed any of them is not absorbed
   and is not touched.
4. A Direction with an `on_absorb` rule SHALL absorb without drafting or sending a
   reply: the rule is the response. No model call is made for a draft.
5. Records and undo are as in Requirement 5. The event carries `rule: on_absorb`,
   `key: null`, and no GitHub state.
6. Like the GitHub rules, a signal is resolved once, when the pass first sees it
   (within the 30-day window). Changing a Direction's autonomy later does not
   revisit signals already recorded.

## Not decided

- Whether a reopened PR or issue should bring its signals back. Today the adapter does not
  re-signal a PR it has seen until a restart (`LIVE.md`, GitHub limitations).
