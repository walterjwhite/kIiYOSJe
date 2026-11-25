import { describe, expect, it } from "vitest";
import { htmlBodyFrame } from "../src/html-frame.js";

/** Reads the srcdoc attribute back the way an HTML parser does: up to the closing quote. */
function srcdocOf(markup: string): string {
  const start = markup.indexOf('srcdoc="');
  expect(start).toBeGreaterThanOrEqual(0);
  const rest = markup.slice(start + 'srcdoc="'.length);
  const raw = rest.slice(0, rest.indexOf('"'));
  return raw
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

describe("htmlBodyFrame", () => {
  it("keeps a whole email, with its double quotes, inside the srcdoc attribute", () => {
    const email =
      '<html lang="en"><head><style>td { color: #333 }</style></head>' +
      '<body><table width="600"><tr><td>Deposit &amp; fees received</td></tr></table></body></html>';
    const markup = htmlBodyFrame(email);
    expect(srcdocOf(markup)).toBe(email);
    // The iframe tag has exactly its own attributes: nothing from the email leaked out.
    expect(markup).toMatch(
      /^<iframe class="html-body-frame" sandbox="" srcdoc="[^"]*"><\/iframe>$/,
    );
  });

  it("stays fully sandboxed", () => {
    expect(htmlBodyFrame("<p>x</p>")).toContain('sandbox=""');
  });

  it("cannot be broken out of by a hostile body", () => {
    const hostile = '"><script>alert(1)</script><iframe srcdoc="';
    const markup = htmlBodyFrame(hostile);
    expect(markup).not.toContain("<script>");
    expect(srcdocOf(markup)).toBe(hostile);
  });
});
