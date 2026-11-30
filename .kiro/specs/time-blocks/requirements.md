# Requirements — time blocks

## Introduction

The focus set (focus-and-triage) caps _what_ is being worked and resurfaces
Later goals for a reason. It has no scheduling dimension: `reviewAt` and
`escalateBy` are day-granularity review and deadline fields, not a plan. The
operator wants to block calendar time against specific goals to avoid
context-switching beyond the focus set — "Tuesday 9–11 is for the billing
migration" — without the tool pushing anything at them.

This spec adds operator-authored plan data only. It follows the product rule
that nothing is pushed: a block is seen when the operator opens the goal. No
badge, reminder, or notification is added, and a missed block changes nothing.

## Requirement 1 — Planned time on a goal

1. A Goal MAY have any number of **time blocks**: a concrete start and end
   (UTC ISO datetimes) and an optional note.
2. Blocks SHALL belong to open goals only (`state = 'goal'`). The server SHALL
   refuse to add a block to a missing thought (404) or one that is not an open
   goal (409), and SHALL reject an end that is not strictly after the start
   (400).
3. WHEN a goal leaves the goal state — done, prune-drop, or delete — its blocks
   SHALL be deleted in the same flow. Blocks never write back to goal state.
4. The goal page SHALL list the goal's blocks as local start–end times, SHALL
   offer a form to add one (start, end, optional note), and SHALL offer a delete
   per block.

## Requirement 2 — What a block is not

1. Blocks are plan data, not signals. They SHALL NOT be conflated with
   `CalendarSnapshot` events and SHALL NOT appear in the Digest, brief,
   summary, or Queue.
2. Nothing SHALL remind, badge, or notify about a block. A missed block SHALL
   NOT resurface the goal; `reviewAt`/`escalateBy`, stale, and resurface rules
   are unchanged.
3. There is no recurrence, no day-parts, no duration-only block, no external
   calendar read or write in v1.
