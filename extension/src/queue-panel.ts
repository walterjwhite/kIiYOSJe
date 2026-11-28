import * as vscode from "vscode";
import { apiFetch, apiFetchBytes } from "./api-client.js";
import { pickDay } from "./date-choices.js";
import { goalDateIso } from "./goal-dates.js";
import { confirmAndDeleteGoal } from "./goal-delete.js";
import { GoalDetailPanel } from "./goal-detail-panel.js";
import { doneGoal, setGoalFocused } from "./goal-lifecycle.js";
import {
  canMoveUnder,
  focusView,
  type Goal,
  goalFlags,
  goalTree,
  itemsForGoal,
  reasonText,
  sortGoals,
} from "./goals.js";
import type { QueueItem } from "./queue-actions.js";
import { localDate } from "./queue-view.js";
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

const QUEUE_STYLE = `
  .queue-body { flex: 1; min-height: 0; overflow-y: auto; }
  .queue-body > section { max-width: 780px; }
  .strip { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; margin: 0 0 12px; }
  .strip-toggle { display: inline-flex; gap: 6px; align-items: center; margin-left: auto; }
  /* The page does not scroll; the goals column does. */
  body { height: 100vh; display: flex; flex-direction: column; overflow: hidden; }
  html body { max-width: none; margin: 0; }
  .goal-title { flex: 1; min-width: 0; cursor: pointer; }
  .goal-title input { font: inherit; }
  .goal-card.sub { border-left-color: var(--mind-accent); }
  .new-goal { display: flex; gap: 6px; margin: 0 0 10px; }
  .new-goal input { flex: 1; min-width: 0; }
  .goal-actions { display: flex; gap: 6px; margin-top: 4px; }
  .icon-btn { display: inline-flex; align-items: center; justify-content: center; padding: 3px 7px; }
  .icon-btn svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; pointer-events: none; }
  .col-sub { margin: 10px 0 4px; font-size: 0.9em; opacity: 0.8; font-weight: 600; }
  .col-title { margin: 0 0 8px; font-weight: 600; }
  .prune-card { border-left: 3px solid var(--mind-yellow); }
  .look .goal-card { border-left-color: var(--mind-yellow); }
  .flag { font-size: 0.85em; padding: 1px 8px; border-radius: 10px; border: 1px solid currentColor; }
  .flag.overdue { color: var(--mind-red); }
  .flag.review { color: var(--mind-yellow); }
  #transcript { white-space: pre-wrap; margin: 6px 0; padding: 8px 10px; background: var(--mind-row-alt); border-radius: 4px; }
  #audio-box audio { width: 100%; max-width: 480px; }
`;

/**
 * Goal drag and drop: dropping a goal card on another makes it a sub-goal;
 * dropping it on the "Goals" heading makes it top-level. The extension
 * rejects cycles. The page keeps its scroll position across re-renders.
 */
const QUEUE_SCRIPT = `
(function () {
  var columns = Array.prototype.slice.call(document.querySelectorAll('.queue-body > section'));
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
  var draggedGoal = null;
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
  document.querySelectorAll('.goal-card[data-goal]').forEach(function (goal) {
    goal.addEventListener('dragover', function (e) {
      if (!draggedGoal || draggedGoal === goal.getAttribute('data-goal')) return;
      e.preventDefault();
      goal.classList.add('drop-over');
    });
    goal.addEventListener('dragleave', function (e) {
      if (!goal.contains(e.relatedTarget)) goal.classList.remove('drop-over');
    });
    goal.addEventListener('drop', function (e) {
      if (!draggedGoal) return;
      e.preventDefault();
      goal.classList.remove('drop-over');
      flushScroll();
      post({ command: 'moveGoal', goal: draggedGoal, parent: goal.getAttribute('data-goal') });
    });
  });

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
})();
`;

/**
 * Queue — the goals being worked. The focus set is the default view; the Focus
 * toggle shows every goal instead. Signals are not here: unlinked ones wait in
 * Map, linked ones live on the goal's page.
 */
export class QueuePanel extends SectionPanel {
  private static current: QueuePanel | undefined;
  /** Focus on = only the focus set; off = every open goal. Default on. */
  private static focusOnly = true;
  /** Scroll offset of the goals column, kept so a re-render does not jump. */
  private static scroll: number[] = [0];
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
      goal?: string;
      parent?: string | null;
      text?: string;
      choice?: string;
      tops?: unknown[];
    };
    if (m.command === "refresh") this.load();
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
    } else if (m.command === "toggleFocus") {
      QueuePanel.focusOnly = !QueuePanel.focusOnly;
      this.render();
    } else if (m.command === "goalDone" && m.goal) {
      void this.goalDone(m.goal);
    } else if (m.command === "goalDelete" && m.goal) {
      void this.goalDelete(m.goal);
    } else if (m.command === "nextFocusSet") {
      void this.nextFocusSet();
    } else if (
      m.command === "prune" &&
      m.goal &&
      (m.choice === "keep" || m.choice === "later" || m.choice === "drop")
    ) {
      void this.pruneGoal(m.goal, m.choice);
    } else if (m.command === "goalDates" && m.goal) {
      void this.setGoalDates(m.goal);
    } else if (m.command === "scroll" && Array.isArray(m.tops)) {
      QueuePanel.scroll = m.tops
        .slice(0, 1)
        .map((v) =>
          typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(v, 1e7)) : 0,
        );
    } else if (m.command === "newGoal" && m.text?.trim()) {
      void this.newGoal(m.text.trim());
    } else if (m.command === "transcript") {
      void this.showTranscript();
    } else if (m.command === "audio") {
      void this.playAudio();
    }
  }

  private async load(): Promise<void> {
    try {
      const [items, goals, summary, focus] = await Promise.all([
        apiFetch<QueueItem[]>("/queue"),
        apiFetch<Goal[]>("/goals"),
        apiFetch<{ absorbedToday: number }>("/summary"),
        apiFetch<{ limit: number }>("/admin/focus").catch(() => ({ limit: 3 })),
      ]);
      this.items = items;
      this.goals = goals;
      this.focusLimit = focus.limit;
      this.summary = summary;
      this.loadError = undefined;
    } catch (err) {
      this.loadError = String(err);
    }
    this.render();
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
    await setGoalFocused(goalId, true);
    this.load();
  }

  private async laterGoal(goalId: string): Promise<void> {
    await setGoalFocused(goalId, false);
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
    const date = await pickDay(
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
    if (this.isDisposed) return;
    if (this.loadError) {
      this.renderPage(
        `err:${this.loadError}`,
        "Queue",
        `<p class="danger">Can't reach the mind server.</p>
         <p class="sub">${esc(this.loadError)}</p>
         <button data-action="refresh">↺ Retry</button>`,
      );
      return;
    }

    const now = new Date();
    const goals = sortGoals(this.goals, now);
    // Focus on (the default) lists the focus set; off lists every open goal.
    const fv = focusView(this.goals, !QueuePanel.focusOnly);
    const shownTree = goalTree(fv.shown, now);
    const goalCards = shownTree.map((n) => this.renderGoal(n.goal, n.depth, now)).join("");
    const pruneCards = fv.prune.map((g) => this.renderPrune(g)).join("");
    // Later goals that resurfaced: ones a new signal brought back get their own
    // heading (the signals themselves are in the Digest); the rest keep "Needs a look".
    const signalLook = fv.needsLook.filter((g) => g.resurfaced?.includes("new_signal"));
    const otherLook = fv.needsLook.filter((g) => !g.resurfaced?.includes("new_signal"));
    const lookCards = (list: Goal[]) => list.map((g) => this.renderGoal(g, 0, now, true)).join("");
    const overdueGoals = goals.filter((g) => goalFlags(g, now).includes("overdue")).length;
    const reviewGoals = goals.filter((g) => goalFlags(g, now).includes("review")).length;

    const body = `
      <div class="strip">
        <span class="meta">${this.summary.absorbedToday} handled without reaching you today</span>
        ${overdueGoals > 0 ? `<span class="flag overdue">${overdueGoals} goal${overdueGoals === 1 ? "" : "s"} overdue</span>` : ""}
        ${reviewGoals > 0 ? `<span class="flag review">${reviewGoals} due for review</span>` : ""}
        <button data-action="transcript">Transcript</button>
        <button data-action="audio">▶ Audio</button>
        <span id="audio-status" class="meta"></span>
        <button data-action="refresh">↺ Refresh</button>
        <button data-action="nextFocusSet" title="Choose the goals to work on next. The goals in focus now move to Later.">Next focus set…</button>
        <span class="strip-toggle">${toggleSwitch(QueuePanel.focusOnly, "toggleFocus", {})} <span>Focus</span></span>
      </div>
      <div id="transcript-box" hidden><pre id="transcript"></pre></div>
      <div id="audio-box"></div>
      <div class="queue-body">
        <section>
          <h3 class="col-title" data-goal-root title="Drop a goal here to make it top-level">Goals</h3>
          <div class="new-goal">
            <input id="new-goal" type="text" placeholder="New goal" aria-label="New goal" />
            <button data-action="newGoal" data-value-from="#new-goal">Add</button>
          </div>
          ${pruneCards ? `<div class="prune"><h4 class="col-sub">Still want these?</h4>${pruneCards}</div>` : ""}
          ${signalLook.length ? `<div class="look"><h4 class="col-sub">New signal arrived</h4>${lookCards(signalLook)}</div>` : ""}
          ${otherLook.length ? `<div class="look"><h4 class="col-sub">Needs a look</h4>${lookCards(otherLook)}</div>` : ""}
          ${
            fv.choosing
              ? `<p class="sub">Choose up to ${this.focusLimit} goals to focus on with Focus. The rest move to Later, and come back when a signal arrives or a date nears.</p>`
              : ""
          }
          ${
            goalCards ||
            (fv.hasLater
              ? '<p class="empty">Nothing in focus. Turn Focus off to see every goal.</p>'
              : '<p class="empty">No goals yet.</p>')
          }
        </section>
      </div>
    `;
    this.renderPage(
      JSON.stringify({
        i: this.items,
        g: this.goals,
        f: QueuePanel.focusOnly,
        l: this.focusLimit,
        s: this.summary,
        // Goal flags (overdue, due for review) age even when the data does not.
        t: Math.floor(Date.now() / 3_600_000),
      }),
      "Queue",
      body,
      QUEUE_STYLE,
      `var INITIAL_SCROLL = ${JSON.stringify(QueuePanel.scroll)};\n${QUEUE_SCRIPT}`,
    );
  }

  private renderGoal(goal: Goal, depth: number, now: Date, showWhy = false): string {
    const linked = itemsForGoal(this.items, goal.id).length;
    const flags = goalFlags(goal, now)
      .map((f) => `<span class="flag ${f}">${f === "overdue" ? "Overdue" : "Review due"}</span>`)
      .join(" ");
    // "A new signal arrived" is said by the section heading and the Digest, not per card.
    const why = (goal.resurfaced ?? []).filter((r) => r !== "new_signal");
    // Sub-goals are siblings in the DOM (indented), not nested, so a drop on a
    // sub-goal never also fires on its parent.
    return `<div class="card goal-card${depth > 0 ? " sub" : ""}" draggable="true" data-goal="${esc(goal.id)}" style="margin-left: ${depth * 18}px;">
      <div class="toolbar" style="justify-content: space-between; margin-bottom: 2px;">
        <strong class="goal-title" title="Click for details, double-click to rename">${esc(goal.title)}</strong>
        <span>${flags}</span>
      </div>
      ${showWhy && why.length ? `<div class="meta">Why: ${esc(reasonText(why))}</div>` : ""}
      ${goal.nextAction ? `<div class="meta">Next: ${esc(goal.nextAction)}</div>` : ""}
      ${linked > 0 ? `<div class="meta">${linked} signal${linked === 1 ? "" : "s"} — open the goal to see them</div>` : ""}
      <div class="goal-actions">
        ${
          goal.focused
            ? `<button class="icon-btn" data-action="laterGoal" data-goal="${esc(goal.id)}" title="Move to Later" aria-label="Later">${GOAL_ICONS.later}</button>`
            : `<button class="icon-btn" data-action="focusGoal" data-goal="${esc(goal.id)}" title="Put this goal in focus" aria-label="Focus">${GOAL_ICONS.focus}</button>`
        }
        <button class="icon-btn" data-action="goalDates" data-goal="${esc(goal.id)}" title="Set a review date or deadline" aria-label="Dates">${GOAL_ICONS.dates}</button>
        <button class="icon-btn" data-action="goalDone" data-goal="${esc(goal.id)}" title="You finished this goal. It is closed and leaves the Queue." aria-label="Done">${GOAL_ICONS.done}</button>
        <button class="icon-btn" data-action="goalDelete" data-goal="${esc(goal.id)}" title="Delete this goal, made by mistake. Its sub-goals are deleted too; its signals are unlinked, not deleted." aria-label="Delete">${GOAL_ICONS.delete}</button>
      </div>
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
    this.load();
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
    if (!(await doneGoal(goal, this.goals, itemsForGoal(this.items, goalId).length))) return;
    await this.load();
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
