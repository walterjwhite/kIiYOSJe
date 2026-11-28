# Requirements — Map and a goals-only Queue

## Introduction

The Queue mixed two jobs: the goals being worked, and the unlinked signals waiting to be
routed. Goals are the work; signals are interruptions to minimize. This spec splits them:

- **Map** is the triage surface. It lists signals that auto-linking could not attach to a
  goal, and its one job is to attach them — by drag and drop, by click, or for a
  multi-selection.
- **Queue** lists goals only. The focus set is the default view; one toggle shows every
  goal. Signals no longer appear here at all: a linked signal is read on its goal's page.

Nothing is pushed, and nothing about the server's data changes: a mapped signal is the same
`PUT /signals/:id/thought` the Queue used, and an unmapped one returns to Map through the
goal page's existing Unlink.

## Requirement 1 — Map

1. The sidebar SHALL have a Map entry between Queue and Digest. It SHALL list every Queue
   item that is not linked to a goal, in the server's order, with the same card, search,
   and timing treatment the Queue's signal list had.
2. A signal SHALL be assignable to a goal three ways: drag it onto a goal card, pick a goal
   from the selection bar's "Assign to goal…" list, or click a goal card's Assign button
   while signals are selected. Ctrl/Cmd and Shift selection SHALL work as they did in the
   Queue, and dragging a selected card SHALL carry the whole selection.
3. Assigning SHALL link every selected signal to the chosen goal and SHALL take effect at
   once. The signal SHALL then leave Map and appear on the goal's page.
4. Map SHALL offer the item's own actions (approve, discard, acknowledge, open link),
   Details, and View signal, as the Queue's signal list did. It SHALL NOT offer planning:
   Today/Backlog, reorder, and the due banner are gone — planning is a goal-level concern.
4a. The signal list SHALL offer Logseq-style filters on Source (the channel and account,
   e.g. `gmail:evalacct1`), From (the sender), and Subject (subject and summary): `=`/`≠`
   on Source, `=`/`≠`/contains on From, contains on Subject. Active filters SHALL show as
   removable chips, AND with the free-text search, and SHALL survive a re-render.
5. Moves to Trash still waiting for approval SHALL appear above the columns on Map, with
   Move to Trash and Keep, as they did on the Queue.
6. Auto-linking is unchanged and still runs first: Map shows only the fallout.

## Requirement 2 — Queue is goals only

1. The Queue SHALL show goals and nothing else: no signal column, no signal search, no
   selection bar, no plan tabs.
2. The focus set SHALL be the default view. A Focus toggle SHALL switch between the focus
   set (with sub-goals) and every open goal. Before anything has been focused, every goal
   is shown with the choose prompt, as before. Later goals that resurfaced SHALL still
   appear under "New signal arrived" and "Needs a look" in both states, and stale goals
   under "Still want these?".
3. Each goal card SHALL keep its actions: Focus/Later, dates, Done, Delete, rename on
   double-click, open on click, and drag onto another goal for sub-goal or onto Goals for
   top-level. A card SHALL show how many signals are linked to the goal, as a quiet count;
   the signals themselves live on the goal page.
4. New goal, Next focus set, Transcript, and Audio SHALL stay on the Queue strip.
5. Focus mode SHALL be removed: there is no mode to toggle, because the Queue never shows
   signals and the focus set is a filter, not a view. The interruptions settings
   (breaks/never/immediately and the break-through minutes) SHALL be removed from
   Settings; urgent signals simply appear in Map like any other.

## Requirement 3 — Records

1. `goal.done`, `goal.deleted`, focus changes, and pruning are unchanged.
2. Linking and unlinking keep their existing events; nothing new is recorded for Map.

## Requirement 4 — Out of scope

- Server changes: none. `/queue`, `/queue/plan`, `/queue/order`, and `/admin/focus` keep
  working; the extension simply stops using the planning endpoints.
- The Signals list, signal details, goal details, Digest, and Learnings are unchanged.
