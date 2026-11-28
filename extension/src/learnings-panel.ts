import * as vscode from "vscode";
import { apiFetch } from "./api-client.js";
import { stamp } from "./format.js";
import {
  LearningDetailPanel,
  openDraftedDirection,
  openDraftedLearning,
} from "./learning-detail-panel.js";
import { LearningFilePanel, type LearningFileView } from "./learning-file-panel.js";
import type { ProposalView, ScheduleView } from "./learnings-model.js";
import { describeProposal } from "./learnings-model.js";
import { esc, SectionPanel } from "./webview-base.js";

type DirectionProposal = ProposalView;

interface LearningFile extends LearningFileView {}

interface LearningFiles {
  dir: string;
  learnings: LearningFile[];
  problems: { id: string; path: string; reason: string }[];
}

interface StoredProposal {
  eventId: string;
  at: string;
  proposal: DirectionProposal;
  status: "pending" | "accepted" | "rejected" | "superseded";
  /** For an accepted proposal: the edit to make by hand in directions/. */
  yamlChange?: string | null;
  /** When it was answered; null while pending. */
  resolvedAt?: string | null;
}

interface JournalEvent {
  id: string;
  at: string;
  actor: string;
  kind: string;
  payload: string;
}

interface LearningInsight {
  at: string;
  insight: string;
  proposalCount: number;
}

/**
 * Learnings — two things. Your learnings: the notes in learnings/*.md that
 * are added to the classifier and drafter prompts (GET /learnings). And
 * suggestions: the rule-based loop's proposals to change a Direction
 * (GET /proposals), shown in plain language (learnings-model.ts).
 *
 * The suggestions are rule-based and deterministic: a nightly pass scans
 * events and proposes narrow/widen/new only when an override rate crosses a
 * fixed threshold — nothing here is decided by a model. Running the loop also asks the configured model
 * (Ollama by default) for a short, plain-language explanation of *why*
 * the pattern is happening, shown separately as an Insight — never a
 * substitute for the counted evidence above it, and skipped quietly if
 * no provider is configured. Reclassifications (signal.reclassified
 * events) are the separate correction path for when the match itself
 * was wrong, shown below as its own list, same split the mockup makes.
 */
export class LearningsPanel extends SectionPanel {
  private static current: LearningsPanel | undefined;
  private proposals: StoredProposal[] = [];
  private reclassifications: JournalEvent[] = [];
  private insights: LearningInsight[] = [];
  private schedule: ScheduleView | undefined;
  private files: LearningFiles | undefined;
  private loadError: string | undefined;
  /** True while a learning run is in progress, started here or by the nightly schedule. */
  private running = false;
  private pollTimer: ReturnType<typeof setTimeout> | undefined;

  static show(): void {
    if (LearningsPanel.current) {
      LearningsPanel.current.reveal();
      return;
    }
    LearningsPanel.current = new LearningsPanel();
  }

  private constructor() {
    super("mind.learnings", "Learnings — mind");
    // Reload when the server records something shown here (live-events.ts).
    this.followEvents(["direction.", "learning.", "signal.reclassified"], () => void this.load());
    this.load();
  }

  protected onDispose(): void {
    if (this.pollTimer) clearTimeout(this.pollTimer);
    LearningsPanel.current = undefined;
  }

  protected onMessage(msg: unknown): void {
    const m = msg as { command?: string; id?: string };
    if (m.command === "openLearning" && m.id) {
      // The path comes from the server's list, never from the message.
      const file = this.files?.learnings.find((l) => l.id === m.id);
      if (file) LearningFilePanel.show(file);
      return;
    }
    if (m.command === "openFile" && m.id) {
      const file =
        this.files?.learnings.find((l) => l.id === m.id)?.path ??
        this.files?.problems.find((l) => l.id === m.id)?.path;
      if (file) void vscode.window.showTextDocument(vscode.Uri.file(file));
      return;
    }
    if (m.command === "openProposal" && m.id) {
      // Only ids the server listed are opened.
      if (this.proposals.some((p) => p.eventId === m.id)) {
        LearningDetailPanel.show(m.id, () => void this.load());
      }
      return;
    }
    if (m.command === "refresh") this.load();
    else if (m.command === "run") this.runLearningLoop();
    else if (m.command === "accept" && m.id) this.resolve(m.id, "accept");
    else if (m.command === "reject" && m.id) this.resolve(m.id, "reject");
  }

  private async load(): Promise<void> {
    try {
      const [proposals, reclassifications, insights, schedule, files] = await Promise.all([
        apiFetch<StoredProposal[]>("/proposals"),
        apiFetch<JournalEvent[]>("/events?kind=signal.reclassified&limit=100"),
        apiFetch<LearningInsight[]>("/proposals/insights?limit=5"),
        apiFetch<ScheduleView>("/proposals/schedule"),
        apiFetch<LearningFiles>("/learnings"),
      ]);
      this.schedule = schedule;
      this.running = schedule.running === true;
      this.files = files;
      this.proposals = proposals;
      this.reclassifications = reclassifications;
      this.insights = insights;
      this.loadError = undefined;
    } catch (err) {
      this.loadError = String(err);
    }
    this.render();
    // A run started elsewhere (the nightly schedule) is picked up here, and the
    // panel keeps checking until it ends, so the button re-enables by itself.
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.pollTimer = this.running ? setTimeout(() => void this.load(), 2000) : undefined;
  }

  private async runLearningLoop(): Promise<void> {
    if (this.running) return;
    this.running = true;
    this.render();
    try {
      const result = await apiFetch<{ proposals: unknown[]; insight: string | null }>(
        "/proposals/run",
        { method: "POST" },
      );
      if (!result.insight) {
        vscode.window.showInformationMessage(
          "mind: learning loop ran. No AI explanation — configure a provider (mind: Configure AI Provider) to get a plain-language explanation of the pattern.",
        );
      }
    } catch (err) {
      vscode.window.showErrorMessage(String(err));
    }
    this.running = false;
    this.load();
  }

  private async resolve(id: string, action: "accept" | "reject"): Promise<void> {
    try {
      const result = await apiFetch<{
        yamlChange?: string | null;
        directionYaml?: string | null;
        learningFile?: { path: string; content: string } | null;
      }>(`/proposals/${id}/${action}`, { method: "POST" });
      if (action === "accept" && result.learningFile) {
        await openDraftedLearning(result.learningFile);
      } else if (action === "accept" && result.directionYaml) {
        await openDraftedDirection(result.directionYaml);
      } else if (action === "accept" && result.yamlChange) {
        vscode.window.showInformationMessage(`mind: ${result.yamlChange}`);
      }
    } catch (err) {
      vscode.window.showErrorMessage(String(err));
    }
    this.load();
  }

  private render(): void {
    if (this.isDisposed) return;
    if (this.loadError) {
      this.renderPage(
        `err:${this.loadError}`,
        "Learnings",
        `<p class="danger">Can't reach the mind server.</p>
         <p class="sub">${esc(this.loadError)}</p>
         <button data-action="refresh">↺ Retry</button>`,
      );
      return;
    }

    const files = this.files;
    // Everything on this screen is one sortable table: your notes, files that
    // failed to load, suggestions, answered suggestions, AI explanations, and
    // reclassifications — distinguished by the Type column. Bodies and the
    // Accept/Reject buttons live on the detail pages a row opens.
    const when = (iso: string | null | undefined): string =>
      `<td data-sort-value="${esc(iso ?? "")}">${iso ? esc(stamp(iso)) : "—"}</td>`;
    const row = (cells: string, action?: { command: string; id: string }): string => {
      const attrs = action
        ? ` class="clickable" data-action="${action.command}" data-id="${esc(action.id)}"`
        : "";
      return `<tr${attrs}>${cells}</tr>`;
    };

    const mineRows = (files?.learnings ?? [])
      .map((l) => {
        const applies = l.applies === "both" ? "classify and draft" : l.applies;
        return row(
          `<td>mine</td>${when(l.updatedAt)}<td>${esc(l.title)}</td>` +
            `<td>${esc(l.direction ?? "every Direction")}</td>` +
            `<td>${l.enabled ? "on" : "off"} · ${esc(applies)}</td>`,
          { command: "openLearning", id: l.id },
        );
      })
      .join("");
    const problemRows = (files?.problems ?? [])
      .map((p) =>
        row(
          `<td>problem</td><td data-sort-value="">—</td><td>${esc(p.id)}.md</td>` +
            `<td>—</td><td class="danger">not used: ${esc(p.reason)}</td>`,
          { command: "openFile", id: p.id },
        ),
      )
      .join("");
    const proposalRow = (p: StoredProposal): string => {
      const t = describeProposal(p.proposal);
      const direction = p.proposal.directionId ?? "new Direction";
      const answered =
        p.status !== "pending"
          ? ` · ${esc(p.status)}${p.resolvedAt ? ` ${esc(stamp(p.resolvedAt))}` : ""}` +
            (p.yamlChange ? ` · next: ${esc(p.yamlChange)}` : "")
          : "";
      const type = p.status === "pending" ? "suggested" : "already answered";
      const whenIso = p.status === "pending" ? p.at : (p.resolvedAt ?? p.at);
      return row(
        `<td>${type}</td>${when(whenIso)}<td>${esc(t.headline)}</td>` +
          `<td>${esc(direction)}</td><td>${esc(t.change)}${answered}</td>`,
        { command: "openProposal", id: p.eventId },
      );
    };
    const insightRows = this.insights
      .map((i) =>
        row(
          `<td>AI explanation</td>${when(i.at)}<td>${esc(i.insight)}</td>` +
            `<td>—</td><td>${i.proposalCount} proposal${i.proposalCount === 1 ? "" : "s"}</td>`,
        ),
      )
      .join("");
    const reclassRows = this.reclassifications
      .map((e) => {
        let detail: {
          signalId?: string;
          fromDirectionId?: string;
          toDirectionId?: string;
          reason?: string;
        } = {};
        try {
          detail = JSON.parse(e.payload);
        } catch {
          /* show what we can */
        }
        const from = detail.fromDirectionId ?? "—";
        const to = detail.toDirectionId ?? "—";
        return row(
          `<td>moved</td>${when(e.at)}<td>${esc(from)} → ${esc(to)}</td>` +
            `<td>${esc(to)}</td>` +
            `<td class="meta">${esc(detail.signalId ?? "—")} · ${esc(detail.reason ?? "—")}</td>`,
        );
      })
      .join("");

    const allRows = [
      mineRows,
      problemRows,
      ...this.proposals.map(proposalRow),
      insightRows,
      reclassRows,
    ].join("");
    const total =
      (files?.learnings.length ?? 0) +
      (files?.problems.length ?? 0) +
      this.proposals.length +
      this.insights.length +
      this.reclassifications.length;

    const body = `
      <div class="toolbar">
        <button data-action="refresh">↺ Refresh</button>
        <button data-action="run"${this.running ? ' disabled title="The learning loop is running"' : ""}>${this.running ? "Running…" : "Run learning loop now"}</button>
      </div>
      <h2>Learnings (${total})</h2>
      ${
        allRows
          ? `<table class="sortable">
              <thead><tr><th data-sort="text" data-filter="enum">Type</th><th data-sort="text" data-filter="date">When</th><th data-sort="text" data-filter="text">Item</th><th data-sort="text" data-filter="enum">Direction</th><th data-sort="text" data-filter="text">Detail</th></tr></thead>
              <tbody>${allRows}</tbody>
            </table>`
          : '<p class="empty">Nothing yet. Add a file such as learnings/tone.md — see learnings/README.md.</p>'
      }
    `;

    this.renderPage(
      JSON.stringify({
        p: this.proposals,
        r: this.reclassifications,
        i: this.insights,
        s: this.schedule,
        f: this.files,
        run: this.running,
      }),
      "Learnings",
      body,
    );
  }
}
