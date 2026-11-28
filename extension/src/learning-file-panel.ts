import * as vscode from "vscode";
import { apiFetch } from "./api-client.js";
import { stamp } from "./format.js";
import { esc, SectionPanel } from "./webview-base.js";

/** One entry of GET /learnings — the same shape LearningsPanel already holds. */
export interface LearningFileView {
  id: string;
  path: string;
  title: string;
  applies: "classify" | "draft" | "both";
  direction: string | null;
  enabled: boolean;
  body: string;
  updatedAt?: string | null;
}

interface LearningFiles {
  dir: string;
  learnings: LearningFileView[];
  problems: { id: string; path: string; reason: string }[];
}

/**
 * One learning note on its own page: the metadata the list table shows plus
 * the full body, which used to be inlined into the list and made it huge.
 * Edit file opens the .md in the editor; Refresh re-reads GET /learnings so
 * edits saved elsewhere show up here.
 */
export class LearningFilePanel extends SectionPanel {
  private static readonly open = new Map<string, LearningFilePanel>();

  private file: LearningFileView | undefined;
  private missing = false;
  private loadError: string | undefined;

  static show(file: LearningFileView): void {
    const existing = LearningFilePanel.open.get(file.id);
    if (existing) {
      existing.reveal();
      void existing.load();
      return;
    }
    LearningFilePanel.open.set(file.id, new LearningFilePanel(file));
  }

  private constructor(initial: LearningFileView) {
    super(`mind.learningFile.${initial.id}`, `${initial.title} — Learnings`);
    this.file = initial;
    void this.load();
  }

  protected onDispose(): void {
    LearningFilePanel.open.delete(this.file?.id ?? "");
  }

  protected onMessage(msg: unknown): void {
    const m = msg as { command?: string };
    if (m.command === "refresh") void this.load();
    else if (m.command === "edit" && this.file) {
      void vscode.window.showTextDocument(vscode.Uri.file(this.file.path));
    }
  }

  private async load(): Promise<void> {
    try {
      const files = await apiFetch<LearningFiles>("/learnings");
      const found = files.learnings.find((l) => l.id === this.file?.id);
      if (found) {
        this.file = found;
        this.missing = false;
        this.loadError = undefined;
        this.panel.title = `${found.title} — Learnings`;
      } else {
        this.missing = true;
      }
    } catch (err) {
      this.loadError = String(err);
    }
    this.render();
  }

  private render(): void {
    if (this.isDisposed) return;
    if (this.loadError) {
      this.panel.webview.html = this.shell(
        "Learning",
        `<p class="danger">Can't reach the mind server.</p>
         <p class="sub">${esc(this.loadError)}</p>
         <button data-action="refresh">↺ Retry</button>`,
      );
      return;
    }
    const f = this.file;
    if (!f || this.missing) {
      this.panel.webview.html = this.shell(
        "Learning",
        `<p class="empty">This learning file is no longer in ${esc(this.file?.path ?? "learnings")}.</p>
         <button data-action="refresh">↺ Check again</button>`,
      );
      return;
    }
    const meta: [string, string][] = [
      ["Applies to", f.applies === "both" ? "classify and draft" : f.applies],
      ["Direction", f.direction ?? "every Direction"],
      ["State", f.enabled ? "on" : "off"],
      ["Last edited", f.updatedAt ? stamp(f.updatedAt) : "—"],
      ["File", f.path],
    ];
    const body = `
      <div class="toolbar">
        <button data-action="refresh">↺ Refresh</button>
        <button data-action="edit">Edit file</button>
      </div>
      <table>${meta.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join("")}</table>
      <h2>Body</h2>
      <pre class="learning-body">${esc(f.body)}</pre>
    `;
    this.panel.webview.html = this.shell(
      f.title,
      body,
      ".learning-body { white-space: pre-wrap; font-family: var(--vscode-editor-font-family, monospace); font-size: 0.92em; background: var(--mind-row-alt); padding: 10px 12px; border-radius: var(--mind-radius); border: 1px solid var(--mind-border); }",
    );
  }
}
