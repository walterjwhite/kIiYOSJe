/**
 * Atlassian Document Format to plain text.
 *
 * Jira Cloud returns descriptions and comments as an ADF tree. The pipeline wants
 * text, and ticket text is untrusted, so this is a pure function that keeps words
 * and structure and drops everything else: media, macros and extensions, and the
 * hidden targets of links (only the visible text stays). A string, as older API
 * versions return, is passed through. Depth and length are capped so a hostile
 * document cannot make this slow or huge.
 *
 * Spec: .kiro/specs/jira-adapter, requirement 4.
 */

const MAX_DEPTH = 40;
const MAX_CHARS = 20_000;

interface AdfNode {
  type?: unknown;
  text?: unknown;
  content?: unknown;
  attrs?: unknown;
}

const asNode = (value: unknown): AdfNode | null =>
  typeof value === "object" && value !== null ? (value as AdfNode) : null;

const attr = (node: AdfNode, key: string): string | undefined => {
  const attrs = asNode(node.attrs) as Record<string, unknown> | null;
  const value = attrs?.[key];
  return typeof value === "string" ? value : undefined;
};

/** Node types whose content is never shown. */
const DROPPED = new Set([
  "media",
  "mediaGroup",
  "mediaSingle",
  "mediaInline",
  "extension",
  "bodiedExtension",
  "inlineExtension",
  "inlineCard",
  "blockCard",
  "embedCard",
]);

/** Block types that end with a newline. */
const BLOCKS = new Set(["paragraph", "heading", "codeBlock", "blockquote", "panel", "rule"]);

function render(node: AdfNode, depth: number, out: string[]): void {
  if (depth > MAX_DEPTH) return;
  const type = typeof node.type === "string" ? node.type : "";
  if (DROPPED.has(type)) return;

  if (type === "text") {
    if (typeof node.text === "string") out.push(node.text);
    return;
  }
  if (type === "hardBreak") {
    out.push("\n");
    return;
  }
  if (type === "mention") {
    out.push(attr(node, "text") ?? "@someone");
    return;
  }
  if (type === "emoji") {
    out.push(attr(node, "text") ?? attr(node, "shortName") ?? "");
    return;
  }
  if (type === "rule") {
    out.push("---\n");
    return;
  }

  const children = Array.isArray(node.content) ? node.content : [];
  const ordered = type === "orderedList";
  let n = 0;
  for (const child of children) {
    const c = asNode(child);
    if (!c) continue;
    if (type === "bulletList" || ordered) {
      n += 1;
      out.push(ordered ? `${n}. ` : "- ");
    }
    render(c, depth + 1, out);
  }
  if (BLOCKS.has(type) || type === "listItem" || type === "tableRow") {
    if (out.length > 0 && !String(out[out.length - 1]).endsWith("\n")) out.push("\n");
  }
}

export function adfToText(doc: unknown): string {
  if (typeof doc === "string") return doc.trim().slice(0, MAX_CHARS);
  const root = asNode(doc);
  if (!root) return "";
  const out: string[] = [];
  render(root, 0, out);
  return out
    .join("")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_CHARS);
}
