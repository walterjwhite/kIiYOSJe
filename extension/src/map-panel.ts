import * as vscode from "vscode";
import { apiFetch } from "./api-client.js";
import { ago, channelLabel, timingLabel, workContextLabel } from "./format.js";
import { GoalDetailPanel } from "./goal-detail-panel.js";
import { type Goal, goalTree, itemsForGoal, unlinkedItems } from "./goals.js";
import { type QueueItem, runItemAction } from "./queue-actions.js";
import { QueuePanel } from "./queue-panel.js";
import { itemSearchText } from "./queue-search.js";
import { localDate } from "./queue-view.js";
import { pendingMoves, type Resolution, resolutionWhat } from "./resolutions.js";
import { esc, SectionPanel } from "./webview-base.js";

/**
 * Map — the signals auto-linking could not place, and the one job this screen
 * has: attach them to a goal. Drag a card onto a goal, select cards and press
 * a goal's Assign button or pick one from "Assign to goal…". Once mapped, a
 * signal lives on its goal's page; Unlink there sends it back here.
 *
 * Goals are shown as compact targets on the left — every open goal, focused or
 * Later — so anything can be mapped, not only the focus set.
 *
 * The signal list has the same Logseq-style filters the data tables do, as a
 * bar of field buttons (Source, From, Subject) with chips for what is active.
 * The state lives in the page's localStorage, so a re-render — Refresh, a live
 * event — keeps the filters.
 */

const MAP_STYLE = `
  /* The page does not scroll; each column does. */
  body { height: 100vh; display: flex; flex-direction: column; overflow: hidden; }
  html body { max-width: none; margin: 0; }
  .map-cols { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(260px, 1fr) minmax(360px, 1.4fr); gap: 20px; }
  .map-cols > section { min-height: 0; overflow-y: auto; padding-right: 6px; }
  @media (max-width: 760px) { .map-cols { grid-template-columns: 1fr; grid-template-rows: 1fr 1fr; } }
  .strip { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; margin: 0 0 12px; }
  .search { display: flex; gap: 6px; margin: 0 0 8px; }
  .search input { flex: 1; min-width: 0; }
  .col-title { margin: 0 0 8px; font-weight: 600; }
  .queue-item { cursor: grab; }
  .queue-item.dragging { opacity: 0.45; }
  .queue-item.selected { outline: 2px solid var(--mind-accent); outline-offset: -2px; background: color-mix(in srgb, var(--mind-accent) 12%, var(--vscode-editor-background)); }
  .item-line { user-select: none; }
  #selbar { position: sticky; top: 0; z-index: 3; padding: 6px 8px; margin: 0 0 8px; border-radius: 6px; background: var(--vscode-editor-background); border: 1px solid var(--mind-accent); }
  .queue-item.card { padding: 6px 10px; margin: 4px 0; }
  .item-line { display: flex; gap: 8px; align-items: center; justify-content: space-between; cursor: pointer; }
  .item-line .who { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .summary-line { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; opacity: 0.85; }
  .queue-item .body { display: none; margin-top: 6px; }
  .queue-item.open .body { display: block; }
  .queue-item .handle { opacity: 0.5; margin-right: 6px; user-select: none; }
  .timing { font-size: 0.85em; padding: 1px 8px; border-radius: 10px; border: 1px solid currentColor; white-space: nowrap; }
  .timing.now { color: var(--mind-red); }
  .timing.today { color: var(--mind-yellow); }
  .timing.this-week { color: var(--mind-accent); }
  .timing.can-wait { color: var(--vscode-descriptionForeground, inherit); }
  .goal-card { border-left: 3px solid var(--mind-purple); }
  .goal-card.drop-over { outline: 2px dashed var(--mind-accent); outline-offset: 2px; background: color-mix(in srgb, var(--mind-accent) 10%, transparent); }
  .goal-card .assign-goal { flex: none; }
  .assign-goal:disabled { opacity: 0.45; }
  .fbtn { display: inline-flex; align-items: center; padding: 3px 10px; border-radius: 999px; border: 1px solid var(--mind-border); background: none; color: var(--vscode-foreground); font-size: 0.85em; cursor: pointer; }
  .fbtn:hover { border-color: var(--mind-accent); }
  .fbtn.on { border-color: var(--mind-accent); color: var(--mind-accent); }
  .mind-fpop .fp-input { width: 100%; box-sizing: border-box; margin: 0 0 8px; padding: 5px 8px; border: 1px solid var(--mind-border); border-radius: var(--mind-radius-sm); background: var(--vscode-input-background); color: var(--vscode-input-foreground); font: inherit; }
  .mind-fpop .fp-ops button:disabled { opacity: 0.4; cursor: default; }
  .col-sub { margin: 10px 0 4px; font-size: 0.9em; opacity: 0.8; font-weight: 600; }
  .resolution { border-left: 3px solid var(--mind-yellow); }
  .resolutions { margin: 0 0 12px; }
  .draft-preview { margin-top: 4px; padding-left: 8px; border-left: 3px solid var(--vscode-textBlockQuote-border, #888); opacity: 0.85; }
`;

/**
 * Selection follows the Queue's conventions: Ctrl/Cmd+click toggles one card,
 * Shift+click selects the range since the anchor (added with Ctrl/Cmd), a plain
 * click clears and expands the card, Escape clears. Dragging a selected card
 * carries the whole selection onto a goal.
 */
const MAP_SCRIPT = `
(function () {
  var selected = {};
  var anchor = null;
  var dragged = null;
  var dragIds = [];
  var pops = [];
  function closePops() { pops.forEach(function (p) { p.remove(); }); pops = []; }
  // Structured filters, Logseq-style: a field button opens a popup with an
  // operator and a value; active filters show as chips. The state is kept in
  // localStorage so a re-render keeps it.
  var FILTERS_KEY = 'mind.map.filters';
  var FIELDS = {
    source: { label: 'Source', ops: [['eq', '='], ['ne', '≠']] },
    from: { label: 'From', ops: [['eq', '='], ['ne', '≠'], ['contains', 'contains'], ['ncontains', "doesn't contain"]] },
    subject: { label: 'Subject', ops: [['contains', 'contains'], ['ncontains', "doesn't contain"]] }
  };
  var OP_WORD = { eq: '=', ne: '≠', contains: 'contains', ncontains: "doesn't contain" };
  var filters = {};
  try { filters = JSON.parse(localStorage.getItem(FILTERS_KEY) || '{}') || {}; } catch (e) { filters = {}; }
  function hasOwn(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function saveFilters() { try { localStorage.setItem(FILTERS_KEY, JSON.stringify(filters)); } catch (e) {} }
  function normF(s) { return String(s == null ? '' : s).replace(/\\s+/g, ' ').trim().toLowerCase(); }
  function hasFilters() {
    for (var f in filters) if (hasOwn(filters, f) && FIELDS[f] && filters[f] && filters[f].value) return true;
    return false;
  }
  function filterMatch(c) {
    for (var f in filters) {
      if (!hasOwn(filters, f) || !FIELDS[f]) continue;
      var fl = filters[f];
      if (!fl || !fl.value) continue;
      var v = normF(c.getAttribute('data-f-' + f));
      var fv = normF(fl.value);
      var ok;
      if (fl.op === 'eq') ok = v === fv;
      else if (fl.op === 'ne') ok = v !== fv;
      else if (fl.op === 'contains') ok = v.indexOf(fv) >= 0;
      else ok = v.indexOf(fv) < 0;
      if (!ok) return false;
    }
    return true;
  }
  function escText(s) { var d = document.createElement('span'); d.textContent = s; return d.innerHTML; }
  function renderFilterChips() {
    var bar = document.getElementById('fbar');
    if (!bar) return;
    Array.prototype.forEach.call(bar.querySelectorAll('.mind-fchip, .mind-fclear'), function (n) { n.remove(); });
    bar.querySelectorAll('.fbtn').forEach(function (b) {
      b.classList.toggle('on', !!(filters[b.getAttribute('data-fopen')]));
    });
    var entries = [];
    for (var f in filters) {
      if (hasOwn(filters, f) && FIELDS[f] && filters[f] && filters[f].value) entries.push({ f: f, fl: filters[f] });
    }
    entries.forEach(function (en) {
      var chip = document.createElement('button');
      chip.className = 'mind-fchip';
      chip.type = 'button';
      chip.innerHTML = escText(FIELDS[en.f].label) + ' <span class="meta">' + escText(OP_WORD[en.fl.op] || en.fl.op) + '</span> “' + escText(en.fl.value) + '” <span class="x">×</span>';
      chip.addEventListener('click', function () {
        delete filters[en.f];
        saveFilters();
        renderFilterChips();
        applyVisibility();
      });
      bar.appendChild(chip);
    });
    if (entries.length > 1) {
      var clear = document.createElement('button');
      clear.className = 'mind-fclear';
      clear.type = 'button';
      clear.textContent = 'Clear all';
      clear.addEventListener('click', function () {
        filters = {};
        saveFilters();
        renderFilterChips();
        applyVisibility();
      });
      bar.appendChild(clear);
    }
  }
  function distinctValues(field) {
    var seen = {}, out = [];
    cards().forEach(function (c) {
      var v = (c.getAttribute('data-f-' + field) || '').replace(/\\s+/g, ' ').trim();
      if (v && !seen[v]) { seen[v] = 1; out.push(v); }
    });
    return out.sort(function (a, b) { return a.localeCompare(b); }).slice(0, 50);
  }
  function shorten(s) { return s.length > 40 ? s.slice(0, 37) + '…' : s; }
  function openFilterPop(field, btn) {
    closePops();
    var def = FIELDS[field];
    if (!def) return;
    var pop = document.createElement('div');
    pop.className = 'mind-fpop';
    pop.innerHTML = '<div class="fp-col"></div><input class="fp-input" type="text" placeholder="Filter ' + def.label.toLowerCase() + '…"><datalist class="fp-list"></datalist><div class="fp-ops"></div><div class="fp-foot"></div>';
    pop.querySelector('.fp-col').textContent = def.label;
    var input = pop.querySelector('.fp-input');
    var list = pop.querySelector('.fp-list');
    list.id = 'fpdl-' + field;
    input.setAttribute('list', list.id);
    distinctValues(field).forEach(function (v) {
      var o = document.createElement('option');
      o.value = v;
      list.appendChild(o);
    });
    var opsEl = pop.querySelector('.fp-ops');
    var foot = pop.querySelector('.fp-foot');
    function refreshOps() {
      var val = input.value.trim();
      opsEl.innerHTML = '';
      def.ops.forEach(function (pair) {
        var b = document.createElement('button');
        b.type = 'button';
        b.textContent = pair[1] + (val ? ' “' + shorten(val) + '”' : '');
        b.disabled = !val;
        if (filters[field] && filters[field].op === pair[0] && normF(filters[field].value) === normF(val)) b.classList.add('fp-active');
        b.addEventListener('click', function () {
          if (!val) return;
          filters[field] = { op: pair[0], value: val };
          saveFilters();
          renderFilterChips();
          applyVisibility();
          closePops();
        });
        opsEl.appendChild(b);
      });
      foot.innerHTML = '';
      if (filters[field] && filters[field].value) {
        var clr = document.createElement('button');
        clr.type = 'button';
        clr.textContent = 'Clear this filter';
        clr.addEventListener('click', function () {
          delete filters[field];
          saveFilters();
          renderFilterChips();
          applyVisibility();
          closePops();
        });
        foot.appendChild(clr);
      } else {
        foot.appendChild(document.createElement('span'));
      }
    }
    input.addEventListener('input', refreshOps);
    var cur = filters[field];
    if (cur) input.value = cur.value;
    refreshOps();
    document.body.appendChild(pop);
    pops.push(pop);
    var r = btn.getBoundingClientRect();
    var pw = pop.offsetWidth, ph = pop.offsetHeight;
    var left = Math.min(Math.max(4, r.left), window.innerWidth - pw - 4);
    var top = r.bottom + 4;
    if (top + ph > window.innerHeight - 4) top = Math.max(4, r.top - ph - 4);
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
    input.focus();
    input.select();
  }
  document.addEventListener('click', function (e) {
    if (pops.length && !e.target.closest('.mind-fpop') && !e.target.closest('.fbtn')) closePops();
  }, true);
  window.addEventListener('scroll', closePops, true);
  document.querySelectorAll('.fbtn').forEach(function (b) {
    b.addEventListener('click', function () { openFilterPop(b.getAttribute('data-fopen'), b); });
  });
  function list() { return document.getElementById('map-list'); }
  function cards() {
    var l = list();
    return l ? Array.prototype.slice.call(l.querySelectorAll('.queue-item')) : [];
  }
  function isShown(c) { return !c.hidden && c.offsetParent !== null; }
  function selectedIds() {
    return cards().filter(function (c) { return selected[c.dataset.itemId] && isShown(c); }).map(function (c) { return c.dataset.itemId; });
  }
  function paint() {
    var n = 0;
    cards().forEach(function (c) {
      var on = !!selected[c.dataset.itemId];
      c.classList.toggle('selected', on);
      if (on) n++;
    });
    var bar = document.getElementById('selbar');
    if (bar) {
      bar.hidden = n === 0;
      document.getElementById('selcount').textContent = n + ' selected';
    }
    // Assign buttons enable only while something is selected.
    document.querySelectorAll('.assign-goal').forEach(function (b) { b.disabled = n === 0; });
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
    var all = cards();
    var index = all.indexOf(card);
    if (index < 0) { card.classList.toggle('open'); return; }
    var additive = e.ctrlKey || e.metaKey;
    if (e.shiftKey) {
      var from = anchor === null ? -1 : all.findIndex(function (c) { return c.dataset.itemId === anchor; });
      if (from < 0) from = index;
      if (!additive) selected = {};
      // The range is over what is on screen: filtered-out cards are skipped,
      // so a range never sweeps up records the operator cannot see.
      for (var i = Math.min(from, index); i <= Math.max(from, index); i++) {
        if (isShown(all[i])) selected[all[i].dataset.itemId] = true;
      }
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
    if (e.key !== 'Escape') return;
    if (pops.length) { closePops(); return; }
    clearSelection();
  });
  // Assign: the selection bar's picker and each goal card's button both post
  // the same 'link' the Queue used.
  var goalPicker = document.getElementById('sel-goal');
  if (goalPicker) goalPicker.addEventListener('change', function () {
    if (goalPicker.value) post({ command: 'link', items: selectedIds(), goal: goalPicker.value });
    goalPicker.value = '';
  });
  document.querySelectorAll('.assign-goal').forEach(function (b) {
    b.addEventListener('click', function () {
      var ids = selectedIds();
      if (ids.length) post({ command: 'link', items: ids, goal: b.getAttribute('data-goal') });
    });
  });
  var clearButton = document.getElementById('sel-clear');
  if (clearButton) clearButton.addEventListener('click', clearSelection);
  // Search (free text over the card's data-search) and the structured filters
  // both narrow the list; a card shows only when it passes both.
  var searchInput = document.getElementById('signal-search');
  function applyVisibility() {
    var words = (searchInput ? searchInput.value : '').toLowerCase().split(/\\s+/).filter(Boolean);
    var filtering = words.length > 0 || hasFilters();
    var shown = 0;
    cards().forEach(function (c) {
      var hay = c.getAttribute('data-search') || '';
      var match = words.every(function (w) { return hay.indexOf(w) >= 0; }) && filterMatch(c);
      c.hidden = !match;
      if (match) shown++; else delete selected[c.dataset.itemId];
    });
    var count = document.getElementById('shown-count');
    if (count) {
      count.textContent = words.length
        ? shown + ' match' + (shown === 1 ? '' : 'es')
        : filtering ? shown + ' shown' : shown + ' to map';
    }
    var none = document.getElementById('no-match');
    if (none) {
      none.textContent = hasFilters() && !words.length
        ? 'No signals match the filters.'
        : 'No signals match this search.';
      none.hidden = !(filtering && shown === 0 && cards().length > 0);
    }
    paint();
  }
  if (searchInput) {
    searchInput.addEventListener('input', function () {
      applyVisibility();
      post({ command: 'search', text: searchInput.value });
    });
    searchInput.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && searchInput.value) {
        searchInput.value = '';
        applyVisibility();
        post({ command: 'search', text: '' });
        e.stopPropagation();
      }
    });
  }
  renderFilterChips();
  applyVisibility();
  // Each column scrolls on its own; the extension keeps the positions.
  var columns = Array.prototype.slice.call(document.querySelectorAll('.map-cols > section'));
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
  // Drag a card (or a selected set) onto a goal to link it.
  document.addEventListener('dragstart', function (e) {
    var card = e.target.closest && e.target.closest('.queue-item');
    if (!card || card.getAttribute('draggable') !== 'true') return;
    dragged = card;
    if (selected[card.dataset.itemId] && selectedIds().length > 1) dragIds = selectedIds();
    else { selected = {}; paint(); dragIds = [card.dataset.itemId]; }
    cards().forEach(function (c) { if (dragIds.indexOf(c.dataset.itemId) >= 0) c.classList.add('dragging'); });
    card.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dragIds.join(','));
  });
  document.addEventListener('dragend', function () {
    if (!dragged) return;
    cards().forEach(function (c) { c.classList.remove('dragging'); });
    document.querySelectorAll('.drop-over').forEach(function (el) { el.classList.remove('drop-over'); });
    dragged = null;
    dragIds = [];
  });
  document.querySelectorAll('[data-goal]').forEach(function (goal) {
    goal.addEventListener('dragover', function (e) {
      if (!dragged) return;
      e.preventDefault();
      goal.classList.add('drop-over');
    });
    goal.addEventListener('dragleave', function (e) {
      if (!goal.contains(e.relatedTarget)) goal.classList.remove('drop-over');
    });
    goal.addEventListener('drop', function (e) {
      if (!dragged) return;
      e.preventDefault();
      goal.classList.remove('drop-over');
      flushScroll();
      post({ command: 'link', items: dragIds, goal: goal.getAttribute('data-goal') });
    });
  });
})();
`;

export class MapPanel extends SectionPanel {
  private static current: MapPanel | undefined;
  /** The signal search text, remembered so a refresh does not clear it. */
  private static search = "";
  /** Scroll offset of each column, kept across re-renders. */
  private static scroll: number[] = [0, 0];
  private items: QueueItem[] = [];
  private goals: Goal[] = [];
  private moved: Resolution[] = [];
  private loadError: string | undefined;

  static show(): void {
    if (MapPanel.current) {
      MapPanel.current.reveal();
      MapPanel.current.load();
      return;
    }
    MapPanel.current = new MapPanel();
  }

  /** Called by other panels after they change what Map shows. */
  static refreshIfOpen(): void {
    MapPanel.current?.load();
  }

  private constructor() {
    super("mind.map", "Map — mind");
    // Reload when the server records something shown here (live-events.ts).
    this.followEvents(
      ["signal.", "action.", "goal.", "thought.", "sending.", "reply.", "commitment."],
      () => void this.load(),
    );
    this.load();
  }

  protected onDispose(): void {
    MapPanel.current = undefined;
  }

  protected onMessage(msg: unknown): void {
    const m = msg as {
      command?: string;
      item?: string;
      act?: string;
      ids?: unknown;
      id?: string;
      goal?: string;
      items?: unknown;
      tops?: unknown[];
      text?: string;
    };
    const itemIds = Array.isArray(m.items)
      ? m.items.filter((v): v is string => typeof v === "string")
      : m.item
        ? [m.item]
        : [];
    if (m.command === "refresh") this.load();
    else if (m.command === "search") MapPanel.search = (m.text ?? "").slice(0, 200);
    else if (m.command === "openGoal" && m.goal && this.goals.some((g) => g.id === m.goal)) {
      void vscode.commands.executeCommand("mind.goal.open", m.goal);
    } else if (m.command === "link" && itemIds.length > 0 && m.goal) {
      void this.link(itemIds, m.goal);
    } else if (m.command === "scroll" && Array.isArray(m.tops)) {
      MapPanel.scroll = m.tops
        .slice(0, 2)
        .map((v) =>
          typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(v, 1e7)) : 0,
        );
    } else if (m.command === "itemAction" && m.item && m.act) this.runAction(m.item, m.act);
    else if (m.command === "details" && m.item) {
      vscode.commands.executeCommand("mind.queue.item", m.item);
    } else if (m.command === "open" && m.id) {
      vscode.commands.executeCommand("mind.signal.open", m.id);
    } else if (
      (m.command === "resolutionTrash" || m.command === "resolutionKeep") &&
      typeof m.id === "string"
    ) {
      void this.resolve(m.command, m.id);
    }
  }

  private async load(): Promise<void> {
    try {
      const [items, goals] = await Promise.all([
        apiFetch<QueueItem[]>("/queue"),
        apiFetch<Goal[]>("/goals"),
      ]);
      this.items = items;
      this.goals = goals;
      // The moved-mail list is a courtesy: if it cannot be read, the rest still shows.
      this.moved = await apiFetch<Resolution[]>("/resolutions").catch(() => []);
      this.loadError = undefined;
    } catch (err) {
      this.loadError = String(err);
    }
    this.render();
  }

  private async runAction(itemId: string, actionId: string): Promise<void> {
    const item = this.items.find((i) => i.id === itemId);
    const action = item?.actions.find((a) => a.id === actionId);
    if (!item || !action) return;
    if (await runItemAction(item, action)) this.load();
  }

  /** Links items to a goal — the same write the Queue's drag and picker made. */
  private async link(requested: string[], goalId: string): Promise<void> {
    if (!this.goals.some((g) => g.id === goalId)) return;
    const signalIds = [
      ...new Set(this.items.filter((i) => requested.includes(i.id)).map((i) => i.signalId)),
    ];
    const failures: string[] = [];
    for (const signalId of signalIds) {
      try {
        await apiFetch(`/signals/${encodeURIComponent(signalId)}/thought`, {
          method: "PUT",
          body: JSON.stringify({ thoughtId: goalId }),
        });
      } catch (err) {
        failures.push(String(err));
      }
    }
    if (failures.length > 0) {
      vscode.window.showErrorMessage(
        `mind: could not link ${failures.length} of ${signalIds.length} items. ${failures[0]}`,
      );
    }
    QueuePanel.refreshIfOpen();
    GoalDetailPanel.refreshIfOpen();
    await this.load();
  }

  private async resolve(command: "resolutionTrash" | "resolutionKeep", id: string): Promise<void> {
    if (!this.moved.some((r) => r.id === id)) return;
    const verb = command === "resolutionTrash" ? "trash" : "keep";
    try {
      await apiFetch(`/resolutions/${encodeURIComponent(id)}/${verb}`, { method: "POST" });
    } catch (err) {
      vscode.window.showErrorMessage(`mind: ${String(err).slice(0, 300)}`);
    }
    await this.load();
  }

  /** Compact goal cards: drop targets and assign buttons, not editors. */
  private renderGoal(goal: Goal): string {
    const linked = itemsForGoal(this.items, goal.id).length;
    const meta = [
      ...(goal.focused ? ["in focus"] : []),
      ...(linked > 0 ? [`${linked} signal${linked === 1 ? "" : "s"}`] : []),
    ];
    return `<div class="card goal-card" data-goal="${esc(goal.id)}">
      <div class="toolbar" style="justify-content: space-between; margin-bottom: 2px;">
        <strong class="goal-title" data-action="openGoal" data-goal="${esc(goal.id)}" title="Open the goal">${esc(goal.title)}</strong>
        <button class="assign-goal" data-goal="${esc(goal.id)}" disabled title="Assign the selected signals to this goal">Assign</button>
      </div>
      ${meta.length ? `<div class="meta">${esc(meta.join(" · "))}</div>` : ""}
    </div>`;
  }

  /** Mail whose pull request or issue closed, waiting for a Trash decision. */
  private resolutionBox(): string {
    const pending = pendingMoves(this.moved);
    if (pending.length === 0) return "";
    const row = (r: Resolution) => `<div class="card resolution">
        <div class="item-line"><span class="who">${esc(r.sender)}</span><span class="meta">${esc(resolutionWhat(r))}</span></div>
        <div class="summary-line">${esc(r.subject ?? "(no subject)")}</div>
        <div class="goal-actions">
          <button data-action="resolutionTrash" data-id="${esc(r.id)}">Move to Trash</button>
          <button data-action="resolutionKeep" data-id="${esc(r.id)}">Keep</button>
        </div>
      </div>`;
    return `<div class="resolutions"><h4 class="col-sub">Ready to move to Trash</h4>${pending.map(row).join("")}</div>`;
  }

  private renderItem(item: QueueItem, today: string): string {
    const buttons = item.actions
      .filter((a) => a.kind !== "openLink" || a.linkAvailable !== false)
      .map(
        (a) =>
          `<button data-action="itemAction" data-item="${esc(item.id)}" data-act="${esc(a.id)}">${esc(a.label)}</button>`,
      )
      .join("");
    const timing = timingLabel(item.timing.bucket, item.timing.actBy);
    const subjectText = `${item.subject ?? ""} ${item.summary}`.trim();
    return `<div class="card queue-item" draggable="true" tabindex="0" data-item-id="${esc(item.id)}" data-search="${esc(itemSearchText(item, today))}" data-f-source="${esc(channelLabel(item.adapter, item.account))}" data-f-from="${esc(item.sender)}" data-f-subject="${esc(subjectText)}">
      <div class="item-line">
        <span class="who"><span class="handle" aria-hidden="true">⠿</span><span class="badge">${esc(channelLabel(item.adapter, item.account))}</span> ${esc(item.sender)}</span>
        <span class="timing ${esc(item.timing.bucket)}" title="${esc(item.timing.reason)}">${esc(timing)}</span>
      </div>
      <div class="summary-line">${esc(item.summary)}</div>
      <div class="body">
        ${item.draftPreview ? `<div class="draft-preview"><span class="meta">Draft reply:</span> ${esc(item.draftPreview)}</div>` : ""}
        <div class="meta" style="margin-top: 4px;">${esc(item.timing.reason)}</div>
        <div class="meta">${item.direction ? `${esc(item.direction.name)} · ` : ""}received ${esc(ago(item.receivedAt))}</div>
        ${workContextLabel(item.workContext) ? `<div class="meta">Work: ${esc(workContextLabel(item.workContext))}</div>` : ""}
        <div class="toolbar" style="margin-top: 8px; margin-bottom: 0;">
          ${buttons}
          <button data-action="details" data-item="${esc(item.id)}">Details</button>
          <button data-action="open" data-id="${esc(item.signalId)}">View signal</button>
        </div>
      </div>
    </div>`;
  }

  private render(): void {
    if (this.isDisposed) return;
    if (this.loadError) {
      this.renderPage(
        `err:${this.loadError}`,
        "Map",
        `<p class="danger">Can't reach the mind server.</p>
         <p class="sub">${esc(this.loadError)}</p>
         <button data-action="refresh">↺ Retry</button>`,
      );
      return;
    }

    const now = new Date();
    const today = localDate(now);
    const unlinked = unlinkedItems(this.items);
    const tree = goalTree(this.goals, now);
    const goalCards = tree.map((n) => this.renderGoal(n.goal)).join("");
    const list = unlinked.map((i) => this.renderItem(i, today)).join("");

    const body = `
      <div class="strip">
        <button data-action="refresh">↺ Refresh</button>
        <span class="meta">${unlinked.length} signal${unlinked.length === 1 ? "" : "s"} to map</span>
      </div>
      ${this.resolutionBox()}
      <div class="map-cols">
        <section>
          <h3 class="col-title">Goals</h3>
          <p class="sub">Drop signals here, select them and press Assign, or pick a goal below.</p>
          ${goalCards || '<p class="empty">No goals yet. Create one in the Queue.</p>'}
        </section>
        <section>
          <h3 class="col-title">Signals to map</h3>
          <div class="search">
            <input id="signal-search" type="search" value="${esc(MapPanel.search)}" placeholder="Filter signals" aria-label="Filter signals by any visible text" />
          </div>
          <div id="fbar" class="mind-fbar">
            <button type="button" class="fbtn" data-fopen="source">Source</button>
            <button type="button" class="fbtn" data-fopen="from">From</button>
            <button type="button" class="fbtn" data-fopen="subject">Subject</button>
          </div>
          <div class="toolbar">
            <span id="shown-count" class="meta">${unlinked.length} to map</span>
          </div>
          <div id="selbar" class="toolbar" hidden>
            <span id="selcount" class="meta"></span>
            <select id="sel-goal" aria-label="Assign selected to a goal">
              <option value="">Assign to goal…</option>
              ${tree.map((n) => `<option value="${esc(n.goal.id)}">${"  ".repeat(n.depth)}${esc(n.goal.title)}</option>`).join("")}
            </select>
            <button id="sel-clear">Clear</button>
          </div>
          <div id="map-list">${list}</div>
          ${unlinked.length === 0 ? '<p class="empty">Nothing to map. Signals mind cannot place on a goal appear here.</p>' : ""}
          <p id="no-match" class="empty" hidden>No signals match this search.</p>
        </section>
      </div>
    `;
    this.renderPage(
      JSON.stringify({
        i: this.items,
        g: this.goals,
        m: this.moved,
        q: MapPanel.search,
        // Goal/item timing badges age even when the data does not.
        t: Math.floor(Date.now() / 3_600_000),
      }),
      "Map",
      body,
      MAP_STYLE,
      `var INITIAL_SCROLL = ${JSON.stringify(MapPanel.scroll)};\n${MAP_SCRIPT}`,
    );
  }
}
