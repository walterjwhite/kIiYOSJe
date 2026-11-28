import * as crypto from "node:crypto";
import * as vscode from "vscode";
import { liveEvents } from "./live-events.js";
import { matchesKind, RefreshGate } from "./live-events-core.js";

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
      if (this.panel.active) SectionPanel.lastShown = this;
    });
    this.panel.onDidDispose(() => {
      this.isDisposed = true;
      SectionPanel.openPanels.delete(this);
      if (SectionPanel.lastShown === this) SectionPanel.lastShown = undefined;
      for (const stop of this.followers.splice(0)) stop();
      this.onDispose();
    });
    this.panel.webview.onDidReceiveMessage((msg: unknown) => {
      if ((msg as { command?: unknown } | null)?.command === "mind.liveRefresh") {
        for (const reload of this.liveReloads) reload();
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

  protected abstract onDispose(): void;
  protected abstract onMessage(msg: unknown): void;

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
  <style>
    :root {
      /* Falls back to the theme's own accent-ish colors when a newer
         VS Code version doesn't define --vscode-charts-blue, so this
         still works across older editor versions. Button fills use
         fixed, higher-contrast shades rather than the raw chart colors:
         --vscode-charts-green/red are tuned for small chart swatches on
         the editor background, not for white text on top of a solid
         fill, and fail WCAG AA contrast there. */
      --mind-accent: var(--vscode-charts-blue, var(--vscode-focusBorder, #3b82f6));
      --mind-accent-fg: var(--vscode-button-foreground, #ffffff);
      --mind-green: var(--vscode-charts-green, var(--vscode-gitDecoration-addedResourceForeground, #3fb950));
      --mind-green-fill: #1a7f37;   /* WCAG AA for white text at this weight (GitHub's "Merged" green) */
      --mind-green-fill-hover: #146c2e;
      --mind-yellow: var(--vscode-charts-yellow, var(--vscode-editorWarning-foreground, #d29922));
      --mind-red: var(--vscode-charts-red, var(--vscode-errorForeground, #f85149));
      --mind-red-fill: #c0362c;     /* WCAG AA for white text; discard is also a real action, not a disabled-looking outline */
      --mind-red-fill-hover: #a52d24;
      --mind-purple: var(--vscode-charts-purple, #a371f7);
      --mind-row-alt: color-mix(in srgb, var(--vscode-editor-foreground) 4%, transparent);
      --mind-row-hover: color-mix(in srgb, var(--mind-accent) 14%, transparent);
      /* Shared shape and surface tokens, so every screen draws the same way. */
      --mind-border: var(--vscode-widget-border, color-mix(in srgb, var(--vscode-foreground) 22%, transparent));
      --mind-surface: color-mix(in srgb, var(--vscode-editor-foreground) 3%, var(--vscode-editor-background));
      --mind-radius: 8px;
      --mind-radius-sm: 4px;
      --mind-gutter: clamp(1em, 3vw, 2.4em);
    }

    * { box-sizing: border-box; }

    /* Screens use the whole panel. Only running text keeps a readable line
       length, so a wide window gets more columns and rows, not longer lines. */
    body {
      font-family: var(--vscode-font-family);
      padding: 1.4em var(--mind-gutter) 2.4em;
      max-width: none;
      margin: 0;
      line-height: 1.5;
    }
    p:not(.card):not(.empty) { max-width: 80ch; }

    h1 {
      font-size: 1.4em;
      font-weight: 600;
      margin: 0 0 0.9em;
      display: flex;
      align-items: center;
      gap: 0.55em;
      text-wrap: balance;
    }
    h1::before {
      content: "";
      display: inline-block;
      width: 4px;
      height: 1.1em;
      border-radius: 2px;
      background: linear-gradient(180deg, var(--mind-accent), var(--mind-purple));
      flex-shrink: 0;
    }

    h2 {
      position: relative;
      font-size: 1.02em;
      font-weight: 600;
      margin-top: 1.8em;
      margin-bottom: 0.7em;
      padding-bottom: 0.35em;
      border-bottom: 1px solid var(--mind-border);
      color: var(--vscode-foreground);
      text-wrap: balance;
    }
    h2::after {
      content: "";
      position: absolute;
      left: 0;
      bottom: -1px;
      width: 2.6em;
      height: 2px;
      border-radius: 1px;
      background: var(--mind-accent);
    }

    .sub, .meta { opacity: 0.72; font-size: 0.88em; }

    a { color: var(--mind-accent); }
    a:hover { text-decoration: underline; }
    code {
      background: var(--vscode-textCodeBlock-background);
      padding: 1px 5px;
      border-radius: 3px;
      font-family: var(--vscode-editor-font-family, monospace);
    }

    table {
      border-collapse: collapse;
      width: 100%;
      margin-bottom: 0.9em;
      border-radius: var(--mind-radius);
      overflow: hidden;
      border: 1px solid var(--mind-border);
    }
    th, td {
      text-align: left;
      padding: 8px 12px;
      vertical-align: top;
      border-bottom: 1px solid var(--mind-border);
      font-variant-numeric: tabular-nums;
    }
    tr:last-child > td { border-bottom: 0; }
    /* A label beside its value (a key/value row) is quiet; a header row of a
       data table keeps the accent rule. */
    tr:has(> td) > th {
      text-transform: none;
      letter-spacing: 0;
      font-size: 0.88em;
      font-weight: 600;
      opacity: 0.85;
      background: var(--mind-row-alt);
      border-bottom: 1px solid var(--mind-border);
    }
    tr:last-child > th:not(:only-child) { border-bottom: 0; }
    th {
      opacity: 0.85;
      text-transform: uppercase;
      font-size: 0.72em;
      letter-spacing: 0.4px;
      background: color-mix(in srgb, var(--mind-accent) 9%, var(--mind-row-alt));
      border-bottom: 2px solid var(--mind-accent);
    }
    tbody tr:nth-child(even) { background: var(--mind-row-alt); }
    tbody tr {
      transition: background-color 120ms ease, box-shadow 120ms ease;
    }
    /* Every table row is interactive-looking on hover, even when it isn't
       clickable, so hovering a plain data row doesn't look inert next to
       one that is. Rows that are genuinely clickable get the stronger
       accent treatment below. */
    tbody tr:hover {
      background: var(--mind-row-alt);
    }
    tbody tr.clickable, .clickable { cursor: pointer; }
    tbody tr.clickable:hover, .clickable:hover {
      background: var(--mind-row-hover) !important;
      box-shadow: inset 3px 0 0 var(--mind-accent);
    }
    tbody tr.clickable:focus-visible, .clickable:focus-visible {
      outline: 2px solid var(--vscode-focusBorder, var(--mind-accent));
      outline-offset: -2px;
    }
    /* Individual cells inside a clickable row still read as part of one
       target, but a cell that carries its own data-action (e.g. the
       Directions "Signals handled" drill-down cell) gets its own
       highlight so it's clear that specific cell, not the whole row, is
       the thing to click. */
    td.clickable:hover {
      background: var(--mind-row-hover);
      box-shadow: inset 0 0 0 1px var(--mind-accent);
    }

    button {
      cursor: pointer;
      padding: 5px 12px;
      min-height: 28px;
      font-size: 0.9em;
      font-weight: 500;
      border: 1px solid var(--vscode-button-border, transparent);
      border-radius: var(--mind-radius-sm);
      background: var(--vscode-button-secondaryBackground, var(--vscode-button-background));
      color: var(--vscode-button-secondaryForeground, var(--vscode-button-foreground));
      transition: background-color 120ms ease, transform 80ms ease, box-shadow 120ms ease;
    }
    button:hover:not(:disabled) {
      background: var(--vscode-button-secondaryHoverBackground, var(--mind-accent));
      box-shadow: 0 1px 4px color-mix(in srgb, var(--mind-accent) 35%, transparent);
    }
    button:active:not(:disabled) { transform: translateY(1px); }
    button:disabled { opacity: 0.45; cursor: not-allowed; }
    button:focus-visible {
      outline: 2px solid var(--vscode-focusBorder, var(--mind-accent));
      outline-offset: 2px;
    }

    /* Approve/accept: a solid fill dark enough that white text clears WCAG
       AA contrast (the raw --vscode-charts-green chart color does not). */
    button[data-action="approve"], button[data-action="accept"] {
      background: var(--mind-green-fill);
      color: #ffffff;
      border-color: transparent;
    }
    button[data-action="approve"]:hover:not(:disabled), button[data-action="accept"]:hover:not(:disabled) {
      background: var(--mind-green-fill-hover);
      box-shadow: 0 1px 4px color-mix(in srgb, var(--mind-green-fill) 45%, transparent);
    }

    /* Discard/reject/undo: a real action, not a disabled-looking ghost
       button — a solid fill at the same weight as approve, distinguished
       by color rather than by one being filled and the other outlined. */
    button[data-action="discard"], button[data-action="reject"], button[data-action="undo"] {
      background: var(--mind-red-fill);
      color: #ffffff;
      border-color: transparent;
    }
    button[data-action="discard"]:hover:not(:disabled), button[data-action="reject"]:hover:not(:disabled), button[data-action="undo"]:hover:not(:disabled) {
      background: var(--mind-red-fill-hover);
      box-shadow: 0 1px 4px color-mix(in srgb, var(--mind-red-fill) 45%, transparent);
    }

    .toolbar {
      display: flex;
      gap: 8px;
      align-items: center;
      flex-wrap: wrap;
      margin-bottom: 1em;
    }

    .empty {
      opacity: 0.65;
      font-style: italic;
      padding: 0.9em 1em;
      background: var(--mind-row-alt);
      border-radius: var(--mind-radius);
      border-left: 3px solid var(--mind-border);
    }

    .badge {
      display: inline-block;
      padding: 2px 9px;
      border-radius: 10px;
      font-size: 0.76em;
      font-weight: 600;
      background: color-mix(in srgb, var(--mind-accent) 22%, var(--vscode-badge-background));
      color: var(--vscode-foreground);
    }
    /* Meaning by colour and by the words in the badge, never by colour alone. */
    .badge.ok { background: color-mix(in srgb, var(--mind-green) 26%, transparent); }
    .badge.warn { background: color-mix(in srgb, var(--mind-yellow) 30%, transparent); }
    .badge.bad { background: color-mix(in srgb, var(--mind-red) 28%, transparent); }
    .badge.info { background: color-mix(in srgb, var(--mind-purple) 26%, transparent); }

    .card {
      border: 1px solid var(--mind-border);
      border-left: 3px solid var(--mind-accent);
      border-radius: var(--mind-radius);
      padding: 12px 16px;
      margin-bottom: 10px;
      background: var(--mind-surface);
      transition: box-shadow 150ms ease, border-color 150ms ease;
    }
    .card:hover {
      box-shadow: 0 2px 10px color-mix(in srgb, var(--mind-accent) 20%, transparent);
      border-left-color: var(--mind-accent);
    }
    .insight-card {
      border-left-color: var(--mind-purple);
      background: color-mix(in srgb, var(--mind-purple) 6%, var(--vscode-editor-background));
    }

    .notice {
      background: color-mix(in srgb, var(--mind-accent) 12%, var(--vscode-editor-background));
      border: 1px solid var(--mind-accent);
      border-radius: var(--mind-radius);
      padding: 10px 14px;
      margin-bottom: 1.2em;
      font-size: 0.95em;
    }

    .danger { color: var(--mind-red); font-weight: 500; }

    /* Form controls follow the editor theme; the browser default is a light box. */
    body.vscode-dark { color-scheme: dark; }
    body.vscode-light { color-scheme: light; }
    input[type="text"], input[type="number"], input:not([type]), select, textarea {
      color: var(--vscode-input-foreground);
      background: var(--vscode-input-background);
      border: 1px solid var(--vscode-input-border, var(--mind-border));
      border-radius: var(--mind-radius-sm);
      padding: 5px 8px;
      font: inherit;
      min-width: 0;
    }
    input::placeholder, textarea::placeholder { color: var(--vscode-input-placeholderForeground); }
    input:focus, select:focus, textarea:focus { outline: 1px solid var(--vscode-focusBorder, var(--mind-accent)); outline-offset: -1px; }
    select option { background: var(--vscode-dropdown-background, var(--vscode-input-background)); color: var(--vscode-dropdown-foreground, var(--vscode-input-foreground)); }
    [hidden] { display: none !important; }

    /* JSON syntax highlighting (see json-html.ts) */
    .json { font-family: var(--vscode-editor-font-family, monospace); font-size: 0.92em; white-space: pre-wrap; word-break: break-word; }
    summary.json { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 60ch; cursor: pointer; }
    pre.json { margin: 6px 0; padding: 8px 10px; background: var(--mind-row-alt); border-radius: 4px; overflow-x: auto; }
    .j-key { color: var(--vscode-symbolIcon-propertyForeground, var(--mind-accent)); }
    .j-str { color: var(--vscode-debugTokenExpression-string, var(--mind-green)); }
    .j-num { color: var(--vscode-debugTokenExpression-number, var(--mind-yellow)); }
    .j-bool { color: var(--vscode-debugTokenExpression-boolean, var(--mind-purple)); }
    .j-null { color: var(--mind-red); font-style: italic; }
    .j-punct { opacity: 0.6; }

    /* Sortable tables: add class="sortable" and <th data-sort="text|num">; a cell's data-sort-value overrides its text. */
    table.sortable th[data-sort] { cursor: pointer; user-select: none; }
    table.sortable th[data-sort]:hover { opacity: 1; }
    table.sortable th[data-sort]::after { content: " \\2195"; opacity: 0.35; }
    table.sortable th[aria-sort="ascending"]::after { content: " \\25B2"; opacity: 1; }
    table.sortable th[aria-sort="descending"]::after { content: " \\25BC"; opacity: 1; }

    .bar-row {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 7px 10px;
      cursor: pointer;
      border-bottom: 1px solid var(--vscode-widget-border);
      border-radius: 4px;
      transition: background-color 120ms ease;
    }
    .bar-row:nth-child(even) { background: var(--mind-row-alt); }
    .bar-row:hover {
      background: var(--mind-row-hover) !important;
      box-shadow: inset 3px 0 0 var(--mind-accent);
    }
    .bar-label { opacity: 0.9; flex: 0 0 140px; }
    .bar-track {
      flex: 1;
      height: 8px;
      border-radius: 4px;
      background: var(--mind-row-alt);
      overflow: hidden;
    }
    .bar-fill {
      height: 100%;
      background: linear-gradient(90deg, var(--mind-accent), var(--mind-purple));
      border-radius: 4px;
      transition: width 200ms ease;
    }
    .bar-value { font-weight: 600; flex: 0 0 auto; min-width: 2.2em; text-align: right; }

    .pairing-panel {
      border: 1px dashed var(--vscode-widget-border);
      border-radius: 6px;
      padding: 14px 16px;
      margin-top: 0.5em;
      opacity: 0.85;
    }
    .pairing-code {
      font-family: var(--vscode-editor-font-family, monospace);
      font-size: 22px;
      font-weight: 600;
      letter-spacing: 4px;
      text-align: center;
      padding: 10px 0;
      background: var(--vscode-textCodeBlock-background);
      border-radius: 4px;
      margin-bottom: 10px;
      color: var(--mind-accent);
    }

    /* A signal's original HTML body, rendered natively in a maximally
       sandboxed iframe (sandbox="" — no scripts, no same-origin, no
       navigation) since mail HTML is untrusted content. */
    .html-body-frame {
      width: 100%;
      min-height: 320px;
      border: 1px solid var(--vscode-widget-border);
      border-radius: 6px;
      background: #ffffff;
      margin-bottom: 0.9em;
    }

    /* Toggle switch — replaces a separate "Toggle" button. */
    .switch {
      position: relative;
      display: inline-block;
      width: 36px;
      height: 20px;
      cursor: pointer;
      vertical-align: middle;
    }
    .switch:hover .switch-track {
      box-shadow: 0 0 0 2px color-mix(in srgb, var(--mind-accent) 30%, transparent);
    }
    .switch:focus-visible {
      outline: 2px solid var(--vscode-focusBorder, var(--mind-accent));
      outline-offset: 2px;
      border-radius: 10px;
    }
    .switch-track {
      position: absolute;
      inset: 0;
      border-radius: 10px;
      background: var(--vscode-widget-border);
      transition: background-color 150ms ease;
    }
    .switch.on .switch-track { background: var(--mind-green); }
    .switch-thumb {
      position: absolute;
      top: 2px;
      left: 2px;
      width: 16px;
      height: 16px;
      border-radius: 50%;
      background: var(--vscode-editor-background);
      transition: left 150ms ease;
      box-shadow: 0 1px 2px rgba(0,0,0,0.3);
    }
    .switch.on .switch-thumb { left: 18px; }

    /* Inline-editable field — click the value to edit in place, no
       separate Edit button. Enter or blur commits; Escape cancels. */
    .editable {
      display: inline-block;
      min-width: 2em;
      padding: 2px 6px;
      border-radius: 4px;
      border: 1px solid transparent;
      cursor: text;
      transition: border-color 120ms ease, background-color 120ms ease;
    }
    .editable:hover {
      border-color: var(--mind-accent);
      background: var(--mind-row-alt);
    }
    .editable[contenteditable="true"] {
      border-color: var(--mind-accent);
      background: var(--vscode-input-background);
      outline: none;
      cursor: text;
    }
    .editable-hint {
      font-size: 0.75em;
      opacity: 0.55;
      margin-left: 6px;
    }
    .editable:hover .editable-hint { opacity: 0.8; }

    /* "Open in editor" link for long/Markdown fields — real syntax
       highlighting comes from opening an actual text editor tab, not a
       webview textarea. */
    .open-editor-link {
      font-size: 0.85em;
      margin-left: 8px;
    }

    /* Respect the operator's system settings: no motion when asked, and real
       borders where the system forces its own colours. */
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after {
        transition-duration: 0.01ms !important;
        animation-duration: 0.01ms !important;
        scroll-behavior: auto !important;
      }
    }
    @media (forced-colors: active) {
      .card, .badge, button, table, th, td, .notice { border: 1px solid CanvasText; }
      h2::after, h1::before { background: Highlight; }
    }

    @media (max-width: 640px) {
      body { padding: 1em 1em 2em; }
      .bar-label { flex-basis: 90px; font-size: 0.85em; }
      th, td { padding: 5px 6px; font-size: 0.85em; }
      .toolbar { gap: 6px; }
    }

    ${extraStyle}
  </style>
</head>
<body>
  ${options.heading === false ? "" : `<h1>${esc(title)}</h1>`}
  ${bodyHtml}
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  function post(msg) { vscode.postMessage(msg); }

  // Live refresh (live-events.ts): the extension says something changed; the page
  // refreshes only when you are not in the middle of something here, so typing,
  // a selection, or an open card is never wiped. Otherwise it offers a link.
  (function () {
    var pending = false;
    function busy() {
      var a = document.activeElement;
      if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable)) return true;
      var sel = window.getSelection && window.getSelection();
      if (sel && String(sel).length > 0) return true;
      return !!document.querySelector('.queue-item.selected, .queue-item.open, .editing');
    }
    function offer() {
      if (document.getElementById('mind-live-bar')) return;
      var bar = document.createElement('div');
      bar.id = 'mind-live-bar';
      bar.setAttribute('role', 'status');
      bar.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:9;padding:4px 10px;border-radius:6px;border:1px solid var(--mind-accent);background:var(--vscode-editor-background);';
      var b = document.createElement('button');
      b.textContent = 'Updated · Refresh';
      b.addEventListener('click', function () { refresh(); });
      bar.appendChild(b);
      document.body.appendChild(bar);
    }
    function refresh() {
      pending = false;
      var bar = document.getElementById('mind-live-bar');
      if (bar) bar.remove();
      vscode.postMessage({ command: 'mind.liveRefresh' });
    }
    function tryRefresh() { if (!pending) return; if (busy()) offer(); else refresh(); }
    window.addEventListener('message', function (ev) {
      if (ev.data && ev.data.type === 'mind.changed') { pending = true; tryRefresh(); }
    });
    // When you finish (leave a field, clear a selection), catch up.
    document.addEventListener('focusout', function () { setTimeout(tryRefresh, 300); }, true);
    document.addEventListener('selectionchange', function () { if (pending) setTimeout(tryRefresh, 300); });
  })();

  // Demo director (demo-director.ts): a drawn cursor glides to an element,
  // highlights it, and performs the real click or drag through the page's own
  // handlers, so the recording shows how each control works. Never clicks
  // anything that approves or sends.
  (function () {
    var cursor = null, pos = { x: window.innerWidth - 60, y: window.innerHeight - 60 };
    var GLIDE_MS = 650;
    function ensureCursor() {
      if (cursor) return;
      var style = document.createElement('style');
      style.textContent =
        '#mind-demo-cursor{position:fixed;left:0;top:0;width:28px;height:28px;z-index:2147483646;pointer-events:none;transform:translate(-4px,-2px);}' +
        '#mind-demo-cursor .halo{position:absolute;left:-14px;top:-14px;width:40px;height:40px;border-radius:50%;background:color-mix(in srgb,var(--mind-accent) 28%,transparent);transition:transform .15s;}' +
        '#mind-demo-cursor.down .halo{transform:scale(.7);background:color-mix(in srgb,var(--mind-accent) 45%,transparent);}' +
        '.mind-demo-ring{position:fixed;z-index:2147483645;pointer-events:none;border:3px solid var(--mind-accent);border-radius:8px;animation:mind-demo-pulse 1s ease-in-out infinite;}' +
        '@keyframes mind-demo-pulse{0%,100%{box-shadow:0 0 0 0 color-mix(in srgb,var(--mind-accent) 55%,transparent);}50%{box-shadow:0 0 0 8px transparent;}}' +
        '.mind-demo-ghost{position:fixed;z-index:2147483644;pointer-events:none;opacity:.85;box-shadow:0 6px 18px rgba(0,0,0,.35);}' +
        '.mind-demo-hover{filter:brightness(1.18);outline:2px solid var(--mind-accent);outline-offset:2px;}';
      document.head.appendChild(style);
      cursor = document.createElement('div');
      cursor.id = 'mind-demo-cursor';
      var halo = document.createElement('div');
      halo.className = 'halo';
      cursor.appendChild(halo);
      var svgNs = 'http://www.w3.org/2000/svg';
      var svg = document.createElementNS(svgNs, 'svg');
      svg.setAttribute('width', '22'); svg.setAttribute('height', '28'); svg.setAttribute('viewBox', '0 0 22 28');
      var arrow = document.createElementNS(svgNs, 'path');
      arrow.setAttribute('d', 'M1 1 L1 22 L7 16 L11 26 L15 24 L11 15 L19 15 Z');
      arrow.setAttribute('fill', '#ffffff'); arrow.setAttribute('stroke', '#111111'); arrow.setAttribute('stroke-width', '1.5');
      svg.appendChild(arrow);
      svg.style.position = 'absolute';
      cursor.appendChild(svg);
      document.body.appendChild(cursor);
      place(pos, 0);
    }
    function place(p, ms) {
      cursor.style.transition = ms ? ('left ' + ms + 'ms cubic-bezier(.3,.7,.2,1), top ' + ms + 'ms cubic-bezier(.3,.7,.2,1)') : 'none';
      cursor.style.left = p.x + 'px';
      cursor.style.top = p.y + 'px';
      pos = p;
    }
    function visible(el) { var r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; }
    function find(t) {
      if (!t || !t.selector) return null;
      var els;
      try { els = Array.prototype.slice.call(document.querySelectorAll(t.selector)); } catch (e) { return null; }
      els = els.filter(visible);
      if (t.text) els = els.filter(function (e) { return (e.textContent || '').indexOf(t.text) >= 0; });
      return els[t.nth || 0] || null;
    }
    function spot(el) {
      var r = el.getBoundingClientRect();
      return { x: Math.round(r.left + Math.min(r.width / 2, 60)), y: Math.round(r.top + r.height / 2) };
    }
    function bring(el, then) {
      var r = el.getBoundingClientRect();
      if (r.top < 0 || r.bottom > window.innerHeight) {
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        setTimeout(then, 450);
      } else then();
    }
    function ring(el, ms) {
      var r = el.getBoundingClientRect();
      var d = document.createElement('div');
      d.className = 'mind-demo-ring';
      d.style.left = (r.left - 4) + 'px'; d.style.top = (r.top - 4) + 'px';
      d.style.width = (r.width + 8) + 'px'; d.style.height = (r.height + 8) + 'px';
      document.body.appendChild(d);
      setTimeout(function () { d.remove(); }, ms);
    }
    function forbidden(el) {
      var a = (el.getAttribute('data-action') || '') + ' ' + (el.getAttribute('data-act') || '');
      return /approve|send/i.test(a);
    }
    function press(then) {
      cursor.classList.add('down');
      setTimeout(function () { cursor.classList.remove('down'); if (then) then(); }, 170);
    }
    function drag(from, to) {
      var dt = new DataTransfer();
      bring(from, function () {
        place(spot(from), GLIDE_MS);
        setTimeout(function () {
          cursor.classList.add('down');
          var r = from.getBoundingClientRect();
          var ghost = from.cloneNode(true);
          ghost.className += ' mind-demo-ghost';
          ghost.style.width = r.width + 'px';
          ghost.style.left = r.left + 'px'; ghost.style.top = r.top + 'px';
          ghost.style.transition = 'left 1100ms cubic-bezier(.3,.7,.2,1), top 1100ms cubic-bezier(.3,.7,.2,1)';
          document.body.appendChild(ghost);
          from.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
          var end = spot(to);
          setTimeout(function () {
            place(end, 1100);
            ghost.style.left = (end.x - 20) + 'px'; ghost.style.top = (end.y - 14) + 'px';
            to.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }));
          }, 60);
          setTimeout(function () {
            to.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: end.x, clientY: end.y }));
          }, 700);
          setTimeout(function () {
            to.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: end.x, clientY: end.y }));
            from.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dt }));
            ghost.remove();
            cursor.classList.remove('down');
          }, 1300);
        }, GLIDE_MS + 120);
      });
    }
    window.addEventListener('message', function (ev) {
      var m = ev.data;
      if (!m || m.type !== 'mind.demo' || !m.step) return;
      var s = m.step;
      ensureCursor();
      if (s.do === 'drag') {
        var from = find(s.from), to = find(s.to);
        if (from && to) drag(from, to);
        return;
      }
      var el = find(s.target);
      if (!el) return;
      var ms = Math.round((s.seconds || 1.6) * 1000);
      bring(el, function () {
        if (s.do === 'scroll') return;
        place(spot(el), GLIDE_MS);
        setTimeout(function () {
          if (s.do === 'highlight') ring(el, ms);
          else if (s.do === 'hover') {
            el.classList.add('mind-demo-hover');
            el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
            setTimeout(function () { el.classList.remove('mind-demo-hover'); }, ms);
          } else if (s.do === 'click') {
            if (forbidden(el)) { ring(el, ms); return; }
            ring(el, 500);
            press(function () { el.click(); });
          }
        }, GLIDE_MS);
      });
    });
  })();

  // Keyboard accessibility: every clickable row/link gets a tab stop and
  // responds to Enter, without every panel template having to add
  // tabindex by hand.
  function makeClickablesFocusable() {
    document.querySelectorAll('.clickable, tr.clickable').forEach(function(el) {
      if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '0');
    });
  }
  makeClickablesFocusable();
  new MutationObserver(makeClickablesFocusable).observe(document.body, { childList: true, subtree: true });

  document.addEventListener('keydown', function(e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const el = e.target.closest('.clickable, tr.clickable');
    if (!el || el.isContentEditable) return;
    if (el.tagName === 'BUTTON' || el.tagName === 'A') return; // native activation already handles these
    e.preventDefault();
    el.click();
  });

  document.addEventListener('click', function(e) {
    const switchEl = e.target.closest('.switch');
    if (switchEl && !e.target.closest('.editable')) {
      const action = switchEl.getAttribute('data-action');
      if (action) {
        const msg = { command: action };
        for (const attr of switchEl.attributes) {
          if (attr.name.startsWith('data-') && attr.name !== 'data-action') {
            msg[attr.name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = attr.value;
          }
        }
        post(msg);
      }
      return;
    }
    const el = e.target.closest('[data-action]');
    if (!el || el.classList.contains('editable')) return;
    const action = el.getAttribute('data-action');
    const msg = { command: action };
    for (const attr of el.attributes) {
      if (attr.name.startsWith('data-') && attr.name !== 'data-action' && attr.name !== 'data-value-from') {
        msg[attr.name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = attr.value;
      }
    }
    const valueFromSelector = el.getAttribute('data-value-from');
    if (valueFromSelector) {
      const sourceEl = document.querySelector(valueFromSelector);
      if (sourceEl) {
        msg.text = sourceEl.value;
        sourceEl.value = '';
      }
    }
    post(msg);
  });

  // Inline-editable fields: click to focus and edit in place. Enter or
  // losing focus commits; Escape reverts to the last-known value.
  document.addEventListener('click', function(e) {
    const el = e.target.closest('.editable[data-edit-action]');
    if (!el || el.getAttribute('contenteditable') === 'true') return;
    beginEdit(el);
  });

  function beginEdit(el) {
    el.dataset.originalText = el.textContent;
    el.setAttribute('contenteditable', 'true');
    el.focus();
    document.execCommand('selectAll', false, null);
  }

  function commitEdit(el) {
    el.removeAttribute('contenteditable');
    const action = el.getAttribute('data-edit-action');
    const value = el.textContent.trim();
    if (value === el.dataset.originalText) return;
    const msg = { command: action, value };
    for (const attr of el.attributes) {
      if (attr.name.startsWith('data-') && attr.name !== 'data-edit-action' && attr.name !== 'data-original-text') {
        msg[attr.name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = attr.value;
      }
    }
    post(msg);
  }

  document.addEventListener('focusout', function(e) {
    const el = e.target.closest('.editable[contenteditable="true"]');
    if (el) commitEdit(el);
  });
  document.addEventListener('keydown', function(e) {
    const el = e.target.closest('.editable[contenteditable="true"]');
    if (el) {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        el.blur();
      } else if (e.key === 'Escape') {
        el.textContent = el.dataset.originalText;
        el.blur();
      }
      return;
    }
    const switchEl = e.target.closest('.switch');
    if (switchEl && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      switchEl.click();
    }
  });
  document.addEventListener('click', function(e) {
    var th = e.target.closest('table.sortable th[data-sort]');
    if (!th) return;
    var table = th.closest('table');
    var body = table.tBodies[0];
    var col = Array.prototype.indexOf.call(th.parentNode.children, th);
    var asc = th.getAttribute('aria-sort') !== 'ascending';
    var numeric = th.getAttribute('data-sort') === 'num';
    function key(row) {
      var cell = row.children[col];
      var v = cell.hasAttribute('data-sort-value') ? cell.getAttribute('data-sort-value') : cell.textContent.trim();
      return numeric ? (parseFloat(v) || 0) : v.toLowerCase();
    }
    var rows = Array.prototype.slice.call(body.rows).map(function(r, i) { return { r: r, k: key(r), i: i }; });
    rows.sort(function(a, b) {
      var c = a.k < b.k ? -1 : a.k > b.k ? 1 : 0;
      return (asc ? c : -c) || a.i - b.i;
    });
    rows.forEach(function(x) { body.appendChild(x.r); });
    Array.prototype.forEach.call(th.parentNode.children, function(h) { h.removeAttribute('aria-sort'); });
    th.setAttribute('aria-sort', asc ? 'ascending' : 'descending');
  });
${extraScript}
</script>
</body>
</html>`;
  }
}

export function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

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
