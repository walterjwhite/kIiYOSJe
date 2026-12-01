import * as vscode from "vscode";
import { apiFetch } from "./api-client.js";
import {
  CHARTER_QUESTION_CAP,
  type Charter,
  type CharterDraft,
  charterStage,
  draftDocument,
  latestNote,
  latestQuestion,
  questionsRemaining,
} from "./charter-view.js";
import { pickDay } from "./date-choices.js";
import { ago, channelLabel, formatTimestamp, stamp } from "./format.js";
import { goalDateIso } from "./goal-dates.js";
import { confirmAndDeleteGoal } from "./goal-delete.js";
import { doneGoal, setGoalFocused } from "./goal-lifecycle.js";
import { type Goal, itemsForGoal } from "./goals.js";
import { MapPanel } from "./map-panel.js";
import {
  MARKDOWN_FIELD_SCRIPT,
  MARKDOWN_FIELD_STYLE,
  markdownField,
  monacoBundle,
} from "./monaco-field.js";
import { acknowledgeSignal, type QueueItem } from "./queue-actions.js";
import { QueuePanel } from "./queue-panel.js";
import { localDate } from "./queue-view.js";
import {
  blockInputToIso,
  blockRangeError,
  formatBlockRange,
  type TimeBlock,
} from "./time-blocks.js";
import { editableField, esc, SectionPanel } from "./webview-base.js";

interface LinkedSignal {
  id: string;
  adapter: string;
  account: string | null;
  sender: string;
  subject: string | null;
  body: string;
  transformedSummary: string | null;
  disposition: string;
  receivedAt: string;
  reviewedAt?: string | null;
}

type Tab = "details" | "signals" | "questions" | "charter";

/** One row of GET /thoughts/:id/questions. */
interface Question {
  id: string;
  text: string;
  author: "operator" | "model";
  status: "suggested" | "open" | "asked" | "answered" | "dropped";
}

/** The conversation an Ask started, from GET /thoughts/:id/conversation. */
interface ConversationView {
  conversation: {
    state: "auto" | "manual" | "stopped" | "done" | "expired";
    stateReason: string | null;
    counterpart: string;
    agentMessages: number;
    expiresAt: string | null;
  } | null;
  settings: { reviewBeforeSend: boolean; maxAgentMessages: number; expireHours: number };
}

const CONVERSATION_TEXT: Record<string, string> = {
  auto: "The agent is following this conversation.",
  manual: "You have the conversation. The agent will not reply.",
  stopped: "Stopped. The agent will not reply.",
  done: "Done. Everything was answered.",
  expired: "Ended: no reply came in time.",
};

const HANDBACK_TEXT: Record<string, string> = {
  taken_over: "You took it over.",
  unexpected_reply:
    "Handed back: the reply was not a plain answer or a thank-you, so it is in your Queue.",
  suspicious_reply:
    "Handed back: the reply looked like an attempt to give the agent orders, so it is held in your Queue and no model read it.",
  limit: "Handed back: the agent reached its limit of messages, so the reply is in your Queue.",
  discarded: "The first message was discarded before it was sent.",
};

const QUESTION_STATUS: Record<Question["status"], string> = {
  suggested: "Suggested",
  open: "Open",
  asked: "Asked",
  answered: "Answered",
  dropped: "Dropped",
};

const STYLE = `${MARKDOWN_FIELD_STYLE}
  .tabs { display: flex; flex-wrap: wrap; gap: 2px; margin: 0 0 16px; border-bottom: 1px solid var(--mind-border); }
  .tab { background: transparent; color: var(--vscode-foreground); border: 0; border-bottom: 2px solid transparent; border-radius: var(--mind-radius-sm) var(--mind-radius-sm) 0 0; padding: 8px 14px; margin-bottom: -1px; opacity: 0.8; }
  .tab:hover:not(:disabled) { background: var(--mind-row-hover); box-shadow: none; opacity: 1; }
  .tab.active { color: var(--mind-accent); border-bottom-color: var(--mind-accent); font-weight: 600; opacity: 1; }
  .pane[hidden] { display: none; }
  /* Wide panels put the facts beside the description; narrow ones stack them. */
  .split { display: grid; grid-template-columns: minmax(300px, 1fr) minmax(0, 2fr); gap: 8px 28px; align-items: start; }
  .split > div { min-width: 0; }
  .split h2:first-child { margin-top: 0; }
  @media (max-width: 1000px) { .split { grid-template-columns: minmax(0, 1fr); } }
`;

const SCRIPT = `
(function () {
  var tabs = document.querySelectorAll('[data-tab]');
  var panes = document.querySelectorAll('[data-pane]');
  tabs.forEach(function (t) {
    t.addEventListener('click', function () {
      var name = t.getAttribute('data-tab');
      tabs.forEach(function (o) {
        o.classList.toggle('active', o === t);
        o.setAttribute('aria-selected', o === t ? 'true' : 'false');
        o.tabIndex = o === t ? 0 : -1;
      });
      panes.forEach(function (p) { p.hidden = p.getAttribute('data-pane') !== name; });
      post({ command: 'tab', tab: name });
    });
  });

  // Arrow keys move between the tabs, as in any tab strip; Home and End jump to the ends.
  tabs.forEach(function (t, i) {
    t.addEventListener('keydown', function (e) {
      var to = -1;
      if (e.key === 'ArrowRight') to = (i + 1) % tabs.length;
      else if (e.key === 'ArrowLeft') to = (i - 1 + tabs.length) % tabs.length;
      else if (e.key === 'Home') to = 0;
      else if (e.key === 'End') to = tabs.length - 1;
      if (to < 0) return;
      e.preventDefault();
      tabs[to].focus();
      tabs[to].click();
    });
  });

  // Signals tab: pick signals, then act on all of them at once.
  var picks = document.querySelectorAll('.sig-pick');
  var all = document.getElementById('sig-all');
  var ack = document.getElementById('sig-ack');
  var unlink = document.getElementById('sig-unlink');
  var move = document.getElementById('sig-move');
  var count = document.getElementById('sig-count');
  function picked() {
    return Array.prototype.filter.call(picks, function (p) { return p.checked; });
  }
  function sync() {
    var n = picked().length;
    if (ack) ack.disabled = n === 0;
    if (unlink) unlink.disabled = n === 0;
    if (move) move.disabled = n === 0;
    if (count) count.textContent = n === 0 ? '' : n + ' selected';
    if (all) all.checked = picks.length > 0 && n === picks.length;
  }
  picks.forEach(function (p) {
    p.addEventListener('change', sync);
    // The row opens the signal on click; a checkbox click must not bubble up to it.
    p.addEventListener('click', function (e) { e.stopPropagation(); });
  });
  if (all) all.addEventListener('change', function () {
    picks.forEach(function (p) { p.checked = all.checked; });
    sync();
  });
  function pickedIds() {
    return picked().map(function (p) { return p.getAttribute('data-id'); });
  }
  if (ack) ack.addEventListener('click', function () {
    post({ command: 'ackSignals', ids: pickedIds() });
  });
  if (unlink) unlink.addEventListener('click', function () {
    post({ command: 'unlinkSignals', ids: pickedIds() });
  });
  if (move) move.addEventListener('click', function () {
    post({ command: 'moveSignals', ids: pickedIds() });
  });

  // Time blocks form: three inputs, so the shared data-value-from path (one
  // field) cannot carry them — gather them here instead.
  var blockAdd = document.getElementById('block-add');
  if (blockAdd) blockAdd.addEventListener('click', function () {
    var s = document.getElementById('block-start');
    var e = document.getElementById('block-end');
    var n = document.getElementById('block-note');
    post({
      command: 'addBlock',
      startsAt: s ? s.value : '',
      endsAt: e ? e.value : '',
      note: n ? n.value : ''
    });
  });
})();
`;

/**
 * Goal detail, opened by clicking a goal in the Queue. The Details tab shows
 * the goal and lets you rename it; the Signals tab lists every signal linked
 * to it, not only those still awaiting action.
 */
export class GoalDetailPanel extends SectionPanel {
  private static readonly open = new Map<string, GoalDetailPanel>();
  private goal: Goal | undefined;
  private goals: Goal[] = [];
  private signals: LinkedSignal[] = [];
  /** The newest charter: one goal has one working exchange at a time. */
  private charter: Charter | undefined;
  private questions: Question[] = [];
  private convo: ConversationView | undefined;
  private blocks: TimeBlock[] = [];
  /** A suggestion or ask is running; the buttons wait. */
  private questionsBusy = false;
  private tab: Tab = "details";
  private charterBusy = false;
  private charterMessage: string | undefined;
  /** Text placed in the answer box when the panel is opened from a steer. */
  private prefill = "";
  private error: string | undefined;
  private gone = false;
  /** Description text typed but not saved; survives a redraw of the page. */
  private descriptionDraft: string | null = null;

  static show(goalId: string, opts?: { tab?: Tab; answer?: string }): void {
    const existing = GoalDetailPanel.open.get(goalId);
    if (existing) {
      if (opts?.tab) existing.tab = opts.tab;
      if (opts?.answer) existing.prefill = opts.answer;
      existing.reveal();
      void existing.load();
      return;
    }
    const panel = new GoalDetailPanel(goalId);
    if (opts?.tab) panel.tab = opts.tab;
    if (opts?.answer) panel.prefill = opts.answer;
    GoalDetailPanel.open.set(goalId, panel);
  }

  /** Called by the Queue after it changes goals. */
  static refreshIfOpen(): void {
    for (const p of GoalDetailPanel.open.values()) void p.load();
  }

  private constructor(private readonly goalId: string) {
    super(`mind.goal.${goalId}`, "Goal — mind");
    // Reload when the server records something shown here (live-events.ts).
    this.followEvents(["signal.", "thought.", "goal.", "charter."], () => void this.load());
    void this.load();
  }

  protected onDispose(): void {
    GoalDetailPanel.open.delete(this.goalId);
  }

  protected onMessage(msg: unknown): void {
    const m = msg as {
      command?: string;
      value?: string;
      text?: string;
      id?: string;
      tab?: string;
      field?: string;
      ids?: unknown;
      status?: string;
      state?: string;
      startsAt?: string;
      endsAt?: string;
      note?: string;
    };
    if (m.command === "refresh") void this.load();
    else if (
      m.command === "tab" &&
      (m.tab === "details" || m.tab === "signals" || m.tab === "questions" || m.tab === "charter")
    ) {
      this.tab = m.tab;
    } else if (m.command === "renameGoal" && typeof m.value === "string") {
      void this.rename(m.value);
    } else if (m.command === "addQuestion" && typeof m.text === "string") {
      void this.addQuestion(m.text);
    } else if (m.command === "editQuestion" && m.id) {
      void this.editQuestion(m.id);
    } else if (
      m.command === "questionStatus" &&
      m.id &&
      (m.status === "open" || m.status === "dropped" || m.status === "answered")
    ) {
      void this.questionCall("PATCH", `/${encodeURIComponent(m.id)}`, { status: m.status });
    } else if (
      m.command === "conversationState" &&
      (m.state === "manual" || m.state === "stopped" || m.state === "auto")
    ) {
      void this.setConversation(m.state);
    } else if (m.command === "suggestQuestions") {
      void this.suggestQuestions();
    } else if (m.command === "askQuestions" && typeof m.text === "string") {
      void this.askQuestions(m.text);
    } else if (m.command === "deleteGoal") {
      void this.deleteGoal();
    } else if (m.command === "goalDone") {
      void this.markDone();
    } else if (m.command === "toggleFocus") {
      void this.toggleFocus();
    } else if (m.command === "ackSignals" && Array.isArray(m.ids)) {
      void this.ackSignals(m.ids.filter((i): i is string => typeof i === "string"));
    } else if (m.command === "unlinkSignals" && Array.isArray(m.ids)) {
      void this.unlinkSignals(m.ids.filter((i): i is string => typeof i === "string"));
    } else if (m.command === "moveSignals" && Array.isArray(m.ids)) {
      void this.moveSignals(m.ids.filter((i): i is string => typeof i === "string"));
    } else if (m.command === "descriptionDraft" && typeof m.text === "string") {
      this.descriptionDraft = m.text === (this.goal?.body ?? "") ? null : m.text;
    } else if (m.command === "saveDescription" && typeof m.text === "string") {
      void this.saveDescription(m.text);
    } else if (
      (m.command === "setDate" || m.command === "clearDate") &&
      (m.field === "reviewAt" || m.field === "escalateBy")
    ) {
      void this.setDate(m.field, m.command === "clearDate");
    } else if (m.command === "open" && m.id) {
      void vscode.commands.executeCommand("mind.signal.open", m.id);
    } else if (m.command === "newCharter") void this.newCharter();
    else if (m.command === "answerCharter") void this.answerCharter(m.text ?? "");
    else if (m.command === "askCharter") void this.askCharter(false);
    else if (m.command === "proposeCharter") void this.askCharter(true);
    else if (m.command === "acceptCharter") void this.acceptCharter();
    else if (m.command === "abandonCharter") void this.abandonCharter();
    else if (m.command === "previewCharter") void this.previewCharter();
    else if (m.command === "addBlock" && typeof m.startsAt === "string") {
      void this.addBlock(m.startsAt, m.endsAt ?? "", m.note ?? "");
    } else if (m.command === "deleteBlock" && m.id) {
      void this.deleteBlock(m.id);
    }
  }

  private async load(): Promise<void> {
    try {
      const [goals, signals, charters, questions, convo] = await Promise.all([
        apiFetch<Goal[]>("/thoughts?state=goal"),
        apiFetch<LinkedSignal[]>(`/signals?range=all&thoughtId=${encodeURIComponent(this.goalId)}`),
        apiFetch<Charter[]>(`/thoughts/${encodeURIComponent(this.goalId)}/charters`),
        apiFetch<Question[]>(`/thoughts/${encodeURIComponent(this.goalId)}/questions`),
        apiFetch<ConversationView>(`/thoughts/${encodeURIComponent(this.goalId)}/conversation`),
      ]);
      this.goals = goals;
      this.goal = goals.find((g) => g.id === this.goalId);
      this.gone = this.goal === undefined;
      this.signals = signals;
      this.charter = charters[0];
      this.questions = questions;
      this.convo = convo;
      this.error = undefined;
      if (this.goal) this.panel.title = `${this.goal.title.slice(0, 40)} — Goal`;
      // Blocks live under the goal; a gone goal has no endpoint to ask.
      this.blocks = this.goal
        ? await apiFetch<TimeBlock[]>(`/thoughts/${encodeURIComponent(this.goalId)}/blocks`)
        : [];
    } catch (err) {
      this.error = String(err);
    }
    this.render();
  }

  private async rename(value: string): Promise<void> {
    const title = value.trim();
    if (!title || title === this.goal?.title) {
      this.render();
      return;
    }
    try {
      await apiFetch(`/thoughts/${encodeURIComponent(this.goalId)}`, {
        method: "PATCH",
        body: JSON.stringify({ title }),
      });
    } catch (err) {
      vscode.window.showErrorMessage(`mind: could not rename the goal. ${String(err)}`);
    }
    QueuePanel.refreshIfOpen();
    await this.load();
  }

  private async patch(changes: Record<string, unknown>, what: string): Promise<void> {
    try {
      await apiFetch(`/thoughts/${encodeURIComponent(this.goalId)}`, {
        method: "PATCH",
        body: JSON.stringify(changes),
      });
    } catch (err) {
      vscode.window.showErrorMessage(`mind: could not ${what}. ${String(err)}`);
    }
    QueuePanel.refreshIfOpen();
    await this.load();
  }

  private questionsUrl(suffix = ""): string {
    return `/thoughts/${encodeURIComponent(this.goalId)}/questions${suffix}`;
  }

  /** One call on the questions API, then a redraw. A failure is shown, not thrown. */
  private async questionCall(
    method: "POST" | "PATCH",
    suffix: string,
    body: unknown,
  ): Promise<boolean> {
    try {
      await apiFetch(this.questionsUrl(suffix), { method, body: JSON.stringify(body) });
      await this.load();
      return true;
    } catch (err) {
      vscode.window.showErrorMessage(`mind: ${String(err)}`);
      await this.load();
      return false;
    }
  }

  /** Take over, resume, or stop the conversation. The agent stops replying at once. */
  private async setConversation(state: "manual" | "stopped" | "auto"): Promise<void> {
    try {
      await apiFetch(`/thoughts/${encodeURIComponent(this.goalId)}/conversation`, {
        method: "PATCH",
        body: JSON.stringify({ state }),
      });
    } catch (err) {
      vscode.window.showErrorMessage(`mind: could not change the conversation. ${String(err)}`);
    }
    await this.load();
  }

  private conversationBox(): string {
    const c = this.convo?.conversation;
    if (!c) return "";
    const review = this.convo?.settings.reviewBeforeSend;
    const reason = c.stateReason ? HANDBACK_TEXT[c.stateReason] : undefined;
    const controls: string[] = [];
    if (c.state === "auto") {
      controls.push(
        '<button data-action="conversationState" data-state="manual" title="Stop the agent replying. Replies come to you as usual.">Take over</button>',
        '<button data-action="conversationState" data-state="stopped" title="End the conversation. The agent will not reply.">Stop</button>',
      );
    } else if (c.state === "manual") {
      controls.push(
        '<button data-action="conversationState" data-state="auto" title="Let the agent follow the conversation again.">Resume</button>',
        '<button data-action="conversationState" data-state="stopped">Stop</button>',
      );
    }
    return `<div class="notice">
      <div class="toolbar" style="margin-bottom: 4px;">
        <span class="badge">Conversation: ${esc(c.state)}</span>
        <span class="meta">with ${esc(c.counterpart)}</span>
      </div>
      <div>${esc(CONVERSATION_TEXT[c.state] ?? c.state)} ${reason ? esc(reason) : ""}</div>
      <div class="meta">${
        review
          ? "Review before send is on: every message the agent would send waits in the Queue for you to approve or edit."
          : "Review before send is off: the agent sends only fixed text and your accepted questions, and only when the Direction allows it."
      } Change this in Settings.</div>
      ${controls.length ? `<div class="toolbar" style="margin: 6px 0 0;">${controls.join("")}</div>` : ""}
    </div>`;
  }

  private async addQuestion(text: string): Promise<void> {
    const trimmed = text.trim();
    if (trimmed === "") return;
    // One question per line, so a list can be pasted in.
    for (const line of trimmed
      .split(/\r?\n/)
      .map((l) => l.replace(/^\s*(?:[-*]|\d+[.)])\s*/, ""))) {
      if (line.trim() !== "" && !(await this.questionCall("POST", "", { text: line.trim() })))
        return;
    }
  }

  private async editQuestion(id: string): Promise<void> {
    const q = this.questions.find((x) => x.id === id);
    if (!q) return;
    const text = await vscode.window.showInputBox({
      prompt: "Edit the question",
      value: q.text,
      ignoreFocusOut: true,
    });
    if (text === undefined || text.trim() === "" || text.trim() === q.text) return;
    await this.questionCall("PATCH", `/${encodeURIComponent(id)}`, { text: text.trim() });
  }

  /** The model suggests more questions, shown as suggestions you accept or drop. */
  private async suggestQuestions(): Promise<void> {
    if (this.questionsBusy) return;
    this.questionsBusy = true;
    this.render();
    const signalId = this.signals[0]?.id;
    try {
      const result = await apiFetch<{ added: number }>(this.questionsUrl("/suggest"), {
        method: "POST",
        body: JSON.stringify(signalId ? { signalId } : {}),
      });
      if (result.added === 0) {
        vscode.window.showInformationMessage("mind: no new questions to suggest.");
      }
    } catch (err) {
      vscode.window.showErrorMessage(`mind: could not suggest questions. ${String(err)}`);
    }
    this.questionsBusy = false;
    await this.load();
  }

  /**
   * Turns the open questions into one proposed reply in the Queue. Nothing is
   * sent: you approve it there. When the channel cannot send, the text opens to copy.
   */
  private async askQuestions(signalId: string): Promise<void> {
    if (this.questionsBusy) return;
    if (!signalId) {
      vscode.window.showInformationMessage(
        "mind: choose which signal to reply to. Questions go to the person who sent it.",
      );
      return;
    }
    this.questionsBusy = true;
    this.render();
    try {
      const result = await apiFetch<{ postable: boolean; text?: string; reason?: string }>(
        this.questionsUrl("/ask"),
        { method: "POST", body: JSON.stringify({ signalId }) },
      );
      if (result.postable) {
        vscode.window.showInformationMessage(
          "mind: the questions are in the Queue as a reply for you to approve. Nothing was sent.",
        );
        QueuePanel.refreshIfOpen();
      } else {
        const document = await vscode.workspace.openTextDocument({
          content: result.text ?? "",
          language: "markdown",
        });
        await vscode.window.showTextDocument(document);
        vscode.window.showInformationMessage(
          `mind: ${result.reason ?? "this channel cannot send."}`,
        );
      }
    } catch (err) {
      vscode.window.showErrorMessage(`mind: could not ask. ${String(err)}`);
    }
    this.questionsBusy = false;
    await this.load();
  }

  /**
   * Marks this goal done after the same confirmations the Queue asks: where its
   * sub-goals go, and that signals still waiting on it are marked handled.
   */
  private async markDone(): Promise<void> {
    const goal = this.goal;
    if (!goal) return;
    // The count only shapes the confirmation; fetched on demand, not on every load.
    let waiting = 0;
    try {
      waiting = itemsForGoal(await apiFetch<QueueItem[]>("/queue"), goal.id).length;
    } catch {
      /* the prompt just will not mention waiting signals */
    }
    if (!(await doneGoal(goal, this.goals, waiting))) return;
    QueuePanel.refreshIfOpen();
    GoalDetailPanel.refreshIfOpen();
    this.panel.dispose();
  }

  /** Puts this goal in the focus set, or moves it to Later when it is in it. */
  private async toggleFocus(): Promise<void> {
    const goal = this.goal;
    if (!goal) return;
    await setGoalFocused(goal.id, goal.focused !== true);
    QueuePanel.refreshIfOpen();
    await this.load();
  }

  /** Deletes this goal and its sub-goals after asking; its signals are unlinked. */
  private async deleteGoal(): Promise<void> {
    const goal = this.goal;
    if (!goal) return;
    if (!(await confirmAndDeleteGoal(goal, this.goals))) return;
    QueuePanel.refreshIfOpen();
    GoalDetailPanel.refreshIfOpen();
    this.panel.dispose();
  }

  /** The ids that are really linked to this goal. A page can only act on what it lists. */
  private linkedIds(ids: string[]): string[] {
    const mine = new Set(this.signals.map((s) => s.id));
    return ids.filter((id) => mine.has(id));
  }

  /**
   * Takes the picked signals off this goal, for a signal linked here by mistake.
   * The signals stay; only the link goes, and each unlink is recorded.
   */
  private async unlinkSignals(ids: string[]): Promise<void> {
    const picked = this.linkedIds(ids);
    let failed = 0;
    for (const id of picked) {
      try {
        await apiFetch(`/signals/${encodeURIComponent(id)}/thought`, { method: "DELETE" });
      } catch {
        failed += 1;
      }
    }
    this.reportBulk("unlink", picked.length, failed);
    await this.afterLinkChange();
  }

  /** Moves the picked signals to another goal chosen from the list of the other goals. */
  private async moveSignals(ids: string[]): Promise<void> {
    const picked = this.linkedIds(ids);
    if (picked.length === 0) return;
    const titles = new Map(this.goals.map((g) => [g.id, g.title]));
    const targets = this.goals
      .filter((g) => g.id !== this.goalId)
      .map((g) => ({
        label: g.title,
        ...(g.parentId && titles.has(g.parentId)
          ? { description: `sub-goal of ${titles.get(g.parentId)}` }
          : {}),
        id: g.id,
      }));
    if (targets.length === 0) {
      vscode.window.showInformationMessage(
        "mind: there is no other goal to move these signals to.",
      );
      return;
    }
    const target = await vscode.window.showQuickPick(targets, {
      placeHolder: `Move ${picked.length} signal${picked.length === 1 ? "" : "s"} to which goal?`,
    });
    if (!target) return;
    let failed = 0;
    for (const id of picked) {
      try {
        await apiFetch(`/signals/${encodeURIComponent(id)}/thought`, {
          method: "PUT",
          body: JSON.stringify({ thoughtId: target.id }),
        });
      } catch {
        failed += 1;
      }
    }
    this.reportBulk("move", picked.length, failed);
    await this.afterLinkChange();
  }

  private reportBulk(what: "unlink" | "move", total: number, failed: number): void {
    if (failed > 0) {
      vscode.window.showErrorMessage(`mind: could not ${what} ${failed} of ${total} signals.`);
    }
  }

  /** The Queue, Map, and every open goal page list these signals, so all of them redraw. */
  private async afterLinkChange(): Promise<void> {
    QueuePanel.refreshIfOpen();
    MapPanel.refreshIfOpen();
    GoalDetailPanel.refreshIfOpen();
    await this.load();
  }

  /** Acknowledges the picked signals. Only signals linked to this goal are touched. */
  private async ackSignals(ids: string[]): Promise<void> {
    const picked = this.linkedIds(ids);
    let failed = 0;
    for (const id of picked) {
      try {
        await acknowledgeSignal(id);
      } catch {
        failed += 1;
      }
    }
    if (failed > 0) {
      vscode.window.showErrorMessage(
        `mind: could not acknowledge ${failed} of ${picked.length} signals.`,
      );
    }
    QueuePanel.refreshIfOpen();
    await this.load();
  }

  /**
   * Adds a planned block of time. The inputs arrive as datetime-local values
   * ("YYYY-MM-DDTHH:mm", this computer's zone); they go to the server as UTC.
   */
  private async addBlock(startsLocal: string, endsLocal: string, note: string): Promise<void> {
    const startsAt = blockInputToIso(startsLocal);
    const endsAt = blockInputToIso(endsLocal);
    if (startsAt === null || endsAt === null) {
      vscode.window.showErrorMessage("mind: enter both a start and an end time.");
      return;
    }
    const rangeError = blockRangeError(startsAt, endsAt);
    if (rangeError !== undefined) {
      vscode.window.showErrorMessage(`mind: ${rangeError}`);
      return;
    }
    try {
      await apiFetch(`/thoughts/${encodeURIComponent(this.goalId)}/blocks`, {
        method: "POST",
        body: JSON.stringify({
          startsAt,
          endsAt,
          ...(note.trim() ? { note: note.trim() } : {}),
        }),
      });
    } catch (err) {
      vscode.window.showErrorMessage(`mind: could not add the time block. ${String(err)}`);
    }
    await this.load();
  }

  private async deleteBlock(blockId: string): Promise<void> {
    try {
      await apiFetch(
        `/thoughts/${encodeURIComponent(this.goalId)}/blocks/${encodeURIComponent(blockId)}`,
        { method: "DELETE" },
      );
    } catch (err) {
      vscode.window.showErrorMessage(`mind: could not delete the time block. ${String(err)}`);
    }
    await this.load();
  }

  /** Saves the description from the inline editor. The draft is dropped once it is saved. */
  private async saveDescription(text: string): Promise<void> {
    this.descriptionDraft = null;
    await this.patch({ body: text }, "save the description");
  }

  /** Sets or clears the review date or the deadline, with the same day choices as the Queue. */
  private async setDate(field: "reviewAt" | "escalateBy", clear: boolean): Promise<void> {
    let day: string | null | undefined = null;
    if (!clear) {
      day = await pickDay(
        localDate(new Date()),
        field === "reviewAt" ? "Look at this goal again on…" : "This goal is due by…",
        "Clear",
        "remove the date",
      );
      if (day === undefined) return;
    }
    await this.patch({ [field]: goalDateIso(field, day) }, "save the date");
  }

  /** Posts to the newest charter, keeping any explanatory message for the pane. */
  private async charterPost(
    path: string,
    body?: Record<string, unknown>,
  ): Promise<Record<string, unknown> | undefined> {
    const charter = this.charter;
    if (!charter) return undefined;
    this.charterBusy = true;
    this.charterMessage = undefined;
    this.render();
    try {
      return await apiFetch<Record<string, unknown>>(
        `/thoughts/${encodeURIComponent(this.goalId)}/charters/${encodeURIComponent(charter.id)}${path}`,
        { method: "POST", ...(body ? { body: JSON.stringify(body) } : {}) },
      );
    } catch (err) {
      this.charterMessage = String(err);
      return undefined;
    } finally {
      this.charterBusy = false;
    }
  }

  private async askCharter(proposeNow: boolean): Promise<void> {
    const result = await this.charterPost("/ask", proposeNow ? { proposeNow: true } : {});
    const missing = result?.["missing"];
    if (result?.["action"] === "insufficient" && typeof missing === "string") {
      this.charterMessage = `Nothing more to ask: ${missing}`;
    }
    await this.load();
  }

  private async answerCharter(text: string): Promise<void> {
    const answer = text.trim();
    if (answer === "") return;
    const saved = await this.charterPost("/turns", {
      author: "operator",
      kind: "answer",
      text: answer,
    });
    if (!saved) {
      await this.load();
      return;
    }
    this.prefill = "";
    await this.askCharter(false);
  }

  /** Starting over asks first when a draft is sitting unaccepted (task 8). */
  private async newCharter(): Promise<void> {
    const current = this.charter;
    if (current && current.status === "proposed" && current.draft) {
      const choice = await vscode.window.showWarningMessage(
        "This goal has a guidance draft you have not accepted.",
        {
          modal: true,
          detail:
            "New guidance starts from nothing. The existing draft stays on the earlier guidance unless you discard it.",
        },
        "Keep for later",
        "Discard draft",
      );
      if (choice === undefined) return;
      if (choice === "Discard draft") {
        const abandoned = await this.charterPost("/abandon");
        if (!abandoned) {
          await this.load();
          return;
        }
      }
    }
    this.charterBusy = true;
    try {
      await apiFetch(`/thoughts/${encodeURIComponent(this.goalId)}/charters`, {
        method: "POST",
        body: "{}",
      });
    } catch (err) {
      vscode.window.showErrorMessage(`mind: could not start guidance. ${String(err)}`);
    } finally {
      this.charterBusy = false;
    }
    this.tab = "charter";
    await this.load();
    // A charter started from a steer carries that note in as its first answer,
    // rather than losing it when the panel closes.
    const seeded = this.prefill.trim();
    if (seeded) {
      this.prefill = "";
      await this.answerCharter(seeded);
    }
  }

  private async abandonCharter(): Promise<void> {
    const choice = await vscode.window.showWarningMessage(
      "Abandon this guidance?",
      {
        modal: true,
        detail: "The draft stays for reference, but it can no longer be accepted.",
      },
      "Abandon",
    );
    if (choice !== "Abandon") return;
    await this.charterPost("/abandon");
    await this.load();
  }

  private async acceptCharter(): Promise<void> {
    const draft = this.charter?.draft;
    if (!draft) return;
    const directionId = await vscode.window.showInputBox({
      prompt: "Direction id to record (optional). You create directions/<id>.yaml yourself.",
      placeHolder: "work/vendors",
      ignoreFocusOut: true,
    });
    if (directionId === undefined) return;
    const trimmed = directionId.trim();
    const result = await this.charterPost("/accept", trimmed ? { directionId: trimmed } : {});
    if (!result) {
      await this.load();
      return;
    }
    const document = await vscode.workspace.openTextDocument({
      content: draftDocument(draft),
      language: "yaml",
    });
    await vscode.window.showTextDocument(document);
    await this.load();
  }

  private async previewCharter(): Promise<void> {
    const draft = this.charter?.draft;
    if (!draft) return;
    this.charterBusy = true;
    this.render();
    try {
      const preview = await apiFetch<{
        sampled: number;
        wouldMatch: number;
        guardsTriggered: number;
      }>("/directions/preview", {
        method: "POST",
        body: JSON.stringify({ draft, limit: 50 }),
      });
      this.charterMessage = `Preview: would match ${preview.wouldMatch} of ${preview.sampled} recent signals${
        preview.guardsTriggered > 0 ? `, ${preview.guardsTriggered} with a guard triggered` : ""
      }. Nothing was written.`;
    } catch (err) {
      this.charterMessage = String(err);
    } finally {
      this.charterBusy = false;
    }
    await this.load();
  }

  private render(): void {
    if (this.isDisposed) return;
    if (this.error) {
      this.panel.webview.html = this.shell(
        "Goal",
        `<p class="danger">Can't load this goal.</p><p class="sub">${esc(this.error)}</p>
         <button data-action="refresh">↺ Retry</button>`,
      );
      return;
    }
    const goal = this.goal;
    if (!goal) {
      this.panel.webview.html = this.shell(
        "Goal",
        this.gone ? '<p class="empty">This goal is no longer open.</p>' : "",
      );
      return;
    }

    const bundle = monacoBundle(this.panel.webview);
    const parent = this.goals.find((g) => g.id === goal.parentId);
    const subGoals = this.goals.filter((g) => g.parentId === goal.id);
    const row = (label: string, value: string) => `<tr><th>${label}</th><td>${value}</td></tr>`;
    // A date with Set… and, when there is one, Clear. A passed review date brings
    // the goal back to the Queue under "Needs a look" (focus-and-triage spec).
    const dateCell = (field: "reviewAt" | "escalateBy", iso: string | null, title: string) =>
      `${esc(iso ? stamp(iso) : "—")}
       <button data-action="setDate" data-field="${field}" title="${esc(title)}">Set…</button>
       ${iso ? `<button data-action="clearDate" data-field="${field}">Clear</button>` : ""}`;

    const details = `
      <div class="split">
      <div>
      <h2>Details</h2>
      <table>
        ${row("Next action", esc(goal.nextAction ?? "—"))}
        ${row("Review at", dateCell("reviewAt", goal.reviewAt, "Set the day to look at this goal again"))}
        ${row("Due by", dateCell("escalateBy", goal.escalateBy, "Set the deadline"))}
        ${row("Sub-goal of", esc(parent?.title ?? "— (top level)"))}
        ${row("Sub-goals", subGoals.length ? subGoals.map((g) => esc(g.title)).join(", ") : "—")}
      </table>
      </div>
      <div>
      <h2>Description</h2>
      ${markdownField("description", this.descriptionDraft ?? goal.body ?? "", goal.body ?? "", bundle)}
      </div>
      </div>
      <h2>Time blocks</h2>
      <p class="sub">Time you plan to spend on this goal. Nothing reminds you, and a missed block changes nothing.</p>
      ${
        this.blocks.length
          ? this.blocks
              .map(
                (b) => `<div class="card">
          <div class="toolbar" style="justify-content: space-between;">
            <span>${esc(formatBlockRange(b.startsAt, b.endsAt))}${b.note ? ` · ${esc(b.note)}` : ""}</span>
            <button data-action="deleteBlock" data-id="${esc(b.id)}" title="Remove this planned block">Delete</button>
          </div>
        </div>`,
              )
              .join("")
          : '<p class="empty">No time blocked yet.</p>'
      }
      <div class="toolbar">
        <input type="datetime-local" id="block-start" aria-label="Block start">
        <input type="datetime-local" id="block-end" aria-label="Block end">
        <input type="text" id="block-note" placeholder="Note (optional)" style="flex: 1; min-width: 160px;">
        <button id="block-add" title="Plan this span of time for the goal">Add</button>
      </div>`;

    // The row carries the open action so its cells can offer the shared
    // sort/filter behavior; checkbox clicks are stopped from bubbling up to it.
    const rows = this.signals
      .map((s) => {
        return `<tr class="clickable" data-action="open" data-id="${esc(s.id)}">
          <td><input type="checkbox" class="sig-pick" data-id="${esc(s.id)}" aria-label="Select this signal"></td>
          <td>${esc(channelLabel(s.adapter, s.account))}</td>
          <td>${esc(s.sender)}</td>
          <td>${esc(s.subject ?? s.transformedSummary ?? s.body.slice(0, 100))}</td>
          <td data-filter-value="${esc(s.disposition)}">${esc(s.disposition)}${s.reviewedAt ? " · handled" : ""}</td>
          <td data-sort-value="${esc(s.receivedAt)}" data-filter-value="${esc(s.receivedAt)}" title="${esc(formatTimestamp(s.receivedAt))}">${esc(ago(s.receivedAt))}</td>
        </tr>`;
      })
      .join("");
    const signals = this.signals.length
      ? `<div class="toolbar">
          <label><input type="checkbox" id="sig-all"> Select all</label>
          <button id="sig-ack" disabled title="Mark the selected signals handled: seen, nothing more to do. Any proposed reply is dismissed.">Acknowledge selected</button>
          <button id="sig-unlink" disabled title="Take the selected signals off this goal. The signals are kept.">Unlink selected</button>
          <button id="sig-move" disabled title="Attach the selected signals to a different goal instead.">Move to another goal…</button>
          <span class="meta" id="sig-count" role="status"></span>
        </div>
        <table class="sortable"><thead><tr><th></th><th data-sort="text" data-filter="enum">Channel</th><th data-sort="text" data-filter="enum">From</th><th data-sort="text" data-filter="text">Subject</th><th data-sort="text" data-filter="enum">Status</th><th data-sort="text" data-filter="text">Received</th></tr></thead><tbody>${rows}</tbody></table>`
      : '<p class="empty">No signals are linked to this goal.</p>';

    const waitingQuestions = this.questions.filter(
      (q) => q.status === "open" || q.status === "asked",
    ).length;
    const tabButton = (id: Tab, label: string) =>
      `<button class="tab${this.tab === id ? " active" : ""}" data-tab="${id}" role="tab" id="tab-${id}" aria-controls="pane-${id}" aria-selected="${this.tab === id}" tabindex="${this.tab === id ? 0 : -1}">${label}</button>`;

    const pending = this.charter?.status === "proposed" && this.charter.draft ? " •" : "";
    const body = `
      <div class="toolbar" style="justify-content: space-between; margin-bottom: 4px;">
        <h2 style="margin: 0;">${editableField(goal.title, "renameGoal", {})}</h2>
        <span style="display: inline-flex; gap: 6px;">
          <button data-action="goalDone" title="You finished this goal. It is closed and leaves the Queue; signals still waiting on it are marked handled.">Done</button>
          <button data-action="toggleFocus" title="${goal.focused ? "Move this goal to Later" : "Put this goal in focus"}">${goal.focused ? "Later" : "Focus"}</button>
          <button data-action="deleteGoal" title="Delete this goal, made by mistake. Its sub-goals are deleted too; its signals are unlinked, not deleted.">Delete</button>
        </span>
      </div>
      <div class="tabs" role="tablist" aria-label="Goal sections">${tabButton("details", "Details")}${tabButton("signals", `Signals (${this.signals.length})`)}${tabButton("questions", `Open questions${waitingQuestions > 0 ? ` (${waitingQuestions})` : ""}`)}${tabButton("charter", `Guidance${pending}`)}</div>
      <div class="pane" role="tabpanel" id="pane-details" aria-labelledby="tab-details" data-pane="details"${this.tab === "details" ? "" : " hidden"}>${details}</div>
      <div class="pane" role="tabpanel" id="pane-signals" aria-labelledby="tab-signals" data-pane="signals"${this.tab === "signals" ? "" : " hidden"}>${signals}</div>
      <div class="pane" role="tabpanel" id="pane-questions" aria-labelledby="tab-questions" data-pane="questions"${this.tab === "questions" ? "" : " hidden"}>${this.questionsPane()}</div>
      <div class="pane" role="tabpanel" id="pane-charter" aria-labelledby="tab-charter" data-pane="charter"${this.tab === "charter" ? "" : " hidden"}>${this.charterPane()}</div>`;
    this.panel.webview.html = this.shell(
      goal.title.slice(0, 80),
      body,
      STYLE,
      `${SCRIPT}${MARKDOWN_FIELD_SCRIPT}`,
      {
        // The editable title at the top of the body is the heading.
        heading: false,
        localSource: bundle?.source,
      },
    );
  }

  private questionsPane(): string {
    const busy = this.questionsBusy ? " disabled" : "";
    const button = (action: string, id: string, label: string, status?: string) =>
      `<button data-action="${action}" data-id="${esc(id)}"${status ? ` data-status="${status}"` : ""}${busy}>${label}</button>`;
    const row = (q: Question) => {
      const controls: string[] = [];
      if (q.status === "suggested") controls.push(button("questionStatus", q.id, "Accept", "open"));
      if (q.status !== "answered" && q.status !== "dropped") {
        controls.push(button("editQuestion", q.id, "Edit"));
      }
      if (q.status === "open" || q.status === "asked") {
        controls.push(button("questionStatus", q.id, "Answered", "answered"));
      }
      if (q.status === "dropped" || q.status === "answered") {
        controls.push(button("questionStatus", q.id, "Reopen", "open"));
      } else controls.push(button("questionStatus", q.id, "Drop", "dropped"));
      return `<div class="card">
        <div class="toolbar" style="margin-bottom: 4px;">
          <span class="badge">${QUESTION_STATUS[q.status]}</span>
          <span class="meta">${q.author === "model" ? "Suggested by the model" : "You"}</span>
        </div>
        <div style="white-space: pre-wrap;${q.status === "dropped" ? " opacity: 0.6;" : ""}">${esc(q.text)}</div>
        <div class="toolbar" style="margin: 6px 0 0;">${controls.join("")}</div>
      </div>`;
    };
    const open = this.questions.filter((q) => q.status === "open").length;
    const options = this.signals
      .map(
        (s) =>
          `<option value="${esc(s.id)}">${esc(s.sender)}: ${esc((s.subject ?? s.body).slice(0, 50))}</option>`,
      )
      .join("");
    const ask =
      open === 0
        ? ""
        : this.signals.length === 0
          ? '<p class="empty">Link a signal to this goal to choose who the questions go to.</p>'
          : `<div class="toolbar">
              <label for="ask-signal">Reply to</label>
              <select id="ask-signal">${options}</select>
              <button data-action="askQuestions" data-value-from="#ask-signal" title="Puts the open questions in the Queue as one reply to this signal's sender. Nothing is sent until you approve it there."${busy}>Ask (${open})</button>
            </div>`;
    return `${this.conversationBox()}<p class="sub">What you need answered before the work can start. Ask puts them in the Queue as one numbered reply for you to approve.</p>
      <div class="toolbar">
        <textarea id="question-new" rows="2" placeholder="A question, or a list with one per line" style="flex: 1; min-width: 240px;"></textarea>
        <button data-action="addQuestion" data-value-from="#question-new"${busy}>Add</button>
        <button data-action="suggestQuestions" title="The model reads this goal and its newest signal and suggests more. The text goes to your configured model."${busy}>${this.questionsBusy ? "Working…" : "Suggest more"}</button>
      </div>
      ${this.questions.length ? this.questions.map(row).join("") : '<p class="empty">No questions yet.</p>'}
      ${ask}`;
  }

  private charterPane(): string {
    const charter = this.charter;
    const busy = this.charterBusy ? " disabled" : "";
    const notice = this.charterMessage
      ? `<div class="notice">${esc(this.charterMessage)}</div>`
      : "";
    if (!charter) {
      return `${notice}
        <p class="empty">Guidance asks at most ${CHARTER_QUESTION_CAP} questions about this goal, then drafts a Direction at <code>autonomy: observe</code> for you to review. The questions come from the model; nothing is sent.</p>
        <button data-action="newCharter"${busy}>Start a charter</button>`;
    }

    const stage = charterStage(charter);
    const question = latestQuestion(charter);
    const note = stage === "draft" ? undefined : latestNote(charter);
    const remaining = questionsRemaining(charter);

    const header = `<p><span class="badge">${esc(charter.status)}</span>
      <span class="meta">${charter.questionCount} of ${CHARTER_QUESTION_CAP} questions asked</span></p>
      ${notice}
      ${note ? `<div class="notice">${esc(note.text)}</div>` : ""}`;

    const turns = charter.turns
      .map(
        (t) => `<div class="card">
          <div class="toolbar" style="margin-bottom: 4px;">
            <span class="badge">${t.author === "operator" ? "You" : "Model"}</span>
            <span class="meta">${esc(t.kind)} · ${esc(ago(t.at))}</span>
          </div>
          <div style="white-space: pre-wrap;">${esc(t.text)}</div>
        </div>`,
      )
      .join("");
    const exchange = turns === "" ? "" : `<h2>Exchange</h2>${turns}`;
    const draftPane = charter.draft && stage === "draft" ? this.draftPane(charter.draft) : "";

    const controls =
      stage === "accepted" || stage === "abandoned"
        ? `<p class="empty">This guidance is ${esc(charter.status)}. Start a new one to keep working on this goal.</p>
           <button data-action="newCharter"${busy}>Start a new charter</button>`
        : `<div class="toolbar" style="margin-top: 10px;">
             <textarea id="charter-answer" rows="3" placeholder="${question ? "Your answer" : "What should the charter know?"}" style="flex: 1; min-width: 240px;">${esc(this.prefill)}</textarea>
             <button data-action="answerCharter" data-value-from="#charter-answer"${busy}>Send &amp; ask</button>
           </div>
           <div class="toolbar">
             <button data-action="askCharter"${busy}>${question ? "Ask again" : "Ask the first question"}</button>
             <button data-action="proposeCharter"${busy}>Propose now</button>
             <button data-action="abandonCharter"${busy}>Abandon</button>
             <span class="meta">${remaining} question${remaining === 1 ? "" : "s"} left</span>
           </div>`;

    return `${header}${draftPane}${exchange}${controls}`;
  }

  private draftPane(draft: CharterDraft): string {
    const busy = this.charterBusy ? " disabled" : "";
    const row = (label: string, value: string) => `<tr><th>${label}</th><td>${value}</td></tr>`;
    return `<h2>Draft Direction</h2>
      <table>
        ${row("Name", esc(draft.name))}
        ${row("Scope", `${esc(draft.scope.kind)}: ${esc(draft.scope.value)}`)}
        ${row("Posture", `<span class="badge">${esc(draft.posture)}</span>`)}
        ${row("Autonomy", `<span class="badge">${esc(draft.autonomy)}</span>`)}
        ${row("Standard", `<span style="white-space: pre-wrap;">${esc(draft.standard)}</span>`)}
        ${draft.matchPrompt ? row("Matches when", esc(draft.matchPrompt)) : ""}
        ${draft.responsePrompt ? row("Response guidance", esc(draft.responsePrompt)) : ""}
      </table>
      <div class="toolbar">
        <button data-action="previewCharter"${busy}>Preview against recent signals</button>
        <button data-action="acceptCharter"${busy}>Accept…</button>
        <button data-action="abandonCharter"${busy}>Abandon</button>
      </div>`;
  }
}
