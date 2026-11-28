import * as vscode from "vscode";
import { apiFetch } from "./api-client.js";
import { stamp } from "./format.js";
import { esc, SectionPanel } from "./webview-base.js";

interface ActivityFile {
  path: string;
  /** ISO date of the Monday the file is named for — the week's start. */
  week: string;
  modifiedAt: string | null;
}

interface ActivityFiles {
  dir: string;
  entries: ActivityFile[];
}

/**
 * Activity — the weekly summary files mind appends to once a night under
 * ~/.data/mind/activity (`<yyyy>/<mm>.<Month>/<monday>`). They are notes, not
 * data: this screen only lists them, and Open puts the file in the editor so
 * it can be read and edited like any other note.
 */
export class ActivityPanel extends SectionPanel {
  private static current: ActivityPanel | undefined;
  private files: ActivityFiles | undefined;
  private loadError: string | undefined;

  static show(): void {
    if (ActivityPanel.current) {
      ActivityPanel.current.reveal();
      return;
    }
    ActivityPanel.current = new ActivityPanel();
  }

  private constructor() {
    super("mind.activity", "Activity — mind");
    this.load();
  }

  protected onDispose(): void {
    ActivityPanel.current = undefined;
  }

  protected onMessage(msg: unknown): void {
    const m = msg as { command?: string; id?: string };
    if (m.command === "refresh") this.load();
    else if (m.command === "open" && m.id !== undefined) {
      // The path comes from the server's listing, never from the message.
      const entry = this.files?.entries[Number(m.id)];
      if (entry) void vscode.window.showTextDocument(vscode.Uri.file(entry.path));
    }
  }

  private async load(): Promise<void> {
    try {
      this.files = await apiFetch<ActivityFiles>("/activity");
      this.loadError = undefined;
    } catch (err) {
      this.loadError = String(err);
    }
    this.render();
  }

  private render(): void {
    if (this.isDisposed) return;
    if (this.loadError) {
      this.renderPage(
        `err:${this.loadError}`,
        "Activity",
        `<p class="danger">Can't reach the mind server.</p>
         <p class="sub">${esc(this.loadError)}</p>
         <button data-action="refresh">↺ Retry</button>`,
      );
      return;
    }

    const entries = this.files?.entries ?? [];
    const rows = entries
      .map((e, i) => {
        const name = e.path.split("/").pop() ?? e.path;
        return `<tr class="clickable" data-action="open" data-id="${i}">
          <td data-sort-value="${esc(e.week)}">week of ${esc(e.week)}</td>
          <td>${esc(name)}</td>
          <td data-sort-value="${esc(e.modifiedAt ?? "")}">${e.modifiedAt ? esc(stamp(e.modifiedAt)) : "—"}</td>
        </tr>`;
      })
      .join("");

    const body = `
      <div class="toolbar">
        <button data-action="refresh">↺ Refresh</button>
      </div>
      <p class="sub">What mind did each day, one section per date, appended nightly to the week's file under <code>${esc(this.files?.dir ?? "~/.data/mind/activity")}</code>. Click a row to open the file and edit it — it is a note, not data.</p>
      ${
        rows
          ? `<table class="sortable">
              <thead><tr><th data-sort="text" data-filter="text">Week</th><th data-sort="text" data-filter="text">File</th><th data-sort="text" data-filter="date">Last modified</th></tr></thead>
              <tbody>${rows}</tbody>
            </table>`
          : '<p class="empty">No activity files yet. mind writes one section per day, the night after.</p>'
      }
    `;

    this.renderPage(JSON.stringify({ f: this.files }), "Activity", body);
  }
}
