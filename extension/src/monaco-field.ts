import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { esc } from "./webview-base.js";

/**
 * An inline Markdown editor for a webview, using the Monaco editor bundled by
 * `scripts/build-monaco.mjs` into `dist/monaco`. The page loads those files from
 * the extension folder; nothing is fetched from the network. When the bundle is
 * missing (a build without it), the field is a plain textarea with the same
 * Save and Revert buttons, so editing still works.
 *
 * The page posts `descriptionDraft` (debounced) while the text differs from the
 * saved text, and `saveDescription` on Save or Ctrl/Cmd+S. The panel keeps the
 * draft, so a refresh of the page does not lose unsaved typing.
 */

/** Where the bundle is, as a webview URI base and the origin the CSP must allow. */
export interface MonacoBundle {
  readonly base: string;
  readonly source: string;
}

/** The bundle for `webview`, or undefined when it was not built or cannot be served. */
export function monacoBundle(webview: vscode.Webview): MonacoBundle | undefined {
  const dir = path.join(__dirname, "monaco");
  if (!fs.existsSync(path.join(dir, "editor.js"))) return undefined;
  if (typeof webview.asWebviewUri !== "function" || !vscode.Uri?.file) return undefined;
  const uri = vscode.Uri.file(dir);
  // Serve only this folder to the page.
  webview.options = { ...webview.options, localResourceRoots: [uri] };
  return { base: webview.asWebviewUri(uri).toString(), source: webview.cspSource };
}

export const MARKDOWN_FIELD_STYLE = `
  .md-editor { height: 320px; min-height: 120px; resize: vertical; overflow: hidden; border: 1px solid var(--vscode-widget-border); border-radius: 4px; }
  .md-plain { width: 100%; height: 320px; font-family: var(--vscode-editor-font-family, monospace); resize: vertical; }
  .md-state { opacity: 0.7; font-size: 0.9em; }
`;

/**
 * The editor markup. `text` is the current text (the draft, if there is one);
 * `saved` is what the server has. Both are escaped. A leading newline after
 * `<textarea>` is dropped by the HTML parser, so one is written first to keep
 * a text that itself starts with a newline.
 */
export function markdownField(
  id: string,
  text: string,
  saved: string,
  bundle: MonacoBundle | undefined,
): string {
  return `<div class="md-field" data-md-field="${esc(id)}"${bundle ? ` data-base="${esc(bundle.base)}"` : ""}>
    <textarea class="md-plain" data-md-text aria-label="Description, Markdown">
${esc(text)}</textarea>
    <textarea data-md-saved hidden>
${esc(saved)}</textarea>
    <div class="md-editor" data-md-editor hidden></div>
    <div class="toolbar" style="margin-top: 6px;">
      <button data-md-save disabled title="Save the description (Ctrl+S or Cmd+S in the editor)">Save</button>
      <button data-md-revert disabled title="Discard your unsaved changes">Revert</button>
      <span class="md-state" data-md-state role="status">Markdown. Saved.</span>
    </div>
  </div>`;
}

export const MARKDOWN_FIELD_SCRIPT = `
(function () {
  var field = document.querySelector('[data-md-field]');
  if (!field) return;
  var plain = field.querySelector('[data-md-text]');
  var savedBox = field.querySelector('[data-md-saved]');
  var host = field.querySelector('[data-md-editor]');
  var saveBtn = field.querySelector('[data-md-save]');
  var revertBtn = field.querySelector('[data-md-revert]');
  var state = field.querySelector('[data-md-state]');
  var saved = savedBox.value;
  var editor = null;
  var timer = null;

  function get() { return editor ? editor.getValue() : plain.value; }
  function set(v) { if (editor) editor.setValue(v); else plain.value = v; }
  function dirty() { return get() !== saved; }
  function sync() {
    var d = dirty();
    saveBtn.disabled = !d;
    revertBtn.disabled = !d;
    state.textContent = d ? 'Markdown. Unsaved changes.' : 'Markdown. Saved.';
  }
  function changed() {
    sync();
    clearTimeout(timer);
    timer = setTimeout(function () { post({ command: 'descriptionDraft', text: get() }); }, 400);
  }
  function save() { if (dirty()) post({ command: 'saveDescription', text: get() }); }

  saveBtn.addEventListener('click', save);
  revertBtn.addEventListener('click', function () { set(saved); changed(); });
  plain.addEventListener('input', changed);
  plain.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); save(); }
  });
  sync();

  var base = field.getAttribute('data-base');
  if (!base) return;
  // Monaco reaches the clipboard through navigator.clipboard for every path —
  // keyboard, context menu, commands — and a webview iframe cannot always use
  // the real one, so the property is replaced before the editor loads and its
  // calls are routed through the same 'mdClipboard' bridge. clipPending holds
  // either a keydown operation ('paste', 'copy', or a cut Range) or a { resolve }
  // for a shim promise.
  var clipSeq = 0;
  var clipPending = {};
  function clipAsk(op, text) {
    return new Promise(function (resolve) {
      var id = ++clipSeq;
      clipPending[id] = { resolve: resolve };
      post({ command: 'mdClipboard', op: op, text: text, requestId: id });
    });
  }
  try {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: function (t) { return clipAsk('copy', String(t)).then(function () {}); },
        readText: function () { return clipAsk('paste').then(function (t) { return typeof t === 'string' ? t : ''; }); }
      }
    });
  } catch (e) { /* keep the real clipboard if it cannot be replaced */ }
  function start() {
    var m = globalThis.mindMonaco;
    if (!m) return;
    var cls = document.body.classList;
    var theme = cls.contains('vscode-high-contrast-light') ? 'hc-light'
      : cls.contains('vscode-high-contrast') ? 'hc-black'
      : cls.contains('vscode-light') ? 'vs' : 'vs-dark';
    var current = plain.value;
    editor = m.editor.create(host, {
      value: current,
      language: 'markdown',
      theme: theme,
      automaticLayout: true,
      wordWrap: 'on',
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      lineNumbers: 'off',
      renderLineHighlight: 'none',
      ariaLabel: 'Description, Markdown'
    });
    editor.onDidChangeModelContent(changed);
    editor.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.KeyS, save);
    // Copy, cut and paste go through the extension host: a webview iframe
    // cannot always reach navigator.clipboard, so the page asks and the
    // host answers with an 'mdClipboard' message. The listener sits on the
    // editor's container in the capture phase, ahead of Monaco's own
    // clipboard handling, which is the part that fails here. The
    // navigator.clipboard shim above covers the context menu and commands.
    host.addEventListener('keydown', function (e) {
      var op = null;
      var k = e.key.toLowerCase();
      if (e.ctrlKey || e.metaKey) {
        if (!e.altKey && k === 'c') op = 'copy';
        else if (!e.altKey && k === 'x') op = 'cut';
        else if (!e.altKey && k === 'v') op = 'paste';
        else if (e.key === 'Insert' && !e.shiftKey) op = 'copy';
      } else if (e.key === 'Insert' && e.shiftKey) op = 'paste';
      if (!op) return;
      e.preventDefault();
      e.stopPropagation();
      if (op === 'paste') {
        clipPending[++clipSeq] = 'paste';
        post({ command: 'mdClipboard', op: 'paste', requestId: clipSeq });
        return;
      }
      var sel = editor.getSelection();
      if (!sel || sel.isEmpty()) return;
      var model = editor.getModel();
      clipPending[++clipSeq] = op === 'cut' ? sel : 'copy';
      post({ command: 'mdClipboard', op: op, text: model ? model.getValueInRange(sel) : '', requestId: clipSeq });
    }, true);
    window.addEventListener('message', function (ev) {
      var d = ev.data;
      if (!d || d.type !== 'mdClipboard') return;
      var p = clipPending[d.requestId];
      delete clipPending[d.requestId];
      if (p && typeof p.resolve === 'function') { p.resolve(d.text); return; }
      if (p === 'paste') {
        editor.pushUndoStop();
        editor.executeEdits('mind-paste', [{ range: editor.getSelection(), text: typeof d.text === 'string' ? d.text : '', forceMoveMarkers: true }]);
        editor.pushUndoStop();
      } else if (p && p !== 'copy') {
        editor.pushUndoStop();
        editor.executeEdits('mind-cut', [{ range: p, text: '', forceMoveMarkers: true }]);
        editor.pushUndoStop();
      }
    });
    plain.hidden = true;
    host.hidden = false;
    editor.layout();
  }
  // The editor's worker script is cross-origin, so it is started from a blob that imports it.
  self.MonacoEnvironment = {
    getWorker: function () {
      var code = 'importScripts(' + JSON.stringify(base + '/editor.worker.js') + ');';
      return new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
    }
  };
  var css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = base + '/editor.css';
  document.head.appendChild(css);
  var js = document.createElement('script');
  js.src = base + '/editor.js';
  js.onload = start;
  // On a load failure the plain textarea stays, and keeps working.
  document.head.appendChild(js);
})();
`;
