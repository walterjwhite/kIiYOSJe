/**
 * The shared stylesheet every SectionPanel page gets, inside the
 * shell() <style> tag. Kept as a string constant so webview-base.ts stays
 * readable; extraStyle from each panel is appended after it.
 */

export const SHELL_CSS = `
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

    /* Sortable data tables (table.sortable): the shared rules near the bottom
       of this sheet give headers the pointer cursor, the faint ⇅ affordance,
       and the ▲/▼ direction arrows; here the sorted column also reads in the
       accent colour, a filtered column carries a dot, and cells in a filterable
       column show a faint dot on row hover as the affordance for the value
       filter popup (see the table script at the end of the body). */
    table.sortable th[data-sort] { cursor: pointer; user-select: none; }
    table.sortable th[data-sort]:hover {
      background: color-mix(in srgb, var(--mind-accent) 20%, var(--mind-row-alt));
    }
    table.sortable th[aria-sort] {
      color: var(--mind-accent);
      border-bottom-color: var(--mind-accent);
    }
    table.sortable th.filtered::before {
      content: "";
      display: inline-block;
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: var(--mind-accent);
      margin-right: 5px;
      vertical-align: 1px;
    }
    table.sortable td.filtercell { position: relative; }
    table.sortable tbody tr:hover td.filtercell::after {
      content: "";
      position: absolute;
      top: 4px;
      right: 5px;
      width: 5px;
      height: 5px;
      border-radius: 50%;
      background: var(--mind-accent);
      opacity: 0.45;
      pointer-events: none;
    }
    .mind-fbar {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      align-items: center;
      margin: 0 0 0.6em;
    }
    .mind-fchip {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 3px 10px;
      border-radius: 999px;
      border: 1px solid var(--mind-border);
      background: color-mix(in srgb, var(--mind-accent) 12%, var(--mind-surface));
      color: var(--vscode-foreground);
      font-size: 0.85em;
      cursor: pointer;
    }
    .mind-fchip:hover { border-color: var(--mind-accent); }
    .mind-fchip .x { color: var(--mind-accent); font-weight: 700; }
    .mind-fclear {
      border: none;
      background: none;
      color: var(--mind-accent);
      font-size: 0.85em;
      cursor: pointer;
      padding: 3px 6px;
    }
    .mind-fclear:hover { text-decoration: underline; }
    .mind-fpop {
      position: fixed;
      z-index: 1000;
      min-width: 200px;
      max-width: 320px;
      padding: 8px;
      border-radius: var(--mind-radius);
      border: 1px solid var(--mind-border);
      background: var(--vscode-editorWidget-background, var(--vscode-editor-background));
      box-shadow: 0 6px 20px rgba(0, 0, 0, 0.35);
      font-size: 0.9em;
    }
    .mind-fpop .fp-col { opacity: 0.7; font-size: 0.82em; text-transform: uppercase; letter-spacing: 0.4px; }
    .mind-fpop .fp-val {
      font-weight: 600;
      margin: 2px 0 8px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .mind-fpop .fp-ops { display: flex; flex-direction: column; gap: 4px; }
    .mind-fpop .fp-ops button {
      text-align: left;
      padding: 5px 8px;
      border: 1px solid var(--mind-border);
      border-radius: var(--mind-radius-sm);
      background: none;
      color: var(--vscode-foreground);
      cursor: pointer;
      font-size: 0.9em;
    }
    .mind-fpop .fp-ops button:hover { border-color: var(--mind-accent); background: var(--mind-row-hover); }
    .mind-fpop .fp-ops button.fp-active { border-color: var(--mind-accent); color: var(--mind-accent); }
    .mind-fpop .fp-input {
      width: 100%;
      box-sizing: border-box;
      margin: 0 0 8px;
      padding: 5px 8px;
      border: 1px solid var(--mind-border);
      border-radius: var(--mind-radius-sm);
      background: var(--vscode-input-background);
      color: var(--vscode-input-foreground);
      font: inherit;
    }
    .mind-fpop .fp-foot {
      display: flex;
      justify-content: space-between;
      gap: 8px;
      margin-top: 8px;
      padding-top: 6px;
      border-top: 1px solid var(--mind-border);
    }
    .mind-fpop .fp-foot button {
      border: none;
      background: none;
      color: var(--mind-accent);
      cursor: pointer;
      font-size: 0.85em;
      padding: 2px 4px;
    }
    .mind-fpop .fp-foot button:hover { text-decoration: underline; }
    .mind-fnomatch td {
      text-align: center;
      opacity: 0.7;
      font-style: italic;
      padding: 14px;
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

    /* Segmented range picker shared by Signals, Model Trace, System Events,
       and Analytics: one bordered group whose active choice carries the
       accent tint, so "which range am I looking at" is never just bold text. */
    .seg { display: inline-flex; }
    .seg button { border-radius: 0; margin-left: -1px; position: relative; }
    .seg button:first-child { border-radius: var(--mind-radius-sm) 0 0 var(--mind-radius-sm); margin-left: 0; }
    .seg button:last-child { border-radius: 0 var(--mind-radius-sm) var(--mind-radius-sm) 0; }
    .seg button.on {
      z-index: 1;
      background: color-mix(in srgb, var(--mind-accent) 24%, var(--vscode-button-secondaryBackground, var(--vscode-button-background)));
      color: var(--vscode-foreground);
      font-weight: 600;
      box-shadow: inset 0 0 0 1px var(--mind-accent);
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

`;
