import * as vscode from "vscode";
import { apiFetch } from "./api-client.js";
import { hitTarget, type SearchGroup, searchResultsHtml } from "./search-view.js";
import { esc, SectionPanel } from "./webview-base.js";

interface SearchResponse {
  groups: SearchGroup[];
}

/**
 * Search — recall across the whole ledger: signals, goals, directions,
 * questions, actions, and journal notes, through the server's FTS5 index
 * (`GET /search`). The box at the top of the sidebar nav opens this panel
 * with the query; typing here re-queries after a short debounce.
 *
 * A hit opens its detail panel when it has one (signal, goal) and otherwise
 * navigates to the screen that owns it.
 */
export class SearchPanel extends SectionPanel {
  private static current: SearchPanel | undefined;
  private groups: SearchGroup[] = [];
  private query = "";
  private loadError: string | undefined;

  static show(query = ""): void {
    if (SearchPanel.current) {
      SearchPanel.current.reveal();
      if (query) SearchPanel.current.setQuery(query);
      return;
    }
    SearchPanel.current = new SearchPanel(query);
  }

  private constructor(query: string) {
    super("mind.search", "Search — mind");
    this.query = query;
    if (query) void this.load();
  }

  protected onDispose(): void {
    SearchPanel.current = undefined;
  }

  private setQuery(q: string): void {
    this.query = q;
    void this.load();
  }

  protected onMessage(msg: unknown): void {
    const m = msg as { command?: string; q?: string; type?: string; id?: string };
    if (m.command === "search" && typeof m.q === "string") this.setQuery(m.q);
    else if (m.command === "open" && typeof m.type === "string" && typeof m.id === "string") {
      const { command, args } = hitTarget(m.type, m.id);
      void vscode.commands.executeCommand(command, ...args);
    }
  }

  private async load(): Promise<void> {
    const q = this.query.trim();
    if (!q) {
      this.groups = [];
      this.loadError = undefined;
      this.render();
      return;
    }
    try {
      const res = await apiFetch<SearchResponse>(`/search?q=${encodeURIComponent(q)}&limit=20`);
      this.groups = res.groups;
      this.loadError = undefined;
    } catch (err) {
      this.loadError = String(err);
    }
    this.render();
  }

  private render(): void {
    if (this.isDisposed) return;
    const q = this.query.trim();
    const body = `
      <div class="search-box">
        <input id="search-q" type="search" placeholder="Search the ledger…" value="${esc(q)}" />
      </div>
      ${this.loadError ? `<p class="danger">Can't reach the mind server.</p>` : ""}
      ${q === "" ? `<p class="sub">Signals, goals, directions, questions, actions, and journal notes — everything mind remembers.</p>` : ""}
      ${q !== "" && this.groups.length === 0 && !this.loadError ? `<p class="sub">Nothing matches “${esc(q)}”.</p>` : ""}
      ${searchResultsHtml(this.groups)}`;
    this.renderPage(
      `${q}|${JSON.stringify(this.groups)}|${this.loadError ?? ""}`,
      "Search",
      body,
      SEARCH_CSS,
      SEARCH_SCRIPT,
    );
  }
}

const SEARCH_CSS = `
  .search-box { margin-bottom: 10px; }
  .search-box input {
    width: 100%; box-sizing: border-box; padding: 6px 10px;
    background: var(--vscode-input-background); color: var(--vscode-input-foreground);
    border: 1px solid var(--vscode-input-border, transparent); border-radius: 4px;
    font: inherit;
  }
  .search-results { list-style: none; margin: 0 0 14px; padding: 0; }
  .search-hit { display: flex; gap: 10px; align-items: baseline; padding: 5px 0; border-bottom: 1px solid var(--vscode-panel-border, #3333); }
  .hit-open {
    background: none; border: 0; padding: 0; color: var(--vscode-textLink-foreground, #4daafc);
    font: inherit; cursor: pointer; text-align: left; flex: none; max-width: 40%;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .hit-open:hover { text-decoration: underline; }
  .hit-snippet { flex: 1; color: var(--vscode-descriptionForeground); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hit-snippet mark { background: var(--vscode-editor-findMatchHighlightBackground, #bb800966); color: inherit; }
  .hit-at { flex: none; font-size: 0.85em; color: var(--vscode-descriptionForeground); }
`;

const SEARCH_SCRIPT = `
(function () {
  var input = document.getElementById('search-q');
  if (!input) return;
  var timer = null;
  function send() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(function () {
      var q = input.value;
      if (q !== input.dataset.lastSent) {
        input.dataset.lastSent = q;
        vscode.postMessage({ command: 'search', q: q });
      }
    }, 250);
  }
  input.dataset.lastSent = input.value;
  input.addEventListener('input', send);
  input.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') {
      if (timer) clearTimeout(timer);
      var q = input.value;
      if (q !== input.dataset.lastSent) {
        input.dataset.lastSent = q;
        vscode.postMessage({ command: 'search', q: q });
      }
    }
  });
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
})();
`;
