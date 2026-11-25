# Requirements — Guidance Prompt (replaces the charter's interview)

Status: decided with the operator, not built. It changes `goal-charters`, so it needs an
issue with `human-approved-scope` (a new column and renamed user-visible strings).

## Introduction

A goal carries a **Guidance Prompt**: a few sentences, in the operator's words, that
steer the AI for everything linked to that goal. It says who to ask, the tone, what never
to do, when to hand something back, and what counts as answered. It is a prompt for the
agent, not a chat. It replaces the interview-shaped goal charter.

Today's charter asks the operator up to three questions and drafts a Direction. That is
kept, but as an optional helper and as the way a Guidance Prompt becomes a rule, so the
same kind of message needs less of the operator's attention over time.

Open questions (`clarifications`) are different: they are the specific unknowns of one
ticket. Guidance is the standing "how"; questions are this ticket's "what".

## Requirement 1 — One editable prompt per goal

1. A goal SHALL hold at most one Guidance Prompt of at most 4,000 characters, stored in
   a new nullable `thoughts.guidance` column. It SHALL NOT be stored in `thoughts.body`,
   which stays the operator's notes.
2. It is edited inline in the goal page's **Guidance Prompt** tab, with the same Markdown
   editor as the Description, and a Save and Revert.
3. Deleting the goal deletes it.

## Requirement 2 — Help to write it

1. **Draft from this goal** SHALL ask the model for a draft from the goal's title, notes,
   and the clipped text of its linked signals (delimited as data), and put it in the
   editor unsaved. It SHALL NOT replace text the operator has typed without asking.
2. **Ask me a few questions** SHALL be the existing charter interview, optional, with the
   same cap of three questions. Its answers SHALL be offered as material for the prompt,
   not stored as a second source of truth.
3. With no model configured both buttons SHALL say so, and the prompt still works.
4. The prompt is the operator's own text. The docs SHALL warn against secrets and real
   personal data in it.

## Requirement 3 — What it steers

1. The prompt SHALL be added to the classify and draft prompts for signals linked to the
   goal, within the existing 4,000-character budget for goal text, as charter answers are
   today.
2. It SHALL be added to the prompt that suggests open questions for that goal.
3. It SHALL NOT grant a capability, change a Direction, choose a recipient, or authorize
   a send. Autonomy comes only from the matched Direction and the send gates.

## Requirement 4 — Make a rule from it

1. **Make a rule from this** SHALL use the existing charter proposal path to draft a
   Direction at `autonomy: observe` from the prompt and the goal, for the operator to
   preview, review, and save by hand. No code path writes `directions/` or enables a send.
2. The Learnings screen MAY suggest edits to a Guidance Prompt when the operator's edits
   to drafted replies show a pattern (for example, replies shortened four times in five).
   Such a suggestion SHALL be shown for review and SHALL NOT change the prompt itself.

## Requirement 5 — Names and existing charters

1. User-visible strings SHALL say "Guidance Prompt". They SHALL NOT say "charter",
   "brief", or "chat". Internal names (the `charters` table, `/charters` routes, event
   kinds) stay, to avoid a migration; `goal-charters` requirement 8 is updated to say so.
2. WHEN a goal has a charter with operator answers and an empty Guidance Prompt THEN the
   tab SHALL offer **Start from your earlier answers**, which fills the editor unsaved.
3. The Direction field labelled "Response guidance" SHALL be shown as "Reply style" to
   avoid two meanings of "guidance".

## Not in this spec

Replacing Directions; conversations (see `clarifications` stage 2); writing the prompt
without the operator seeing it.
