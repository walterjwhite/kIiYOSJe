import { describe, expect, it, vi } from "vitest";

vi.mock("vscode", () => ({ ThemeColor: class {}, StatusBarAlignment: { Left: 1, Right: 2 } }));

const { MARKDOWN_FIELD_SCRIPT, markdownField } = await import("../src/monaco-field.js");

describe("inline Markdown field", () => {
  it("escapes the text so it cannot close the textarea or inject markup", () => {
    const html = markdownField(
      "description",
      "</textarea><script>x()</script> & more",
      "",
      undefined,
    );
    expect(html).not.toContain("<script>x()");
    expect(html).toContain("&lt;/textarea&gt;&lt;script&gt;x()");
    expect(html.match(/<textarea/g)).toHaveLength(2);
  });

  it("keeps a leading newline in the text, which the HTML parser would otherwise drop", () => {
    const html = markdownField("description", "\nsecond line", "", undefined);
    expect(html).toContain('aria-label="Description, Markdown">\n\nsecond line</textarea>');
  });

  it("names the bundle only when it exists, so the plain textarea works without it", () => {
    expect(markdownField("d", "t", "t", undefined)).not.toContain("data-base");
    const withBundle = markdownField("d", "t", "t", {
      base: "https://file.example.test/monaco",
      source: "https://file.example.test",
    });
    expect(withBundle).toContain('data-base="https://file.example.test/monaco"');
  });

  it("starts with Save and Revert off, since nothing has changed", () => {
    const html = markdownField("d", "t", "t", undefined);
    expect(html).toMatch(/<button data-md-save disabled/);
    expect(html).toMatch(/<button data-md-revert disabled/);
  });

  it("has a page script with no syntax error", () => {
    expect(() => new Function("post", MARKDOWN_FIELD_SCRIPT)).not.toThrow();
  });

  it("routes copy, cut and paste through the extension host clipboard", () => {
    // Monaco's own clipboard path uses navigator.clipboard, which a webview
    // iframe cannot always reach; the page must ask the host instead.
    expect(MARKDOWN_FIELD_SCRIPT).toContain("mdClipboard");
    expect(MARKDOWN_FIELD_SCRIPT).toContain("executeEdits");
  });

  it("shims navigator.clipboard so context-menu and command pastes reach the bridge", () => {
    // Right-click Cut/Copy/Paste and any Monaco command go through
    // navigator.clipboard, not the keydown listener — the shim must replace it
    // before the editor loads and resolve through the same mdClipboard replies.
    expect(MARKDOWN_FIELD_SCRIPT).toContain("navigator, 'clipboard'");
    expect(MARKDOWN_FIELD_SCRIPT).toContain("readText");
    expect(MARKDOWN_FIELD_SCRIPT).toContain("writeText");
  });
});
