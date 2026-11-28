import * as vscode from "vscode";
import { apiFetch } from "./api-client.js";
import { stamp } from "./format.js";
import {
  describeProposal,
  type ProposalDetailView,
  proposalDetailRows,
} from "./learnings-model.js";
import { esc, SectionPanel } from "./webview-base.js";

/**
 * Opens a drafted Direction as an unsaved YAML document for the operator to
 * review and save under directions/. Nothing is written for them.
 */
/**
 * Opens a drafted learning as an unsaved file at its path in the learnings folder, so Save writes it
 * there. Nothing is written until the operator saves.
 */
export async function openDraftedLearning(file: { path: string; content: string }): Promise<void> {
  // Built from a file URI so a path with #, ?, % or Windows separators stays the same path.
  const target = vscode.Uri.file(file.path);
  const exists = await vscode.workspace.fs.stat(target).then(
    () => true,
    () => false,
  );
  if (exists) {
    // Never write over a note the operator already has: show the draft beside it instead.
    const document = await vscode.workspace.openTextDocument({
      content: file.content,
      language: "markdown",
    });
    await vscode.window.showTextDocument(document);
    void vscode.window.showInformationMessage(
      `mind: ${file.path} already exists. The drafted note is open in a new tab; copy what you want into it.`,
    );
    return;
  }
  const document = await vscode.workspace.openTextDocument(target.with({ scheme: "untitled" }));
  const editor = await vscode.window.showTextDocument(document);
  // Accepting twice opens the same unsaved document; only fill it once.
  if (document.getText() === "") {
    await editor.edit((edit) => edit.insert(new vscode.Position(0, 0), file.content));
  }
}

export async function openDraftedDirection(yaml: string): Promise<void> {
  const document = await vscode.workspace.openTextDocument({ content: yaml, language: "yaml" });
  await vscode.window.showTextDocument(document);
}

/**
 * One suggested change from the learning loop, opened by clicking it in the
 * Learnings view: what would change and why, the counts behind it, when it was
 * suggested and answered, the run that produced it with that run's AI
 * explanation, and the Direction as it is now. Accept and Reject are here too
 * while it is waiting. Everything comes from `GET /proposals/:id`.
 */
export class LearningDetailPanel extends SectionPanel {
  private static readonly open = new Map<string, LearningDetailPanel>();
  private data: ProposalDetailView | undefined;
  private error: string | undefined;

  /** `onChange` runs after Accept or Reject, so the Learnings list can refresh. */
  static show(id: string, onChange?: () => void): void {
    const existing = LearningDetailPanel.open.get(id);
    if (existing) {
      existing.reveal();
      void existing.load();
      return;
    }
    LearningDetailPanel.open.set(id, new LearningDetailPanel(id, onChange));
  }

  private constructor(
    private readonly id: string,
    private readonly onChange?: () => void,
  ) {
    super(`mind.learning.${id}`, "Suggested change — mind");
    void this.load();
  }

  protected onDispose(): void {
    LearningDetailPanel.open.delete(this.id);
  }

  protected onMessage(msg: unknown): void {
    const m = msg as { command?: string };
    if (m.command === "refresh") void this.load();
    else if (m.command === "accept") void this.resolve("accept");
    else if (m.command === "reject") void this.resolve("reject");
  }

  private async load(): Promise<void> {
    try {
      this.data = await apiFetch<ProposalDetailView>(`/proposals/${encodeURIComponent(this.id)}`);
      this.error = undefined;
      this.panel.title = `${describeProposal(this.data.proposal).headline.slice(0, 40)} — Learnings`;
    } catch (err) {
      this.error = String(err);
    }
    this.render();
  }

  private async resolve(action: "accept" | "reject"): Promise<void> {
    try {
      const result = await apiFetch<{
        yamlChange?: string | null;
        directionYaml?: string | null;
        learningFile?: { path: string; content: string } | null;
      }>(`/proposals/${encodeURIComponent(this.id)}/${action}`, { method: "POST" });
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
    this.onChange?.();
    await this.load();
  }

  private render(): void {
    if (this.isDisposed) return;
    if (this.error || !this.data) {
      this.panel.webview.html = this.shell(
        "Suggested change",
        this.error
          ? `<p class="danger">Can't load this suggestion.</p><p class="sub">${esc(this.error)}</p>
             <button data-action="refresh">↺ Retry</button>`
          : '<p class="empty">Loading…</p>',
      );
      return;
    }
    const d = this.data;
    const t = describeProposal(d.proposal);
    const rows = proposalDetailRows(d, (iso) => stamp(iso))
      .map(([label, value]) => `<tr><th>${esc(label)}</th><td>${esc(value)}</td></tr>`)
      .join("");
    const actions =
      d.status === "pending"
        ? `<button data-action="accept">Accept</button>
           <button data-action="reject">Reject</button>`
        : `<span class="badge">${esc(d.status)}</span>`;
    const next =
      d.status === "accepted" && d.yamlChange
        ? `<h2>Your next step</h2><p>${esc(d.yamlChange)}. mind does not edit your Direction files, so until you make this change a restart will undo it.</p>`
        : "";
    const insight = d.run?.insight
      ? `<h2>AI explanation of this run</h2>
         <p class="sub">A model's short reading of why this run's suggestions came up. It is commentary, not a decision.</p>
         <p class="card">${esc(d.run.insight)}</p>`
      : "";
    const body = `
      <div class="toolbar">
        <button data-action="refresh">↺ Refresh</button>
        ${actions}
      </div>
      <p>${esc(t.change)}</p>
      ${
        t.draft
          ? `<h2>${esc(t.draftTitle ?? "The drafted Direction")}</h2><table>${t.draft
              .map(
                ([label, value]) =>
                  `<tr><th>${esc(label)}</th><td style="white-space: pre-wrap;">${esc(value)}</td></tr>`,
              )
              .join("")}</table>`
          : ""
      }
      <table>${rows}</table>
      <h2>Why</h2>
      <p>${esc(t.why)}</p>
      <h2>What Accept does</h2>
      <p>${esc(t.effect)}</p>
      ${next}
      ${insight}
    `;
    this.panel.webview.html = this.shell(t.headline, body);
  }
}
