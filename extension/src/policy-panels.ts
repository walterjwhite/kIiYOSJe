import * as vscode from "vscode";
import { apiFetch } from "./api-client.js";
import { stamp } from "./format.js";
import { esc, SectionPanel, toggleSwitch } from "./webview-base.js";

/**
 * Policy and Effectors panels — list → detail over the YAML stores
 * (GET/PUT /policies, /effectors). The files under configDir() are the
 * source of truth: every edit goes through PUT, which validates the
 * document and writes the file; nothing here keeps a parallel store.
 * Spec: .kiro/specs/policies-effectors, Requirement 7.
 */

interface ListItem {
  id: string;
  name: string;
  governs?: string;
  enabled?: boolean;
  limits?: number;
  tiers?: number;
  description?: string | null;
  steps?: number;
}

interface StoreList {
  dir: string;
  policies?: ListItem[];
  effectors?: ListItem[];
  problems: { id: string; kind: string; reason: string }[];
}

interface StoreDetail {
  id: string;
  doc: Record<string, unknown> | null;
  yaml: string;
  updatedAt: string | null;
  path?: string;
}

interface PanelConfig {
  viewType: string;
  title: string;
  endpoint: "/policies" | "/effectors";
  listKey: "policies" | "effectors";
  noun: string;
}

const SAVE_YAML_SCRIPT = `
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-action="saveYaml"]');
    if (!b) return;
    var t = document.getElementById('yaml-edit');
    if (t) post({ command: 'saveYaml', id: b.getAttribute('data-id'), yaml: t.value });
  });
`;

class StorePanel extends SectionPanel {
  private list: StoreList | undefined;
  private detail: StoreDetail | undefined;
  private detailId: string | undefined;
  private editing = false;
  private loadError: string | undefined;

  constructor(private readonly cfg: PanelConfig) {
    super(cfg.viewType, `${cfg.title} — mind`);
    this.load();
  }

  protected onDispose(): void {
    /* subclasses clear their static handle */
  }

  protected onMessage(msg: unknown): void {
    const m = msg as { command?: string; id?: string; yaml?: string };
    switch (m.command) {
      case "open":
        if (m.id) this.openDetail(m.id);
        return;
      case "back":
        this.detailId = undefined;
        this.detail = undefined;
        this.editing = false;
        this.render();
        return;
      case "refresh":
        void this.load();
        return;
      case "openFile":
        if (m.id) void this.openFile(m.id);
        return;
      case "toggle":
        if (m.id) void this.toggle(m.id);
        return;
      case "editYaml":
        this.editing = true;
        this.render();
        return;
      case "cancelEdit":
        this.editing = false;
        this.render();
        return;
      case "saveYaml":
        if (m.id && typeof m.yaml === "string") void this.saveYaml(m.id, m.yaml);
        return;
      case "new":
        void this.newDocument();
        return;
    }
  }

  private async load(): Promise<void> {
    try {
      if (this.detailId) {
        this.detail = await apiFetch<StoreDetail>(`${this.cfg.endpoint}/${this.detailId}`);
      } else {
        this.list = await apiFetch<StoreList>(this.cfg.endpoint);
      }
      this.loadError = undefined;
    } catch (err) {
      this.loadError = String(err);
    }
    this.render();
  }

  private async openDetail(id: string): Promise<void> {
    this.detailId = id;
    this.editing = false;
    await this.load();
  }

  private async openFile(id: string): Promise<void> {
    try {
      const detail = await apiFetch<StoreDetail>(`${this.cfg.endpoint}/${id}`);
      if (detail.path) {
        await vscode.window.showTextDocument(vscode.Uri.file(detail.path));
      }
    } catch (err) {
      vscode.window.showErrorMessage(String(err));
    }
  }

  private async toggle(id: string): Promise<void> {
    try {
      const detail = await apiFetch<StoreDetail>(`${this.cfg.endpoint}/${id}`);
      if (!detail.doc) return;
      const doc = { ...detail.doc, enabled: detail.doc["enabled"] !== true };
      await apiFetch(`${this.cfg.endpoint}/${id}`, { method: "PUT", body: JSON.stringify(doc) });
      await this.load();
    } catch (err) {
      vscode.window.showErrorMessage(String(err));
    }
  }

  private async saveYaml(id: string, yaml: string): Promise<void> {
    try {
      await apiFetch(`${this.cfg.endpoint}/${id}`, {
        method: "PUT",
        body: JSON.stringify({ yaml }),
      });
      this.editing = false;
      await this.load();
    } catch (err) {
      vscode.window.showErrorMessage(String(err));
    }
  }

  private async newDocument(): Promise<void> {
    const id = await vscode.window.showInputBox({
      prompt: `New ${this.cfg.noun} id (lowercase, dashes; becomes <id>.yml)`,
      validateInput: (v) =>
        /^[a-z0-9][a-z0-9-]*$/.test(v) ? undefined : "use lowercase letters, digits and dashes",
    });
    if (!id) return;
    const doc =
      this.cfg.endpoint === "/policies"
        ? { name: id, governs: "agent:run", enabled: false, limits: [] }
        : {
            name: id,
            description: "",
            steps: [{ kind: "modelCall", capability: "agent:run", policy: "agent-run" }],
          };
    try {
      await apiFetch(`${this.cfg.endpoint}/${id}`, {
        method: "PUT",
        body: JSON.stringify(doc),
      });
      await this.openDetail(id);
    } catch (err) {
      vscode.window.showErrorMessage(String(err));
    }
  }

  private renderList(): void {
    const items = this.list?.[this.cfg.listKey] ?? [];
    const problems = this.list?.problems ?? [];
    const row = (cells: string, id?: string): string => {
      const attrs = id ? ` class="clickable" data-action="open" data-id="${esc(id)}"` : "";
      return `<tr${attrs}>${cells}</tr>`;
    };
    const itemRows = items
      .map((item) => {
        const state =
          this.cfg.endpoint === "/policies"
            ? `${item.enabled ? "on" : "off"} · ${item.governs} · ${item.limits} limit${item.limits === 1 ? "" : "s"}${item.tiers ? ` · ${item.tiers} tier${item.tiers === 1 ? "" : "s"}` : ""}`
            : `${item.steps} step${item.steps === 1 ? "" : "s"}${item.description ? ` · ${item.description}` : ""}`;
        return row(
          `<td>${esc(item.name)}</td><td>${esc(state)}</td><td class="meta">${esc(item.id)}</td>`,
          item.id,
        );
      })
      .join("");
    const problemRows = problems
      .map((p) =>
        row(
          `<td class="danger">${esc(p.id)}</td><td class="danger">not used: ${esc(p.reason)}</td><td></td>`,
        ),
      )
      .join("");

    const body = `
      <div class="toolbar">
        <button data-action="refresh">↺ Refresh</button>
        <button data-action="new">+ New ${esc(this.cfg.noun)}</button>
      </div>
      <h2>${esc(this.cfg.title)} (${items.length + problems.length})</h2>
      ${this.list?.dir ? `<p class="meta">${esc(this.list.dir)} — the YAML files are the source of truth.</p>` : ""}
      ${
        itemRows || problemRows
          ? `<table>
              <thead><tr><th>${this.cfg.endpoint === "/policies" ? "Policy" : "Effector"}</th><th>State</th><th>Id</th></tr></thead>
              <tbody>${itemRows}${problemRows}</tbody>
            </table>`
          : `<p class="empty">No ${this.cfg.noun}s yet. Add one with + New, or write a file in the directory above.</p>`
      }
    `;
    this.renderPage(JSON.stringify(this.list), this.cfg.title, body);
  }

  private renderDetail(): void {
    const d = this.detail;
    if (!d) {
      this.renderList();
      return;
    }
    const doc = d.doc ?? {};
    const enabled = doc["enabled"] === true;
    const summary =
      this.cfg.endpoint === "/policies"
        ? `<p><strong>${esc(String(doc["name"] ?? d.id))}</strong> governs <code>${esc(String(doc["governs"] ?? "?"))}</code> — ${enabled ? "enabled" : "disabled"}</p>
           <p class="meta">${(doc["limits"] as unknown[] | undefined)?.length ?? 0} limit(s) · ${(doc["tiers"] as unknown[] | undefined)?.length ?? 0} tier(s) · updated ${d.updatedAt ? esc(stamp(d.updatedAt)) : "—"}</p>`
        : `<p><strong>${esc(String(doc["name"] ?? d.id))}</strong> — ${(doc["steps"] as unknown[] | undefined)?.length ?? 0} step(s)</p>
           <p class="meta">updated ${d.updatedAt ? esc(stamp(d.updatedAt)) : "—"}</p>`;

    const editor = this.editing
      ? `<h3>Edit YAML</h3>
         <textarea id="yaml-edit" rows="18" style="width:100%; font-family: var(--vscode-editor-font-family, monospace); font-size: 12px;">${esc(d.yaml)}</textarea>
         <div class="toolbar" style="margin-top:6px">
           <button data-action="saveYaml" data-id="${esc(d.id)}">Save</button>
           <button data-action="cancelEdit">Cancel</button>
         </div>`
      : `<h3>YAML</h3><pre class="yaml">${esc(d.yaml)}</pre>
         <div class="toolbar">
           <button data-action="editYaml">Edit YAML</button>
           <button data-action="openFile" data-id="${esc(d.id)}">Open file</button>
           ${
             this.cfg.endpoint === "/policies"
               ? `<span style="display:inline-flex;align-items:center;gap:6px">${toggleSwitch(enabled, "toggle", { id: d.id })} enabled</span>`
               : ""
           }
         </div>`;

    const body = `
      <div class="toolbar">
        <button data-action="back">← Back</button>
        <button data-action="refresh">↺ Refresh</button>
      </div>
      <h2>${esc(d.id)}</h2>
      ${summary}
      ${editor}
    `;
    this.renderPage(
      JSON.stringify({ d, editing: this.editing }),
      `${this.cfg.title} — ${d.id}`,
      body,
      "",
      this.editing ? SAVE_YAML_SCRIPT : "",
    );
  }

  private render(): void {
    if (this.isDisposed) return;
    if (this.loadError) {
      this.renderPage(
        `err:${this.loadError}`,
        this.cfg.title,
        `<p class="danger">Can't reach the mind server.</p><p class="sub">${esc(this.loadError)}</p>
         <button data-action="refresh">↺ Retry</button>`,
      );
      return;
    }
    if (this.detailId) this.renderDetail();
    else this.renderList();
  }
}

export class PoliciesPanel extends StorePanel {
  private static current: PoliciesPanel | undefined;

  private constructor() {
    super({
      viewType: "mind.policies",
      title: "Policies",
      endpoint: "/policies",
      listKey: "policies",
      noun: "policy",
    });
  }

  static show(): void {
    if (PoliciesPanel.current) {
      PoliciesPanel.current.reveal();
      return;
    }
    PoliciesPanel.current = new PoliciesPanel();
  }

  protected override onDispose(): void {
    PoliciesPanel.current = undefined;
  }
}

export class EffectorsPanel extends StorePanel {
  private static current: EffectorsPanel | undefined;

  private constructor() {
    super({
      viewType: "mind.effectors",
      title: "Effectors",
      endpoint: "/effectors",
      listKey: "effectors",
      noun: "effector",
    });
  }

  static show(): void {
    if (EffectorsPanel.current) {
      EffectorsPanel.current.reveal();
      return;
    }
    EffectorsPanel.current = new EffectorsPanel();
  }

  protected override onDispose(): void {
    EffectorsPanel.current = undefined;
  }
}
