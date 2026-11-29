import * as crypto from "node:crypto";
import * as vscode from "vscode";
import { esc } from "./escape-html.js";
import { liveEvents } from "./live-events.js";
import { matchesKind, RefreshGate } from "./live-events-core.js";
import { reportActivePanel } from "./nav-active.js";
import { SHELL_CSS } from "./webview-shell-css.js";
import { SHELL_SCRIPT } from "./webview-shell-js.js";

/**
 * Shared singleton-panel lifecycle for every mockup-section webview
 * (Queue, Signals, Directions, Learnings, Journal — Today/Analytics/Devices
 * already followed this shape before this file existed). One instance per
 * panel id; re-opening a section reveals the existing panel instead of
 * creating a second one.
 */
export abstract class SectionPanel {
  protected readonly panel: vscode.WebviewPanel;

  /**
   * True once the panel's webview is gone. An async load() can finish after
   * the panel closed; render() must check this before touching
   * `panel.webview`, whose getter throws "Webview is disposed".
   */
  protected isDisposed = false;

  private static readonly openPanels = new Set<SectionPanel>();
  private static lastShown: SectionPanel | undefined;

  /** The panel in front: the active one, else the one shown last. */
  static front(): SectionPanel | undefined {
    for (const p of SectionPanel.openPanels) if (p.panel.active) return p;
    return SectionPanel.lastShown;
  }

  /** Plays one demo director step on this panel's page (demo-director.ts). */
  demo(step: unknown): void {
    void this.panel.webview.postMessage({ type: "mind.demo", step });
  }

  private readonly followers: Array<() => void> = [];
  private readonly liveReloads: Array<() => void> = [];

  protected constructor(viewType: string, title: string) {
    this.panel = vscode.window.createWebviewPanel(viewType, title, vscode.ViewColumn.One, {
      enableScripts: true,
      retainContextWhenHidden: true,
    });
    SectionPanel.openPanels.add(this);
    SectionPanel.lastShown = this;
    this.panel.onDidChangeViewState?.(() => {
      if (this.panel.active) {
        SectionPanel.lastShown = this;
        reportActivePanel(this.panel.viewType);
      }
    });
    this.panel.onDidDispose(() => {
      this.isDisposed = true;
      SectionPanel.openPanels.delete(this);
      if (SectionPanel.lastShown === this) SectionPanel.lastShown = undefined;
      for (const stop of this.followers.splice(0)) stop();
      this.onDispose();
    });
    this.panel.webview.onDidReceiveMessage((msg: unknown) => {
      const command = (msg as { command?: unknown } | null)?.command;
      if (command === "mind.liveRefresh") {
        for (const reload of this.liveReloads) reload();
        return;
      }
      if (command === "mdClipboard") {
        void this.clipboardBridge(msg);
        return;
      }
      this.onMessage(msg);
    });
  }

  /**
   * Reload when the server records an event this panel shows. `kinds` are exact
   * kinds, prefixes ending in a dot (`signal.`), or `*`. A burst becomes one
   * reload; a hidden panel reloads once when it is shown (live-events.ts). The
   * page holds the reload while you are typing, selecting, or have a card open,
   * and offers "Updated · Refresh" instead.
   */
  protected followEvents(kinds: readonly string[], reload: () => void): void {
    // The page decides when to reload (see the shell script), so nothing you are
    // doing on it is redrawn away; it answers with `mind.liveRefresh`.
    this.liveReloads.push(reload);
    const gate = new RefreshGate(
      () => void this.panel.webview.postMessage({ type: "mind.changed" }),
      () => this.panel.visible,
    );
    const unsubscribe = liveEvents.subscribe((kind) => {
      if (matchesKind(kinds, kind)) gate.notify();
    });
    const view = this.panel.onDidChangeViewState?.(() => {
      if (this.panel.visible) gate.shown();
    });
    this.followers.push(() => {
      unsubscribe();
      gate.dispose();
      view?.dispose();
    });
  }

  reveal(): void {
    this.panel.reveal();
  }

  /**
   * Clipboard for the inline Markdown editor (monaco-field.ts). Monaco's own
   * copy/paste goes through `navigator.clipboard`, which a webview iframe
   * cannot always reach, so the page asks the extension host — which always
   * can — and the answer comes back as an `mdClipboard` message. Lives here
   * so every panel that uses the field gets it.
   */
  private async clipboardBridge(msg: unknown): Promise<void> {
    const m = msg as { op?: unknown; text?: unknown; requestId?: unknown };
    const done = (text?: string): void => {
      if (this.isDisposed) return;
      void this.panel.webview.postMessage({ type: "mdClipboard", requestId: m.requestId, text });
    };
    try {
      if (m.op === "paste") done(await vscode.env.clipboard.readText());
      else if (m.op === "copy" || m.op === "cut") {
        if (typeof m.text === "string") await vscode.env.clipboard.writeText(m.text);
        done();
      } else done();
    } catch {
      done();
    }
  }

  protected abstract onDispose(): void;
  protected abstract onMessage(msg: unknown): void;

  private lastSignature: string | undefined;

  /**
   * Renders the page only when `signature` — a cheap serialization of the data
   * it shows — differs from the last render. A live-event reload that returns
   * the same data then skips the DOM rebuild entirely, which is what made
   * switching back to a busy screen feel slow (ux-improvements spec).
   */
  protected renderPage(
    signature: string,
    title: string,
    body: string,
    extraStyle = "",
    extraScript = "",
    options: { heading?: boolean; localSource?: string | undefined } = {},
  ): void {
    if (signature === this.lastSignature) return;
    this.lastSignature = signature;
    this.panel.webview.html = this.shell(title, body, extraStyle, extraScript, options);
  }

  /**
   * Wraps body HTML in the shared CSP/style shell and returns a nonce for inline scripts.
   * `title` is plain text and is escaped. Pass `{ heading: false }` when the body
   * shows the title itself (an editable title), so it is not shown twice.
   */
  protected shell(
    title: string,
    bodyHtml: string,
    extraStyle = "",
    extraScript = "",
    options: { heading?: boolean; localSource?: string | undefined } = {},
  ): string {
    const nonce = crypto.randomBytes(16).toString("base64");
    // A page that loads files shipped inside the extension (the Monaco editor)
    // also allows the webview's own local-resource origin. Never a remote host.
    const local = options.localSource;
    const csp = local
      ? `default-src 'none'; script-src 'nonce-${nonce}' ${local}; style-src 'unsafe-inline' ${local}; font-src ${local}; worker-src blob:; media-src data:; frame-src 'self' data:; child-src 'self' data: blob:;`
      : `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; media-src data:; frame-src 'self' data:; child-src 'self' data:;`;
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <style>${SHELL_CSS}    ${extraStyle}
  </style>
</head>
<body>
  ${options.heading === false ? "" : `<h1>${esc(title)}</h1>`}
  ${bodyHtml}
<script nonce="${nonce}">${SHELL_SCRIPT}${extraScript}
</script>
</body>
</html>`;
  }
}

export { esc };

/** A toggle switch — posts `action` with the given data attributes on click or Enter/Space when focused. No separate label needed; pair it with text in the caller. */
export function toggleSwitch(on: boolean, action: string, data: Record<string, string>): string {
  const attrs = Object.entries(data)
    .map(([k, v]) => `data-${k}="${esc(v)}"`)
    .join(" ");
  return `<span class="switch ${on ? "on" : ""}" data-action="${esc(action)}" ${attrs} role="switch" aria-checked="${on}" tabindex="0">
    <span class="switch-track"></span><span class="switch-thumb"></span>
  </span>`;
}

/**
 * A short inline-editable value — click it to edit in place, commits on
 * Enter/blur, posts `editAction` with `value` plus the given data
 * attributes. For single-line values; use `openInEditorLink` for anything
 * long enough to want real syntax highlighting.
 */
export function editableField(
  value: string,
  editAction: string,
  data: Record<string, string>,
): string {
  const attrs = Object.entries(data)
    .map(([k, v]) => `data-${k}="${esc(v)}"`)
    .join(" ");
  return `<span class="editable" data-edit-action="${esc(editAction)}" ${attrs} tabindex="0">${esc(value)}<span class="editable-hint">✎</span></span>`;
}

/** A link that posts `action` — used to open a long/Markdown field as a real editor tab instead of a webview textarea. */
export function openInEditorLink(
  label: string,
  action: string,
  data: Record<string, string>,
): string {
  const attrs = Object.entries(data)
    .map(([k, v]) => `data-${k}="${esc(v)}"`)
    .join(" ");
  return `<a href="#" class="open-editor-link clickable" data-action="${esc(action)}" ${attrs}>${esc(label)}</a>`;
}
