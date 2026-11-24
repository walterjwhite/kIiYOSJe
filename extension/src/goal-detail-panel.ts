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
import { goalDateIso } from "./goal-dates.js";
import { ago, channelLabel, stamp } from "./format.js";
import {
  MARKDOWN_FIELD_SCRIPT,
  MARKDOWN_FIELD_STYLE,
  markdownField,
  monacoBundle,
} from "./monaco-field.js";
import { localDate } from "./queue-view.js";
import type { Goal } from "./goals.js";
import { QueuePanel } from "./queue-panel.js";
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
}

type Tab = "details" | "signals" | "charter";

const STYLE = `${MARKDOWN_FIELD_STYLE}
  .tabs { display: flex; gap: 6px; margin: 0 0 12px; }
  .tab.active { background: var(--mind-accent); color: var(--mind-accent-fg); border-color: transparent; }
  .pane[hidden] { display: none; }
`;

const SCRIPT = `
(function () {
  var tabs = document.querySelectorAll('[data-tab]');
  var panes = document.querySelectorAll('[data-pane]');
  tabs.forEach(function (t) {
    t.addEventListener('click', function () {
      var name = t.getAttribute('data-tab');
      tabs.forEach(function (o) { o.classList.toggle('active', o === t); });
      panes.forEach(function (p) { p.hidden = p.getAttribute('data-pane') !== name; });
      post({ command: 'tab', tab: name });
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
    };
    if (m.command === "refresh") void this.load();
    else if (
      m.command === "tab" &&
      (m.tab === "details" || m.tab === "signals" || m.tab === "charter")
    ) {
      this.tab = m.tab;
    } else if (m.command === "renameGoal" && typeof m.value === "string") {
      void this.rename(m.value);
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
  }

  private async load(): Promise<void> {
    try {
      const [goals, signals, charters] = await Promise.all([
        apiFetch<Goal[]>("/thoughts?state=goal"),
        apiFetch<LinkedSignal[]>(`/signals?range=all&thoughtId=${encodeURIComponent(this.goalId)}`),
        apiFetch<Charter[]>(`/thoughts/${encodeURIComponent(this.goalId)}/charters`),
      ]);
      this.goals = goals;
      this.goal = goals.find((g) => g.id === this.goalId);
      this.gone = this.goal === undefined;
      this.signals = signals;
      this.charter = charters[0];
      this.error = undefined;
      if (this.goal) this.panel.title = `${this.goal.title.slice(0, 40)} — Goal`;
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
        "This goal has a charter draft you have not accepted.",
        {
          modal: true,
          detail:
            "A new charter starts from nothing. The existing draft stays on its charter unless you discard it.",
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
      vscode.window.showErrorMessage(`mind: could not start a charter. ${String(err)}`);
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
      "Abandon this charter?",
      {
        modal: true,
        detail: "The draft stays on the charter for reference, but it can no longer be accepted.",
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
      <table>
        ${row("Next action", esc(goal.nextAction ?? "—"))}
        ${row("Review at", dateCell("reviewAt", goal.reviewAt, "Set the day to look at this goal again"))}
        ${row("Due by", dateCell("escalateBy", goal.escalateBy, "Set the deadline"))}
        ${row("Sub-goal of", esc(parent?.title ?? "— (top level)"))}
        ${row("Sub-goals", subGoals.length ? subGoals.map((g) => esc(g.title)).join(", ") : "—")}
      </table>
      <h2>Description</h2>
      <p class="meta">What this goal is for, what it waits on, what done looks like. Markdown works; plain text is fine.</p>
      ${markdownField("description", this.descriptionDraft ?? goal.body ?? "", goal.body ?? "", bundle)}`;

    const rows = this.signals
      .map(
        (s) => `<tr class="clickable" data-action="open" data-id="${esc(s.id)}">
          <td>${esc(channelLabel(s.adapter, s.account))}</td>
          <td>${esc(s.sender)}</td>
          <td>${esc(s.subject ?? s.transformedSummary ?? s.body.slice(0, 100))}</td>
          <td>${esc(s.disposition)}</td>
          <td title="${esc(s.receivedAt)}">${esc(ago(s.receivedAt))}</td>
        </tr>`,
      )
      .join("");
    const signals = this.signals.length
      ? `<table><thead><tr><th>Channel</th><th>From</th><th>Subject</th><th>Status</th><th>Received</th></tr></thead><tbody>${rows}</tbody></table>`
      : '<p class="empty">No signals are linked to this goal.</p>';

    const tabButton = (id: Tab, label: string) =>
      `<button class="tab${this.tab === id ? " active" : ""}" data-tab="${id}">${label}</button>`;

    const pending = this.charter?.status === "proposed" && this.charter.draft ? " •" : "";
    const body = `
      <h2 style="margin-top: 0;">${editableField(goal.title, "renameGoal", {})}</h2>
      <div class="tabs">${tabButton("details", "Details")}${tabButton("signals", `Signals (${this.signals.length})`)}${tabButton("charter", `Charter${pending}`)}</div>
      <div class="pane" data-pane="details"${this.tab === "details" ? "" : " hidden"}>${details}</div>
      <div class="pane" data-pane="signals"${this.tab === "signals" ? "" : " hidden"}>${signals}</div>
      <div class="pane" data-pane="charter"${this.tab === "charter" ? "" : " hidden"}>${this.charterPane()}</div>`;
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

  private charterPane(): string {
    const charter = this.charter;
    const busy = this.charterBusy ? " disabled" : "";
    const notice = this.charterMessage
      ? `<div class="notice">${esc(this.charterMessage)}</div>`
      : "";
    if (!charter) {
      return `${notice}
        <p class="empty">A charter asks at most ${CHARTER_QUESTION_CAP} questions about this goal, then drafts a Direction at <code>autonomy: observe</code> for you to review. The questions come from the model; nothing is sent.</p>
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
        ? `<p class="empty">This charter is ${esc(charter.status)}. Start a new one to keep working on this goal.</p>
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
