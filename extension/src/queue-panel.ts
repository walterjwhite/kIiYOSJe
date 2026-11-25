import * as vscode from "vscode";
import { apiFetch, apiFetchBytes } from "./api-client.js";
import { GoalDetailPanel } from "./goal-detail-panel.js";
import { confirmAndDeleteGoal } from "./goal-delete.js";
import { ago, channelLabel, timingLabel } from "./format.js";
import {
  canMoveUnder,
  type Goal,
  focusModeView,
  focusView,
  goalFlags,
  goalTree,
  itemsForGoal,
  parseFocusFull,
  reasonText,
  sortGoals,
  unlinkedItems,
} from "./goals.js";
import {
  heldUrgent,
  type InterruptionMode,
  interruptionsToShow,
  isBreak,
} from "./interruptions.js";
import { pickDay } from "./date-choices.js";
import { goalDateIso } from "./goal-dates.js";
import { type QueueItem, runItemAction } from "./queue-actions.js";
import { itemSearchText } from "./queue-search.js";
import {
  addDays,
  dueUnplanned,
  groupByDate,
  inView,
  localDate,
  planLabel,
  planState,
  type QueueView,
  VIEWS,
  viewCounts,
} from "./queue-view.js";
import { esc, SectionPanel, toggleSwitch } from "./webview-base.js";

/**
 * Line icons for the goal buttons (16px, drawn in the button's text colour).
 * Inline SVG, because the page's CSP allows no remote or font resource. Each
 * button carries its own aria-label and title, so the icon is never the only name.
 */
const GOAL_ICONS = {
  focus:
    '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="4.5"/><circle cx="8" cy="8" r="1"/><path d="M8 1v2.5M8 12.5V15M1 8h2.5M12.5 8H15"/></svg>',
  later:
    '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="M8 4.5V8l2.5 1.5"/></svg>',
  dates:
    '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="3" width="12" height="11" rx="1.5"/><path d="M2 6.5h12M5.5 1.5v3M10.5 1.5v3"/></svg>',
  done: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3.2 3.2L13 4.8"/></svg>',
  delete:
    '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.5 7v4M9.5 7v4"/></svg>',
} as const;

/** One row of GET /resolutions. */
interface Resolution {
  id: string;
  signalId: string;
  status: "trash_pending" | "trashed";
  key: string | null;
  state: string | null;
  sender: string;
  subject: string | null;
  movedAt: string | null;
}

/** Moved mail is offered back for a day; after that it is still in Gmail's Trash for 30. */
const RESTORE_OFFER_MS = 24 * 3_600_000;

const QUEUE_STYLE = `
  .tabs { display: flex; gap: 6px; flex-wrap: wrap; margin: 0 0 12px; }
  .tab.active { background: var(--mind-accent); color: var(--mind-accent-fg); border-color: transparent; }
  .tab .count { opacity: 0.8; margin-left: 6px; font-size: 0.9em; }
  .tab.drop-over { outline: 2px dashed var(--mind-accent); outline-offset: 2px; }
  .up-next { border-left: 3px solid var(--mind-accent); }
  .plan-chip { font-size: 0.85em; padding: 1px 8px; border-radius: 10px; background: var(--mind-row-alt); }
  .plan-chip.overdue { color: var(--mind-yellow); }
  .group-title { margin: 14px 0 6px; font-weight: 600; }
  .queue-item { cursor: grab; }
  .queue-item.dragging { opacity: 0.45; }
  .queue-item.selected { outline: 2px solid var(--mind-accent); outline-offset: -2px; background: color-mix(in srgb, var(--mind-accent) 12%, var(--vscode-editor-background)); }
  .item-line { user-select: none; }
  #selbar { position: sticky; top: 0; z-index: 3; padding: 6px 8px; margin: 0 0 8px; border-radius: 6px; background: var(--vscode-editor-background); border: 1px solid var(--mind-accent); }
  .queue-item .handle { opacity: 0.5; margin-right: 6px; user-select: none; }
  .queue-item:focus-visible { outline: 2px solid var(--mind-accent); outline-offset: 2px; }
  .timing { font-size: 0.85em; padding: 1px 8px; border-radius: 10px; border: 1px solid currentColor; white-space: nowrap; }
  .timing.now { color: var(--mind-red); }
  .timing.today { color: var(--mind-yellow); }
  .timing.this-week { color: var(--mind-accent); }
  .timing.can-wait { color: var(--vscode-descriptionForeground, inherit); }
  /* The page does not scroll; each column does, so a long goal list and a long signal list never move together. */
  body { height: 100vh; display: flex; flex-direction: column; overflow: hidden; }
  /* Use the whole panel width; the shared page style caps it for reading-width pages. */
  html body { max-width: none; margin: 0; }
  .queue-cols { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(300px, 1fr) minmax(360px, 1fr); gap: 20px; }
  .queue-cols > section { min-height: 0; overflow-y: auto; padding-right: 6px; }
  @media (max-width: 760px) { .queue-cols { grid-template-columns: 1fr; grid-template-rows: 1fr 1fr; } }
  .search { display: flex; gap: 6px; margin: 0 0 8px; }
  .search input { flex: 1; min-width: 0; }
  .group-title[hidden], .queue-item[hidden], .empty[hidden] { display: none; }
  .col-title { margin: 0 0 8px; font-weight: 600; }
  .queue-cols.focus-mode { grid-template-columns: minmax(300px, 1fr); }
  .interruptions { margin: 0 0 12px; }
  .interruption { border-left: 3px solid var(--mind-red); }
  .resolutions { margin: 0 0 12px; }
  .resolution { border-left: 3px solid var(--mind-yellow); }
  .goal-card { border-left: 3px solid var(--mind-purple); }
  .goal-card.drop-over { outline: 2px dashed var(--mind-accent); outline-offset: 2px; background: color-mix(in srgb, var(--mind-accent) 10%, transparent); }
  .goal-card .queue-item { margin-left: 10px; }
  .goal-card[draggable="true"] { cursor: grab; }
  .goal-card.dragging { opacity: 0.45; }
  .col-title.drop-over { outline: 2px dashed var(--mind-accent); outline-offset: 2px; }
  .linked { display: none; }
  .show-linked .linked { display: block; }
  .strip-toggle { display: inline-flex; gap: 6px; align-items: center; margin-left: auto; }
  .goal-title { flex: 1; min-width: 0; cursor: pointer; }
  .goal-title input { font: inherit; }
  .goal-card.sub { border-left-color: var(--mind-accent); }
  .new-goal { display: flex; gap: 6px; margin: 0 0 10px; }
  .new-goal input { flex: 1; min-width: 0; }
  .queue-item.card { padding: 6px 10px; margin: 4px 0; }
  .item-line { display: flex; gap: 8px; align-items: center; justify-content: space-between; cursor: pointer; }
  .item-line .who { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .summary-line { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; opacity: 0.85; }
  .queue-item .body { display: none; margin-top: 6px; }
  .queue-item.open .body { display: block; }
  .strip { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; margin: 0 0 12px; }
  #transcript { white-space: pre-wrap; margin: 6px 0; padding: 8px 10px; background: var(--mind-row-alt); border-radius: 4px; }
  #audio-box audio { width: 100%; max-width: 480px; }
  .goal-actions { display: flex; gap: 6px; margin-top: 4px; }
  .icon-btn { display: inline-flex; align-items: center; justify-content: center; padding: 3px 7px; }
  .icon-btn svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; pointer-events: none; }
  .col-sub { margin: 10px 0 4px; font-size: 0.9em; opacity: 0.8; font-weight: 600; }
  .prune-card { border-left: 3px solid var(--mind-yellow); }
  .look .goal-card { border-left-color: var(--mind-yellow); }
  .flag { font-size: 0.85em; padding: 1px 8px; border-radius: 10px; border: 1px solid currentColor; }
  .flag.overdue { color: var(--mind-red); }
  .flag.review { color: var(--mind-yellow); }
  .draft-preview { margin-top: 4px; padding-left: 8px; border-left: 3px solid var(--vscode-textBlockQuote-border, #888); opacity: 0.85; }
`;

/**
 * Drag to reorder: the card under the pointer is moved in the DOM as you
 * drag, and the full id order is posted on drop. Alt+Up / Alt+Down moves a
 * focused card for keyboard use. The extension saves the order and does not
 * re-render, so the list does not jump.
 */
const QUEUE_SCRIPT = `
(function () {
  // Selection follows the usual list conventions: Ctrl/Cmd+click toggles one
  // card, Shift+click selects everything between the last clicked card and this
  // one (added to the selection when Ctrl/Cmd is also held), and a plain click
  // clears the selection and expands or collapses the card.
  var selected = {};
  var anchor = null;
  function cards() {
    var l = document.getElementById('queue-list');
    return l ? Array.prototype.slice.call(l.querySelectorAll('.queue-item')) : [];
  }
  // Selection covers every record card: unlinked signals in the list and the
  // records shown under goals. A card that is filtered out or collapsed away
  // (display: none) is not part of the selection a click or drag acts on.
  function allCards() { return Array.prototype.slice.call(document.querySelectorAll('.queue-item')); }
  function isShown(c) { return !c.hidden && c.offsetParent !== null; }
  function visibleCards(scope) {
    return Array.prototype.filter.call((scope || document).querySelectorAll('.queue-item'), isShown);
  }
  function selectedIds() {
    return allCards().filter(function (c) { return selected[c.dataset.itemId] && isShown(c); }).map(function (c) { return c.dataset.itemId; });
  }
  function paint() {
    var n = 0;
    allCards().forEach(function (c) {
      var on = !!selected[c.dataset.itemId];
      c.classList.toggle('selected', on);
      if (on) n++;
    });
    var bar = document.getElementById('selbar');
    if (bar) {
      bar.hidden = n === 0;
      document.getElementById('selcount').textContent = n + ' selected';
    }
  }
  function clearSelection() { selected = {}; paint(); }
  document.addEventListener('mousedown', function (e) {
    if (e.shiftKey && e.target.closest && e.target.closest('.item-line')) e.preventDefault();
  });
  document.addEventListener('click', function (e) {
    var line = e.target.closest && e.target.closest('.item-line');
    if (!line) return;
    var card = line.parentElement;
    var id = card.dataset.itemId;
    // Shift selects a range within one column, in the order the cards appear.
    var all = visibleCards(card.closest('section'));
    var index = all.indexOf(card);
    if (index < 0) { card.classList.toggle('open'); return; }
    var additive = e.ctrlKey || e.metaKey;
    if (e.shiftKey) {
      var from = anchor === null ? -1 : all.findIndex(function (c) { return c.dataset.itemId === anchor; });
      if (from < 0) from = index;
      if (!additive) selected = {};
      for (var i = Math.min(from, index); i <= Math.max(from, index); i++) selected[all[i].dataset.itemId] = true;
    } else if (additive) {
      if (selected[id]) delete selected[id]; else selected[id] = true;
      anchor = id;
    } else {
      selected = {};
      anchor = id;
      card.classList.toggle('open');
    }
    paint();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') clearSelection();
  });
  [['sel-today', 'today'], ['sel-tomorrow', 'tomorrow'], ['sel-backlog', 'backlog']].forEach(function (pair) {
    var b = document.getElementById(pair[0]);
    if (b) b.addEventListener('click', function () { flushScroll(); post({ command: 'plan', items: selectedIds(), when: pair[1] }); });
  });
  var clearButton = document.getElementById('sel-clear');
  if (clearButton) clearButton.addEventListener('click', clearSelection);
  var goalPicker = document.getElementById('sel-goal');
  if (goalPicker) goalPicker.addEventListener('change', function () {
    if (goalPicker.value) { flushScroll(); post({ command: 'link', items: selectedIds(), goal: goalPicker.value }); }
    goalPicker.value = '';
  });
  // Search: every word must appear in the card's data-search text, which holds
  // the attributes the card shows. Filtering is local, so typing never reloads.
  var searchInput = document.getElementById('signal-search');
  function applySearch() {
    var words = (searchInput ? searchInput.value : '').toLowerCase().split(/\\s+/).filter(Boolean);
    var shown = 0;
    cards().forEach(function (c) {
      var hay = c.getAttribute('data-search') || '';
      var match = words.every(function (w) { return hay.indexOf(w) >= 0; });
      c.hidden = !match;
      if (match) shown++; else delete selected[c.dataset.itemId];
    });
    // A day heading is hidden when every card under it is.
    var list = document.getElementById('queue-list');
    if (list) {
      var heading = null, any = false;
      Array.prototype.forEach.call(list.children, function (el) {
        if (el.classList.contains('group-title')) {
          if (heading) heading.hidden = !any;
          heading = el; any = false;
        } else if (!el.hidden) any = true;
      });
      if (heading) heading.hidden = !any;
    }
    var count = document.getElementById('shown-count');
    if (count) count.textContent = words.length ? shown + ' match' + (shown === 1 ? '' : 'es') : shown + ' awaiting action';
    var none = document.getElementById('no-match');
    if (none) none.hidden = !(words.length && shown === 0 && cards().length > 0);
    paint();
  }
  if (searchInput) {
    searchInput.addEventListener('input', function () {
      applySearch();
      post({ command: 'search', text: searchInput.value });
    });
    searchInput.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && searchInput.value) {
        searchInput.value = '';
        applySearch();
        post({ command: 'search', text: '' });
        e.stopPropagation();
      }
    });
    applySearch();
  }
  var goalInput = document.getElementById('new-goal');
  if (goalInput) goalInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && goalInput.value.trim()) {
      post({ command: 'newGoal', text: goalInput.value });
      goalInput.value = '';
    }
  });
  window.addEventListener('message', function (ev) {
    var m = ev.data;
    var status = document.getElementById('audio-status');
    if (m.type === 'transcript') {
      document.getElementById('transcript').textContent = m.text;
      document.getElementById('transcript-box').hidden = false;
    } else if (m.type === 'audioStatus') {
      status.textContent = m.text;
    } else if (m.type === 'audio') {
      var box = document.getElementById('audio-box');
      box.textContent = '';
      var a = document.createElement('audio');
      a.controls = true;
      a.src = m.src;
      box.appendChild(a);
      status.textContent = m.text;
      a.play().catch(function () {});
    }
  });
  // The signal list is absent when goals fill both columns; goal and linked-record
  // drag and drop still work then, only reordering needs the list.
  var list = document.getElementById('queue-list');

  // Each column scrolls on its own, and the page is rebuilt after every change
  // (a link, a plan). The extension keeps the scroll positions and hands them
  // back, so the list stays where it was instead of jumping to the top.
  var columns = Array.prototype.slice.call(document.querySelectorAll('.queue-cols > section'));
  function tops() { return columns.map(function (c) { return Math.round(c.scrollTop); }); }
  function flushScroll() { clearTimeout(scrollTimer); post({ command: 'scroll', tops: tops() }); }
  var scrollTimer = null;
  document.addEventListener('scroll', function () {
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(flushScroll, 150);
  }, true);
  function restoreScroll() { columns.forEach(function (c, i) { c.scrollTop = INITIAL_SCROLL[i] || 0; }); }
  restoreScroll();
  requestAnimationFrame(restoreScroll);
  var dragged = null;
  var dragIds = [];
  var droppedOnTab = false;
  var draggedGoal = null;

  // Linked records are hidden under their goals until asked for, for all goals
  // at once. The extension remembers the choice so a refresh keeps it.
  var linkedToggle = document.getElementById('toggle-linked');
  if (linkedToggle) linkedToggle.addEventListener('click', function () {
    var on = false;
    document.querySelectorAll('.goals-col').forEach(function (col) { on = col.classList.toggle('show-linked'); });
    linkedToggle.textContent = on ? 'Hide linked' : 'Show linked';
    post({ command: 'linkedOpen', open: on });
  });

  // A goal title: click opens the goal's details, double-click renames in
  // place. The click waits briefly so a double-click does not also open details.
  document.querySelectorAll('.goal-title').forEach(function (title) {
    var card = title.closest('.goal-card');
    var goalId = card.getAttribute('data-goal');
    var timer = null;
    title.addEventListener('click', function () {
      if (timer) clearTimeout(timer);
      timer = setTimeout(function () { timer = null; post({ command: 'openGoal', goal: goalId }); }, 250);
    });
    title.addEventListener('dblclick', function () {
      if (timer) { clearTimeout(timer); timer = null; }
      var original = title.textContent;
      var input = document.createElement('input');
      input.type = 'text';
      input.value = original;
      input.setAttribute('aria-label', 'Goal name');
      input.style.width = '100%';
      var done = false;
      // A draggable card would take the mouse away from the text field.
      card.draggable = false;
      function finish(save) {
        if (done) return;
        done = true;
        card.draggable = true;
        var text = input.value.trim();
        title.textContent = save && text ? text : original;
        if (save && text && text !== original) post({ command: 'renameGoal', goal: goalId, text: text });
      }
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); finish(true); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
      });
      input.addEventListener('blur', function () { finish(true); });
      title.textContent = '';
      title.appendChild(input);
      input.focus();
      input.select();
    });
  });

  // Dragging a goal card onto another goal makes it a sub-goal; dropping it on
  // the "Goals" heading makes it top-level. The extension rejects cycles.
  document.querySelectorAll('.goal-card[draggable="true"]').forEach(function (card) {
    card.addEventListener('dragstart', function (e) {
      if (e.target !== card) return;
      draggedGoal = card.getAttribute('data-goal');
      card.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', draggedGoal);
    });
    card.addEventListener('dragend', function () {
      draggedGoal = null;
      card.classList.remove('dragging');
      document.querySelectorAll('.drop-over').forEach(function (el) { el.classList.remove('drop-over'); });
    });
  });
  document.querySelectorAll('[data-goal-root]').forEach(function (goalRoot) {
    goalRoot.addEventListener('dragover', function (e) {
      if (!draggedGoal) return;
      e.preventDefault();
      goalRoot.classList.add('drop-over');
    });
    goalRoot.addEventListener('dragleave', function () { goalRoot.classList.remove('drop-over'); });
    goalRoot.addEventListener('drop', function (e) {
      if (!draggedGoal) return;
      e.preventDefault();
      goalRoot.classList.remove('drop-over');
      flushScroll();
      post({ command: 'moveGoal', goal: draggedGoal, parent: null });
    });
  });

  document.querySelectorAll('[data-drop]').forEach(function (tab) {
    tab.addEventListener('dragover', function (e) {
      if (!dragged) return;
      e.preventDefault();
      tab.classList.add('drop-over');
    });
    tab.addEventListener('dragleave', function () { tab.classList.remove('drop-over'); });
    tab.addEventListener('drop', function (e) {
      if (!dragged) return;
      e.preventDefault();
      tab.classList.remove('drop-over');
      droppedOnTab = true;
      flushScroll();
      post({ command: 'plan', items: dragIds, when: tab.getAttribute('data-drop') });
    });
  });

  document.querySelectorAll('[data-goal]').forEach(function (goal) {
    goal.addEventListener('dragover', function (e) {
      if (!dragged && !draggedGoal) return;
      if (draggedGoal === goal.getAttribute('data-goal')) return;
      e.preventDefault();
      goal.classList.add('drop-over');
    });
    goal.addEventListener('dragleave', function (e) {
      if (!goal.contains(e.relatedTarget)) goal.classList.remove('drop-over');
    });
    goal.addEventListener('drop', function (e) {
      if (draggedGoal) {
        e.preventDefault();
        goal.classList.remove('drop-over');
        flushScroll();
        post({ command: 'moveGoal', goal: draggedGoal, parent: goal.getAttribute('data-goal') });
        return;
      }
      if (!dragged) return;
      e.preventDefault();
      goal.classList.remove('drop-over');
      droppedOnTab = true;
      flushScroll();
      post({ command: 'link', items: dragIds, goal: goal.getAttribute('data-goal') });
    });
  });

  function ids() {
    return Array.prototype.map.call(list.querySelectorAll('.queue-item'), function (c) { return c.dataset.itemId; });
  }
  function save() { post({ command: 'reorder', ids: ids() }); }

  function cardAfter(y) {
    var cards = Array.prototype.filter.call(list.querySelectorAll('.queue-item'), function (c) { return c !== dragged; });
    var best = null, bestOffset = Number.NEGATIVE_INFINITY;
    cards.forEach(function (c) {
      var box = c.getBoundingClientRect();
      var offset = y - box.top - box.height / 2;
      if (offset < 0 && offset > bestOffset) { bestOffset = offset; best = c; }
    });
    return best;
  }

  document.addEventListener('dragstart', function (e) {
    var card = e.target.closest && e.target.closest('.queue-item');
    if (!card || card.getAttribute('draggable') !== 'true') return;
    dragged = card;
    // Dragging a selected card carries the whole selection; dragging any other card drags just that one.
    if (selected[card.dataset.itemId] && selectedIds().length > 1) dragIds = selectedIds();
    else { selected = {}; paint(); dragIds = [card.dataset.itemId]; }
    cards().forEach(function (c) { if (dragIds.indexOf(c.dataset.itemId) >= 0) c.classList.add('dragging'); });
    card.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dragIds.join(','));
  });
  document.addEventListener('dragend', function () {
    if (!dragged) return;
    document.querySelectorAll('.queue-item.dragging').forEach(function (c) { c.classList.remove('dragging'); });
    var reorder = dragIds.length === 1 && !!list && list.contains(dragged);
    dragged = null;
    dragIds = [];
    document.querySelectorAll('.drop-over').forEach(function (el) { el.classList.remove('drop-over'); });
    if (droppedOnTab) { droppedOnTab = false; return; }
    if (reorder) save();
  });
  if (list) {
  list.addEventListener('dragover', function (e) {
    // Reordering moves one card; a multi-card drag only makes sense onto a goal or a tab.
    if (!dragged || dragIds.length !== 1 || !list.contains(dragged)) return;
    e.preventDefault();
    var after = cardAfter(e.clientY);
    if (after) list.insertBefore(dragged, after); else list.appendChild(dragged);
  });
  list.addEventListener('drop', function (e) { if (dragged) e.preventDefault(); });

  list.addEventListener('keydown', function (e) {
    if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    var card = e.target.closest && e.target.closest('.queue-item');
    if (!card || e.target !== card) return;
    e.preventDefault();
    var sibling = e.key === 'ArrowUp' ? card.previousElementSibling : card.nextElementSibling;
    if (!sibling) return;
    if (e.key === 'ArrowUp') list.insertBefore(card, sibling); else list.insertBefore(sibling, card);
    card.focus();
    save();
  });
  }
})();
`;

/**
 * Queue — plan the work, then do it. Every item is either planned for a day
 * or in the backlog. Today is the working list: what you planned for today
 * plus anything carried over. Each item shows when it needs you (and why) and
 * offers the actions that fit it. Drag cards to reorder, or drop one on the
 * Today or Backlog tab to plan it.
 */
export class QueuePanel extends SectionPanel {
  private static current: QueuePanel | undefined;
  /** Remembered between reopenings of the panel. */
  private static view: QueueView = "today";
  /** The signal search text, remembered so a refresh does not clear it. */
  private static search = "";
  /** Whether linked records show under their goals (all goals at once). */
  private static showLinked = false;
  /** Goals in both columns, so a record can be dragged from one goal to another. */
  private static goalsBothSides = false;
  /** Whether Goals outside the focus set are listed. Never shown with a count. */
  private static showLater = false;
  /** Focus mode: only the focus set and its messages are on screen, nothing else. */
  private static focusMode = false;
  /** When Focus mode was last turned on; urgent messages since then are held. Null before the first time. */
  private static focusSince: string | null = null;
  /** Held urgent messages a break has let through, and ones set aside with Later. */
  private static released = new Set<string>();
  private static dismissed = new Set<string>();
  /** Messages waiting in the focus set at the last load, to see when one is finished. */
  private static focusItemIds: string[] = [];
  /** The next load is a break (a goal done, the next focus set, Focus mode off). */
  private static pendingBreak = false;
  /** Emails the pull request and issue rule wants to move to Trash, and recent moves. */
  private resolutions: Resolution[] = [];
  private interruptionMode: InterruptionMode = "breaks";
  private breakThroughMinutes = 30;
  /** Scroll offset of each column, kept so a re-render does not send them back to the top. */
  private static scroll: number[] = [0, 0];
  private items: QueueItem[] = [];
  private goals: Goal[] = [];
  private focusLimit = 3;
  private summary: { absorbedToday: number } = { absorbedToday: 0 };
  private loadError: string | undefined;

  static show(): void {
    if (QueuePanel.current) {
      QueuePanel.current.reveal();
      QueuePanel.current.load();
      return;
    }
    QueuePanel.current = new QueuePanel();
  }

  /** Called by other panels after they change queue state. */
  static refreshIfOpen(): void {
    QueuePanel.current?.load();
  }

  private constructor() {
    super("mind.queue", "Queue — mind");
    // Reload when the server records something shown here (live-events.ts).
    this.followEvents(
      ["signal.", "action.", "goal.", "thought.", "sending.", "reply.", "commitment."],
      () => void this.load(),
    );
    this.load();
  }

  protected onDispose(): void {
    QueuePanel.current = undefined;
  }

  protected onMessage(msg: unknown): void {
    const m = msg as {
      command?: string;
      item?: string;
      act?: string;
      ids?: unknown;
      id?: string;
      view?: string;
      when?: string;
      goal?: string;
      parent?: string | null;
      open?: boolean;
      text?: string;
      state?: string;
      items?: unknown;
      tops?: unknown[];
      choice?: string;
    };
    const itemIds = Array.isArray(m.items)
      ? m.items.filter((v): v is string => typeof v === "string")
      : m.item
        ? [m.item]
        : [];
    if (m.command === "refresh") this.load();
    else if (m.command === "search") QueuePanel.search = (m.text ?? "").slice(0, 200);
    else if (m.command === "renameGoal" && m.goal && m.text?.trim()) {
      void this.renameGoal(m.goal, m.text.trim());
    } else if (m.command === "openGoal" && m.goal && this.goals.some((g) => g.id === m.goal)) {
      void vscode.commands.executeCommand("mind.goal.open", m.goal);
    } else if (m.command === "moveGoal" && m.goal && m.parent !== undefined) {
      void this.moveGoal(m.goal, m.parent);
    } else if (m.command === "focusGoal" && m.goal) {
      void this.focusGoal(m.goal);
    } else if (m.command === "laterGoal" && m.goal) {
      void this.laterGoal(m.goal);
    } else if (m.command === "toggleFocusMode") {
      QueuePanel.focusMode = !QueuePanel.focusMode;
      QueuePanel.scroll = [0, 0];
      if (QueuePanel.focusMode) {
        QueuePanel.focusSince = new Date().toISOString();
        QueuePanel.released = new Set();
        QueuePanel.focusItemIds = focusModeView(this.goals, this.items).items.map((i) => i.id);
      } else {
        // Turning Focus mode off is a break: whatever was held is shown.
        this.release();
      }
      this.render();
    } else if (m.command === "goalDone" && m.goal) {
      void this.goalDone(m.goal);
    } else if (m.command === "goalDelete" && m.goal) {
      void this.goalDelete(m.goal);
    } else if (m.command === "nextFocusSet") {
      void this.nextFocusSet();
    } else if (m.command === "addToFocus" && m.item) {
      void this.addToFocus(m.item);
    } else if (
      (m.command === "resolutionTrash" ||
        m.command === "resolutionKeep" ||
        m.command === "resolutionRestore") &&
      typeof m.id === "string"
    ) {
      void this.resolve(m.command, m.id);
    } else if (m.command === "setAside" && m.item) {
      QueuePanel.dismissed.add(m.item);
      this.render();
    } else if (m.command === "toggleLater") {
      QueuePanel.showLater = !QueuePanel.showLater;
      this.render();
    } else if (
      m.command === "prune" &&
      m.goal &&
      (m.choice === "keep" || m.choice === "later" || m.choice === "drop")
    ) {
      void this.pruneGoal(m.goal, m.choice);
    } else if (m.command === "goalDates" && m.goal) {
      void this.setGoalDates(m.goal);
    } else if (m.command === "linkedOpen") QueuePanel.showLinked = m.open === true;
    else if (m.command === "toggleGoalsBothSides") {
      QueuePanel.goalsBothSides = !QueuePanel.goalsBothSides;
      QueuePanel.scroll = [0, 0];
      this.render();
    } else if (m.command === "scroll" && Array.isArray(m.tops)) {
      QueuePanel.scroll = m.tops
        .slice(0, 2)
        .map((v) =>
          typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(v, 1e7)) : 0,
        );
    } else if (m.command === "view" && VIEWS.some((v) => v.id === m.view)) {
      QueuePanel.view = m.view as QueueView;
      // A different list starts at its top; the goals column keeps its place.
      QueuePanel.scroll = [QueuePanel.scroll[0] ?? 0, 0];
      this.load();
    } else if (m.command === "plan" && itemIds.length > 0 && m.when) this.plan(itemIds, m.when);
    else if (m.command === "planDue") this.planDue();
    else if (m.command === "itemAction" && m.item && m.act) this.runAction(m.item, m.act);
    else if (m.command === "details" && m.item) {
      vscode.commands.executeCommand("mind.queue.item", m.item);
    } else if (m.command === "open" && m.id) {
      vscode.commands.executeCommand("mind.signal.open", m.id);
    } else if (m.command === "link" && itemIds.length > 0 && m.goal) {
      void this.link(itemIds, m.goal);
    } else if (m.command === "unlink" && itemIds.length > 0) {
      void this.link(itemIds, null);
    } else if (m.command === "newGoal" && m.text?.trim()) {
      void this.newGoal(m.text.trim());
    } else if (m.command === "transcript") {
      void this.showTranscript();
    } else if (m.command === "audio") {
      void this.playAudio();
    } else if (m.command === "reorder" && Array.isArray(m.ids)) {
      this.saveOrder(m.ids.filter((v): v is string => typeof v === "string"));
    }
  }

  private async load(): Promise<void> {
    try {
      const [items, goals, summary, focus] = await Promise.all([
        apiFetch<QueueItem[]>("/queue"),
        apiFetch<Goal[]>("/goals"),
        apiFetch<{ absorbedToday: number }>("/summary"),
        apiFetch<{
          limit: number;
          interruptions?: InterruptionMode;
          breakThroughMinutes?: number;
        }>("/admin/focus").catch(() => ({
          limit: 3,
          interruptions: undefined,
          breakThroughMinutes: undefined,
        })),
      ]);
      this.items = items;
      this.goals = goals;
      this.resolutions = await apiFetch<Resolution[]>("/resolutions").catch(() => []);
      this.focusLimit = focus.limit;
      this.interruptionMode = focus.interruptions ?? "breaks";
      this.breakThroughMinutes = focus.breakThroughMinutes ?? 30;
      this.noteBreaks();
      this.summary = summary;
      this.loadError = undefined;
    } catch (err) {
      this.loadError = String(err);
    }
    this.render();
  }

  private async runAction(itemId: string, actionId: string): Promise<void> {
    // Look the action up from loaded data; the webview only supplies ids.
    const item = this.items.find((i) => i.id === itemId);
    const action = item?.actions.find((a) => a.id === actionId);
    if (!item || !action) return;
    if (await runItemAction(item, action)) this.load();
  }

  /** Plans items: "today", "tomorrow", "backlog", or "choose" to pick a date (one item only). */
  private async plan(requested: string[], when: string): Promise<void> {
    const ids = requested.filter((id) => this.items.some((i) => i.id === id));
    if (ids.length === 0 || (when === "choose" && ids.length > 1)) return;
    const today = localDate();
    let date: string | null | undefined;
    if (when === "today") date = today;
    else if (when === "tomorrow") date = addDays(today, 1);
    else if (when === "backlog") date = null;
    else if (when === "choose") date = await this.pickDate(today);
    if (date === undefined) return;
    await this.savePlan(ids, date);
  }

  /** Plans every unplanned item that is already due, for today. */
  private async planDue(): Promise<void> {
    const today = localDate();
    const ids = dueUnplanned(this.items, today).map((i) => i.id);
    if (ids.length > 0) await this.savePlan(ids, today);
  }

  /** undefined = cancelled, null = backlog, otherwise a date. */
  private pickDate(
    today: string,
    placeHolder = "Plan this for…",
    noneLabel = "Backlog",
    noneDescription = "no plan",
  ): Promise<string | null | undefined> {
    return pickDay(today, placeHolder, noneLabel, noneDescription);
  }

  private async savePlan(ids: string[], date: string | null): Promise<void> {
    try {
      await apiFetch("/queue/plan", { method: "PUT", body: JSON.stringify({ ids, date }) });
    } catch (err) {
      vscode.window.showErrorMessage(`mind: could not save the plan. ${String(err)}`);
    }
    this.load();
  }

  private async saveOrder(ids: string[]): Promise<void> {
    // `ids` are the items in the current view, in their new order. The server
    // puts them back into the slots they occupied; other items are untouched.
    try {
      await apiFetch("/queue/order", { method: "PUT", body: JSON.stringify({ ids }) });
    } catch (err) {
      vscode.window.showErrorMessage(`mind: could not save the order. ${String(err)}`);
      this.load();
    }
  }

  private async link(requested: string[], goalId: string | null): Promise<void> {
    if (goalId !== null && !this.goals.some((g) => g.id === goalId)) return;
    const signalIds = [
      ...new Set(this.items.filter((i) => requested.includes(i.id)).map((i) => i.signalId)),
    ];
    const failures: string[] = [];
    for (const signalId of signalIds) {
      try {
        await apiFetch(`/signals/${encodeURIComponent(signalId)}/thought`, {
          method: goalId === null ? "DELETE" : "PUT",
          ...(goalId === null ? {} : { body: JSON.stringify({ thoughtId: goalId }) }),
        });
      } catch (err) {
        failures.push(String(err));
      }
    }
    if (failures.length > 0) {
      vscode.window.showErrorMessage(
        `mind: could not ${goalId === null ? "unlink" : "link"} ${failures.length} of ${signalIds.length} items. ${failures[0]}`,
      );
    }
    this.load();
  }

  private async newGoal(title: string): Promise<void> {
    try {
      await apiFetch("/thoughts", {
        method: "POST",
        body: JSON.stringify({ title, body: "", directionId: null, state: "goal", parentId: null }),
      });
    } catch (err) {
      vscode.window.showErrorMessage(`mind: could not create the goal. ${String(err)}`);
    }
    this.load();
  }

  private async renameGoal(goalId: string, title: string): Promise<void> {
    const goal = this.goals.find((g) => g.id === goalId);
    if (!goal || title === goal.title) return;
    await this.patchGoal(goalId, { title }, "rename the goal");
  }

  /** Makes a goal a sub-goal of `parentId`, or top-level when null. */
  private async moveGoal(goalId: string, parentId: string | null): Promise<void> {
    if (!canMoveUnder(this.goals, goalId, parentId)) return;
    await this.patchGoal(goalId, { parentId }, "move the goal");
  }

  private async patchGoal(goalId: string, change: object, what: string): Promise<void> {
    try {
      await apiFetch(`/thoughts/${encodeURIComponent(goalId)}`, {
        method: "PATCH",
        body: JSON.stringify(change),
      });
    } catch (err) {
      vscode.window.showErrorMessage(`mind: could not ${what}. ${String(err)}`);
    }
    GoalDetailPanel.refreshIfOpen();
    this.load();
  }

  /** Puts a Goal in focus. When the set is full, asks which Goal to move to Later. */
  private async focusGoal(goalId: string): Promise<void> {
    try {
      await apiFetch(`/goals/${encodeURIComponent(goalId)}/focus`, { method: "POST" });
    } catch (err) {
      const full = parseFocusFull(err);
      if (!full) {
        vscode.window.showErrorMessage(`mind: could not focus the goal. ${String(err)}`);
        this.load();
        return;
      }
      const choice = await vscode.window.showQuickPick(
        full.focused.map((g) => ({ label: g.title, id: g.id })),
        {
          placeHolder: `Focus is full (${full.limit}). Move which goal to Later?`,
        },
      );
      if (choice) {
        try {
          await apiFetch(`/goals/${encodeURIComponent(choice.id)}/focus`, { method: "DELETE" });
          await apiFetch(`/goals/${encodeURIComponent(goalId)}/focus`, { method: "POST" });
        } catch (swapErr) {
          vscode.window.showErrorMessage(`mind: could not swap the goals. ${String(swapErr)}`);
        }
      }
    }
    this.load();
  }

  private async laterGoal(goalId: string): Promise<void> {
    try {
      await apiFetch(`/goals/${encodeURIComponent(goalId)}/focus`, { method: "DELETE" });
    } catch (err) {
      vscode.window.showErrorMessage(`mind: could not move the goal to Later. ${String(err)}`);
    }
    this.load();
  }

  /** Answers "still want this?". Dropping closes the goal and keeps its signals. */
  private async pruneGoal(goalId: string, choice: "keep" | "later" | "drop"): Promise<void> {
    try {
      await apiFetch(`/goals/${encodeURIComponent(goalId)}/prune`, {
        method: "POST",
        body: JSON.stringify({ choice }),
      });
    } catch (err) {
      vscode.window.showErrorMessage(`mind: could not update the goal. ${String(err)}`);
    }
    GoalDetailPanel.refreshIfOpen();
    this.load();
  }

  /** Sets or clears a Goal's review date and deadline. Both are optional hints. */
  private async setGoalDates(goalId: string): Promise<void> {
    const what = await vscode.window.showQuickPick(
      [
        { label: "Review on…", field: "reviewAt" as const },
        { label: "Due by…", field: "escalateBy" as const },
      ],
      { placeHolder: "Which date?" },
    );
    if (!what) return;
    const today = localDate(new Date());
    const date = await this.pickDate(
      today,
      what.field === "reviewAt" ? "Look at this goal again on…" : "This goal is due by…",
      "Clear",
      "remove the date",
    );
    if (date === undefined) return;
    await this.patchGoal(goalId, { [what.field]: goalDateIso(what.field, date) }, "save the date");
  }

  private post(message: unknown): void {
    void this.panel.webview.postMessage(message);
  }

  private async showTranscript(): Promise<void> {
    try {
      const { text } = await apiFetch<{ text: string }>("/summary");
      this.post({ type: "transcript", text });
    } catch (err) {
      vscode.window.showErrorMessage(`mind: could not load the summary. ${String(err)}`);
    }
  }

  /** Renders the audio when there is none or it is out of date, then plays it. */
  private async playAudio(): Promise<void> {
    try {
      const meta = await apiFetch<{ audio: { stale: boolean } | null }>("/summary");
      if (!meta.audio || meta.audio.stale) {
        this.post({
          type: "audioStatus",
          text: "Rendering audio (the first run may download the voice)…",
        });
        await apiFetch("/summary/audio", { method: "POST" });
      }
      const wav = await apiFetchBytes("/summary/audio");
      this.post({
        type: "audio",
        src: `data:audio/wav;base64,${wav.toString("base64")}`,
        text: "",
      });
    } catch (err) {
      this.post({ type: "audioStatus", text: readableAudioError(err) });
    }
  }

  private render(): void {
    if (this.loadError) {
      this.panel.webview.html = this.shell(
        "Queue",
        `<p class="danger">Can't reach the mind server.</p>
         <p class="sub">${esc(this.loadError)}</p>
         <button data-action="refresh">↺ Retry</button>`,
      );
      return;
    }

    const now = new Date();
    const today = localDate(now);
    if (QueuePanel.focusMode) {
      this.renderFocusMode(today, now);
      return;
    }
    const view = QueuePanel.view;
    const unlinked = unlinkedItems(this.items);
    const counts = viewCounts(unlinked, today);
    const shown = unlinked.filter((i) => inView(i, view, today));
    const goals = sortGoals(this.goals, now);

    const tabs = VIEWS.map(
      (v) =>
        `<button class="tab ${v.id === view ? "active" : ""}" data-action="view" data-view="${v.id}"${
          v.id === "today" ? ' data-drop="today"' : v.id === "backlog" ? ' data-drop="backlog"' : ""
        }>${esc(v.label)}<span class="count">${counts[v.id]}</span></button>`,
    ).join("");

    let content: string;
    if (view === "upcoming") {
      // Grouped by day; ordering within a day is by the saved order, but
      // cross-day dragging is not offered, so cards are not draggable here.
      content = groupByDate(shown)
        .map(
          (
            g,
          ) => `<div class="group-title">${esc(planLabel(g.date, today))} <span class="meta">${g.items.length}</span></div>
            ${g.items.map((i) => this.renderItem(i, today, false)).join("")}`,
        )
        .join("");
    } else {
      content = shown
        .map((i, n) => this.renderItem(i, today, true, view === "today" && n === 0))
        .join("");
    }

    const due = view === "today" ? dueUnplanned(unlinked, today) : [];
    const dueBanner =
      due.length > 0
        ? `<div class="card" style="border-left: 3px solid var(--mind-red);">
             <strong>${due.length} unplanned signal${due.length === 1 ? " is" : "s are"} due today or already overdue.</strong>
             <div class="toolbar" style="margin: 6px 0 0;"><button data-action="planDue">Add ${due.length === 1 ? "it" : "them"} to today</button></div>
           </div>`
        : "";

    const empty: Record<QueueView, string> = {
      today: `Nothing is planned for today.${
        counts.backlog > 0
          ? ` <button data-action="view" data-view="backlog">Plan from the backlog (${counts.backlog})</button>`
          : ""
      }`,
      upcoming: "Nothing is planned for a later day.",
      backlog: "The backlog is empty. Everything awaiting action has a plan.",
      all: "Nothing unlinked is awaiting action.",
    };

    const tree = goalTree(this.goals, now);
    const fv = focusView(this.goals, QueuePanel.showLater);
    const shownTree = goalTree(fv.shown, now);
    const goalCards = shownTree.map((n) => this.renderGoal(n.goal, n.depth, today, now)).join("");
    const pruneCards = fv.prune.map((g) => this.renderPrune(g)).join("");
    const lookCards = fv.needsLook
      .map((g) => this.renderGoal(g, 0, today, now, true, true))
      .join("");
    // The second goals column is only somewhere to drop records, so it shows no records.
    const dropGoalCards = tree
      .map((n) => this.renderGoal(n.goal, n.depth, today, now, false))
      .join("");
    const overdueGoals = goals.filter((g) => goalFlags(g, now).includes("overdue")).length;
    const reviewGoals = goals.filter((g) => goalFlags(g, now).includes("review")).length;

    const both = QueuePanel.goalsBothSides;
    // With goals on both sides every goal must show its records, or there is
    // nothing to drag between them.
    const linkedShown = both || QueuePanel.showLinked;
    const goalsColumn = (primary: boolean) => `
        <section class="goals-col${primary && linkedShown ? " show-linked" : ""}">
          ${
            primary
              ? '<h3 class="col-title" data-goal-root title="Drop a goal here to make it top-level">Goals</h3>'
              : '<h3 class="col-title">Move to goal</h3>'
          }
          ${
            primary && !both && this.items.some((i) => i.goalId !== null)
              ? `<div class="toolbar"><button id="toggle-linked">${QueuePanel.showLinked ? "Hide linked" : "Show linked"}</button></div>`
              : ""
          }
          ${
            primary
              ? `<div class="new-goal">
            <input id="new-goal" type="text" placeholder="New goal" aria-label="New goal" />
            <button data-action="newGoal" data-value-from="#new-goal">Add</button>
          </div>`
              : ""
          }
          ${primary && pruneCards ? `<div class="prune"><h4 class="col-sub">Still want these?</h4>${pruneCards}</div>` : ""}
          ${primary && lookCards ? `<div class="look"><h4 class="col-sub">Needs a look</h4>${lookCards}</div>` : ""}
          ${
            primary && fv.choosing
              ? `<p class="sub">Choose up to ${this.focusLimit} goals to focus on with Focus. The rest move to Later, and come back when a signal arrives or a date nears.</p>`
              : ""
          }
          ${
            (primary ? goalCards : dropGoalCards) ||
            (primary && fv.hasLater
              ? '<p class="empty">Nothing in focus. Focus a goal, or show the later ones.</p>'
              : '<p class="empty">No goals yet.</p>')
          }
          ${primary && fv.hasLater ? `<div class="toolbar"><button data-action="toggleLater">${QueuePanel.showLater ? "Hide later goals" : "Show later goals"}</button></div>` : ""}
        </section>`;

    const body = `
      <div class="strip">
        <span class="meta">${this.summary.absorbedToday} handled without reaching you today</span>
        ${overdueGoals > 0 ? `<span class="flag overdue">${overdueGoals} goal${overdueGoals === 1 ? "" : "s"} overdue</span>` : ""}
        ${reviewGoals > 0 ? `<span class="flag review">${reviewGoals} due for review</span>` : ""}
        <button data-action="transcript">Transcript</button>
        <button data-action="audio">▶ Audio</button>
        <span id="audio-status" class="meta"></span>
        <span class="strip-toggle">${toggleSwitch(false, "toggleFocusMode", {})} <span>Focus mode</span></span>
        <span class="strip-toggle">${toggleSwitch(both, "toggleGoalsBothSides", {})} <span>Goals in both columns</span></span>
      </div>
      <div id="transcript-box" hidden><pre id="transcript"></pre></div>
      <div id="audio-box"></div>
      ${this.interruptionBox(focusModeView(this.goals, this.items).goals)}
      ${this.resolutionBox()}
      <div class="queue-cols">
        ${goalsColumn(true)}
        ${
          both
            ? goalsColumn(false)
            : `<section>
          <h3 class="col-title">Not linked to a goal</h3>
          <div class="tabs">${tabs}</div>
          <div class="search">
            <input id="signal-search" type="search" value="${esc(QueuePanel.search)}" placeholder="Filter signals" aria-label="Filter signals by any visible text" />
          </div>
          <div class="toolbar">
            <button data-action="refresh">↺ Refresh</button>
            <span id="shown-count" class="meta">${shown.length} awaiting action</span>
          </div>
          <div id="selbar" class="toolbar" hidden>
            <span id="selcount" class="meta"></span>
            <button id="sel-today">Today</button>
            <button id="sel-tomorrow">Tomorrow</button>
            <button id="sel-backlog">Backlog</button>
            <select id="sel-goal" aria-label="Link selected to a goal">
              <option value="">Link to goal…</option>
              ${tree.map((n) => `<option value="${esc(n.goal.id)}">${"\u00a0\u00a0".repeat(n.depth)}${esc(n.goal.title)}</option>`).join("")}
            </select>
            <button id="sel-clear">Clear</button>
          </div>
          ${dueBanner}
          <div id="queue-list">${content}</div>
          ${shown.length === 0 ? `<p class="empty">${empty[view]}</p>` : ""}
          <p id="no-match" class="empty" hidden>No signals match this search.</p>
        </section>`
        }
      </div>
    `;
    this.panel.webview.html = this.shell(
      "Queue",
      body,
      QUEUE_STYLE,
      `var INITIAL_SCROLL = ${JSON.stringify(QueuePanel.scroll)};\n${QUEUE_SCRIPT}`,
    );
  }

  /**
   * Focus mode: one column with the goals in focus and the messages linked to
   * them. Unlinked messages, Later goals, and pruning prompts are not shown.
   * Urgent messages outside the focus set wait in a box at the top until a break
   * (interruptions.ts). When nothing in focus is waiting, Next focus set picks
   * what comes next.
   */
  private renderFocusMode(today: string, now: Date): void {
    const fm = focusModeView(this.goals, this.items);
    const cards = goalTree(fm.goals, now)
      .map((n) => this.renderGoal(n.goal, n.depth, today, now))
      .join("");
    const message =
      fm.state === "none-focused"
        ? "Nothing is in focus. Press Next focus set to choose the goals to work on."
        : fm.state === "done"
          ? "Everything in focus is handled. Mark the goals Done, or press Next focus set to choose what comes next."
          : "";
    const body = `
      <div class="strip">
        <span class="meta">${this.summary.absorbedToday} handled without reaching you today</span>
        <button data-action="refresh">↺ Refresh</button>
        <button data-action="nextFocusSet" title="Choose the goals to work on next. The goals in focus now move to Later.">Next focus set…</button>
        <span class="strip-toggle">${toggleSwitch(true, "toggleFocusMode", {})} <span>Focus mode</span></span>
      </div>
      <div class="queue-cols focus-mode">
        <section class="goals-col show-linked">
          ${this.interruptionBox(fm.goals)}
          <h3 class="col-title">In focus</h3>
          ${message ? `<p class="empty">${esc(message)}</p>` : ""}
          ${cards}
        </section>
      </div>
    `;
    this.panel.webview.html = this.shell(
      "Queue",
      body,
      QUEUE_STYLE,
      `var INITIAL_SCROLL = ${JSON.stringify(QueuePanel.scroll)};\n${QUEUE_SCRIPT}`,
    );
  }

  /** Shows held urgent messages at a break; see interruptions.ts. Empty before Focus mode was ever used. */
  private interruptionBox(focusGoals: readonly Goal[]): string {
    if (QueuePanel.focusSince === null) return "";
    const shown = interruptionsToShow(this.items, {
      focusGoalIds: new Set(focusGoals.map((g) => g.id)),
      since: QueuePanel.focusSince,
      // Outside Focus mode everything held has been released, so only Later hides one.
      mode: QueuePanel.focusMode ? this.interruptionMode : "breaks",
      breakThroughMinutes: this.breakThroughMinutes,
      now: new Date(),
      released: QueuePanel.released,
      dismissed: QueuePanel.dismissed,
    });
    if (shown.length === 0) return "";
    const rows = shown
      .map(
        (i) => `<div class="card interruption">
          <div class="item-line"><span class="who"><span class="badge">${esc(channelLabel(i.adapter, i.account))}</span> ${esc(i.sender)}</span><span class="timing ${esc(i.timing.bucket)}" title="${esc(i.timing.reason)}">${esc(timingLabel(i.timing.bucket, i.timing.actBy))}</span></div>
          <div class="summary-line">${esc(i.summary)}</div>
          <div class="goal-actions">
            <button data-action="addToFocus" data-item="${esc(i.id)}" title="Link it to a goal in focus">Add to focus set</button>
            <button data-action="details" data-item="${esc(i.id)}">Open</button>
            <button data-action="setAside" data-item="${esc(i.id)}" title="Hide it here. It stays in the Queue.">Later</button>
          </div>
        </div>`,
      )
      .join("");
    return `<div class="interruptions"><h4 class="col-sub">Arrived while you were focused</h4>${rows}</div>`;
  }

  /**
   * Notification emails whose pull request or issue closed, waiting for you to
   * approve the move to Trash (a Direction at `draft`), and ones moved in the
   * last day, with Restore. Nothing here shows a count.
   */
  private resolutionBox(): string {
    const now = Date.now();
    const pending = this.resolutions.filter((r) => r.status === "trash_pending");
    const moved = this.resolutions.filter(
      (r) => r.status === "trashed" && r.movedAt && now - Date.parse(r.movedAt) < RESTORE_OFFER_MS,
    );
    if (pending.length === 0 && moved.length === 0) return "";
    const what = (r: Resolution) =>
      `${r.key?.startsWith("issue:") ? "Issue" : "Pull request"} ${r.state === "merged" ? "merged" : "closed"}`;
    const row = (r: Resolution, buttons: string) => `<div class="card resolution">
        <div class="item-line"><span class="who">${esc(r.sender)}</span><span class="meta">${esc(what(r))}</span></div>
        <div class="summary-line">${esc(r.subject ?? "(no subject)")}</div>
        <div class="goal-actions">${buttons}</div>
      </div>`;
    return `<div class="resolutions">
      ${
        pending.length
          ? `<h4 class="col-sub">Ready to move to Trash</h4>${pending
              .map((r) =>
                row(
                  r,
                  `<button data-action="resolutionTrash" data-id="${esc(r.id)}">Move to Trash</button>
                   <button data-action="resolutionKeep" data-id="${esc(r.id)}">Keep</button>`,
                ),
              )
              .join("")}`
          : ""
      }
      ${
        moved.length
          ? `<h4 class="col-sub">Moved to Trash today</h4>${moved
              .map((r) =>
                row(
                  r,
                  `<button data-action="resolutionRestore" data-id="${esc(r.id)}">Restore</button>`,
                ),
              )
              .join("")}`
          : ""
      }
    </div>`;
  }

  private async resolve(
    command: "resolutionTrash" | "resolutionKeep" | "resolutionRestore",
    id: string,
  ): Promise<void> {
    if (!this.resolutions.some((r) => r.id === id)) return;
    const verb =
      command === "resolutionTrash" ? "trash" : command === "resolutionKeep" ? "keep" : "restore";
    try {
      await apiFetch(`/resolutions/${encodeURIComponent(id)}/${verb}`, { method: "POST" });
    } catch (err) {
      vscode.window.showErrorMessage(`mind: ${String(err).slice(0, 300)}`);
    }
    await this.load();
  }

  /** A break lets every held urgent message through. */
  private release(): void {
    if (QueuePanel.focusSince === null) return;
    const focusGoals = new Set(focusModeView(this.goals, this.items).goals.map((g) => g.id));
    for (const i of heldUrgent(this.items, focusGoals, QueuePanel.focusSince)) {
      QueuePanel.released.add(i.id);
    }
  }

  /** After a load: a message in the focus set was finished, or a break was asked for. */
  private noteBreaks(): void {
    if (!QueuePanel.focusMode) return;
    const now = focusModeView(this.goals, this.items).items.map((i) => i.id);
    if (QueuePanel.pendingBreak || isBreak(QueuePanel.focusItemIds, now)) this.release();
    QueuePanel.pendingBreak = false;
    QueuePanel.focusItemIds = now;
  }

  /** Deletes a goal made by mistake, after asking. Its sub-goals go too; its signals are unlinked. */
  private async goalDelete(goalId: string): Promise<void> {
    const goal = this.goals.find((g) => g.id === goalId);
    if (!goal) return;
    if (!(await confirmAndDeleteGoal(goal, this.goals))) return;
    GoalDetailPanel.refreshIfOpen();
    await this.load();
  }

  /**
   * Marks a goal done. When it has open sub-goals, asks where they go: done too or up a level.
   * When signals are waiting on it, asks the operator to confirm they will be marked handled;
   * cancelling leaves the goal open.
   */
  private async goalDone(goalId: string): Promise<void> {
    const goal = this.goals.find((g) => g.id === goalId);
    if (!goal) return;
    const parent = goal.parentId ? this.goals.find((g) => g.id === goal.parentId) : undefined;
    let subGoals: "done" | "parent" = "parent";
    if (this.goals.some((g) => g.parentId === goalId)) {
      const done = "Mark them done too";
      const up = parent ? `Move them under “${parent.title}”` : "Make them top-level goals";
      const pick = await vscode.window.showWarningMessage(
        `“${goal.title}” has open sub-goals.`,
        { modal: true },
        done,
        up,
      );
      if (!pick) return;
      subGoals = pick === done ? "done" : "parent";
    }
    if (itemsForGoal(this.items, goalId).length > 0) {
      const handled = "Mark them handled";
      const pick = await vscode.window.showWarningMessage(
        `Signals are still waiting on “${goal.title}”. Marking the goal done marks them handled.`,
        { modal: true },
        handled,
      );
      // Cancel leaves the goal open and the signals waiting.
      if (pick !== handled) return;
    }
    try {
      await apiFetch(`/goals/${encodeURIComponent(goalId)}/done`, {
        method: "POST",
        body: JSON.stringify({ subGoals }),
      });
    } catch (err) {
      vscode.window.showErrorMessage(`mind: could not mark the goal done. ${String(err)}`);
      return;
    }
    QueuePanel.pendingBreak = true;
    await this.load();
  }

  /**
   * Chooses the next focus set from the open goals not in focus, at any level:
   * overdue first, then by deadline. The first ones up to the limit are ticked.
   * The goals in focus now move to Later.
   */
  private async nextFocusSet(): Promise<void> {
    const now = new Date();
    const byId = new Map(this.goals.map((g) => [g.id, g]));
    const candidates = this.goals
      .filter((g) => g.focused !== true)
      .sort(
        (a, b) =>
          Number(goalFlags(b, now).includes("overdue")) -
            Number(goalFlags(a, now).includes("overdue")) ||
          (a.escalateBy ?? "9999").localeCompare(b.escalateBy ?? "9999") ||
          a.title.localeCompare(b.title),
      );
    if (candidates.length === 0) {
      vscode.window.showInformationMessage("mind: there are no other open goals to focus on.");
      return;
    }
    const picks = await vscode.window.showQuickPick(
      candidates.map((g, n) => {
        const parent = g.parentId ? byId.get(g.parentId) : undefined;
        return {
          label: g.title,
          ...(parent ? { description: `under ${parent.title}` } : {}),
          picked: n < this.focusLimit,
          id: g.id,
        };
      }),
      {
        canPickMany: true,
        title: "Next focus set",
        placeHolder: `Choose up to ${this.focusLimit}. The goals in focus now move to Later.`,
      },
    );
    if (!picks || picks.length === 0) return;
    const chosen = picks.slice(0, this.focusLimit);
    try {
      for (const g of this.goals.filter((x) => x.focused === true)) {
        await apiFetch(`/goals/${encodeURIComponent(g.id)}/focus`, { method: "DELETE" });
      }
      for (const p of chosen) {
        await apiFetch(`/goals/${encodeURIComponent(p.id)}/focus`, { method: "POST" });
      }
    } catch (err) {
      vscode.window.showErrorMessage(`mind: could not set the next focus set. ${String(err)}`);
    }
    if (picks.length > chosen.length) {
      vscode.window.showInformationMessage(
        `mind: the focus set holds ${this.focusLimit}; the first ${this.focusLimit} you ticked are in focus.`,
      );
    }
    QueuePanel.pendingBreak = true;
    await this.load();
  }

  /** Links a held message to a goal in focus, asking which when there is more than one. */
  private async addToFocus(itemId: string): Promise<void> {
    const goals = focusModeView(this.goals, this.items).goals;
    if (goals.length === 0) {
      vscode.window.showInformationMessage("mind: nothing is in focus to add it to.");
      return;
    }
    let goalId = goals[0]?.id;
    if (goals.length > 1) {
      const pick = await vscode.window.showQuickPick(
        goals.map((g) => ({ label: g.title, id: g.id })),
        { title: "Add to which goal in focus?" },
      );
      if (!pick) return;
      goalId = pick.id;
    }
    if (goalId) await this.link([itemId], goalId);
  }

  private renderGoal(
    goal: Goal,
    depth: number,
    today: string,
    now: Date,
    withRecords = true,
    showWhy = false,
  ): string {
    const linked = itemsForGoal(this.items, goal.id);
    const flags = goalFlags(goal, now)
      .map((f) => `<span class="flag ${f}">${f === "overdue" ? "Overdue" : "Review due"}</span>`)
      .join(" ");
    // Sub-goals are siblings in the DOM (indented), not nested, so a drop on a
    // sub-goal never also fires on its parent. Linked records are always
    // rendered; CSS hides them unless the Goals column has `show-linked`.
    return `<div class="card goal-card${depth > 0 ? " sub" : ""}" draggable="true" data-goal="${esc(goal.id)}" style="margin-left: ${depth * 18}px;">
      <div class="toolbar" style="justify-content: space-between; margin-bottom: 2px;">
        <strong class="goal-title" title="Click for details, double-click to rename">${esc(goal.title)}</strong>
        <span>${flags}</span>
      </div>
      ${showWhy && goal.resurfaced?.length ? `<div class="meta">Why: ${esc(reasonText(goal.resurfaced))}</div>` : ""}
      ${goal.nextAction ? `<div class="meta">Next: ${esc(goal.nextAction)}</div>` : ""}
      ${
        withRecords
          ? `<div class="goal-actions">
        ${
          goal.focused
            ? `<button class="icon-btn" data-action="laterGoal" data-goal="${esc(goal.id)}" title="Move to Later" aria-label="Later">${GOAL_ICONS.later}</button>`
            : `<button class="icon-btn" data-action="focusGoal" data-goal="${esc(goal.id)}" title="Put this goal in focus" aria-label="Focus">${GOAL_ICONS.focus}</button>`
        }
        <button class="icon-btn" data-action="goalDates" data-goal="${esc(goal.id)}" title="Set a review date or deadline" aria-label="Dates">${GOAL_ICONS.dates}</button>
        <button class="icon-btn" data-action="goalDone" data-goal="${esc(goal.id)}" title="You finished this goal. It is closed and leaves the Queue." aria-label="Done">${GOAL_ICONS.done}</button>
        <button class="icon-btn" data-action="goalDelete" data-goal="${esc(goal.id)}" title="Delete this goal, made by mistake. Its sub-goals are deleted too; its signals are unlinked, not deleted." aria-label="Delete">${GOAL_ICONS.delete}</button>
      </div>`
          : ""
      }
      ${withRecords && linked.length > 0 ? `<div class="linked">${linked.map((i) => this.renderItem(i, today, true, false, true)).join("")}</div>` : ""}
    </div>`;
  }

  private renderPrune(goal: Goal): string {
    return `<div class="card prune-card">
      <div><strong>${esc(goal.title)}</strong></div>
      <div class="meta">No activity for a while. Still want this?</div>
      <div class="goal-actions">
        <button data-action="prune" data-goal="${esc(goal.id)}" data-choice="keep">Keep</button>
        <button data-action="prune" data-goal="${esc(goal.id)}" data-choice="later">Later</button>
        <button data-action="prune" data-goal="${esc(goal.id)}" data-choice="drop" title="Closes the goal. Its signals stay.">Drop</button>
      </div>
    </div>`;
  }

  private renderItem(
    item: QueueItem,
    today: string,
    draggable: boolean,
    upNext = false,
    linked = false,
  ): string {
    const buttons = item.actions
      // An open-link button only appears when the message contains that link.
      .filter((a) => a.kind !== "openLink" || a.linkAvailable !== false)
      .map(
        (a) =>
          `<button data-action="itemAction" data-item="${esc(item.id)}" data-act="${esc(a.id)}">${esc(a.label)}</button>`,
      )
      .join("");

    const state = planState(item.plannedFor, today);
    const planButtons = [
      state !== "today" && state !== "overdue" ? "today" : null,
      item.plannedFor !== addDays(today, 1) ? "tomorrow" : null,
    ]
      .filter((w): w is "today" | "tomorrow" => w !== null)
      .map(
        (w) =>
          `<button data-action="plan" data-item="${esc(item.id)}" data-when="${w}">${w === "today" ? "Today" : "Tomorrow"}</button>`,
      )
      .join("");

    // Line 1 is the whole identity of the item (channel, sender, when it needs
    // you); line 2 is its summary. The rest opens on click.
    const timing = timingLabel(item.timing.bucket, item.timing.actBy);
    return `<div class="card queue-item${upNext ? " up-next" : ""}"${draggable ? ' draggable="true"' : ""} tabindex="0" data-item-id="${esc(item.id)}" data-search="${esc(itemSearchText(item, today))}">
      <div class="item-line clickable">
        <span class="who">${draggable ? '<span class="handle" aria-hidden="true">⠿</span>' : ""}${upNext ? '<span class="badge">Up next</span> ' : ""}<span class="badge">${esc(channelLabel(item.adapter, item.account))}</span> ${esc(item.sender)}</span>
        <span class="timing ${esc(item.timing.bucket)}" title="${esc(item.timing.reason)}">${esc(timing)}</span>
      </div>
      <div class="summary-line">${esc(item.summary)}</div>
      <div class="body">
        ${item.draftPreview ? `<div class="draft-preview"><span class="meta">Draft reply:</span> ${esc(item.draftPreview)}</div>` : ""}
        <div class="meta" style="margin-top: 4px;">${esc(item.timing.reason)}</div>
        <div class="meta">${item.direction ? `${esc(item.direction.name)} · ` : ""}received ${esc(ago(item.receivedAt))} · <span class="plan-chip ${state === "overdue" ? "overdue" : ""}">${esc(planLabel(item.plannedFor, today))}</span></div>
        <div class="toolbar" style="margin-top: 8px; margin-bottom: 0;">
          ${buttons}
          ${linked ? `<button data-action="unlink" data-item="${esc(item.id)}">Unlink</button>` : `<span class="meta">Plan:</span>${planButtons}<button data-action="plan" data-item="${esc(item.id)}" data-when="choose">Plan…</button>`}
          <button data-action="details" data-item="${esc(item.id)}">Details</button>
          <button data-action="open" data-id="${esc(item.signalId)}">View signal</button>
        </div>
      </div>
    </div>`;
  }
}

/** The server answers audio failures with {error, code}; show its message, not the raw HTTP text. */
function readableAudioError(err: unknown): string {
  const text = String(err);
  const json = text.slice(text.indexOf("{"));
  try {
    const parsed = JSON.parse(json) as { error?: string };
    if (parsed.error) return parsed.error;
  } catch {
    /* not JSON: fall through */
  }
  return text.slice(0, 300);
}
