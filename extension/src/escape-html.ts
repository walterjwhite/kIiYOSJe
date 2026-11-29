/**
 * HTML escaping for text going into webview markup — element content and
 * double-quoted attributes alike. Kept free of `vscode` imports so the pure
 * view modules (digest-view, nav-view, json-html, ...) stay unit-testable
 * under plain Node; webview-base re-exports it for the panels.
 */
export function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
