/**
 * The sandboxed frame that shows a signal's original HTML body.
 *
 * Mail HTML is untrusted and full of double quotes (`<html lang="en">`,
 * `<td width="600">`). The body is placed in a double-quoted `srcdoc`
 * attribute, so every quote must be escaped as well as `&`, `<` and `>`.
 * `esc()` in webview-base.ts leaves quotes alone, which ended the attribute at
 * the first quote in the email and left an empty white frame.
 *
 * `sandbox=""` allows no scripts, no same-origin access, and no navigation. The
 * page's Content-Security-Policy (`default-src 'none'`) also applies to the
 * document, so remote images and stylesheets are not fetched.
 */

function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function htmlBodyFrame(html: string): string {
  return `<iframe class="html-body-frame" sandbox="" srcdoc="${escapeAttribute(html)}"></iframe>`;
}
