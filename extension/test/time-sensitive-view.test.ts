import { describe, expect, it } from "vitest";
import { renderTimeSensitive, type TimeSensitiveView } from "../src/time-sensitive-view.js";

const item = (over: Partial<TimeSensitiveView>): TimeSensitiveView => ({
  id: "meeting:m1",
  kind: "meeting",
  level: "soon",
  title: "Standup",
  detail: "Starts Wed, Nov 25, 08:00.",
  at: "2026-11-25T08:00:00.000Z",
  signalId: "m1",
  thoughtId: null,
  ...over,
});

describe("renderTimeSensitive", () => {
  it("renders nothing when there are no items", () => {
    expect(renderTimeSensitive([])).toBe("");
  });

  it("says the level and the kind in words, not only by colour", () => {
    const html = renderTimeSensitive([
      item({
        level: "overdue",
        kind: "thought",
        signalId: null,
        thoughtId: "t1",
        id: "thought:t1",
      }),
      item({ level: "now" }),
      item({
        level: "soon",
        kind: "conversation",
        signalId: null,
        thoughtId: "t2",
        id: "conversation:c",
      }),
    ]);
    expect(html).toContain('<span class="badge bad">Overdue</span>');
    expect(html).toContain('<span class="badge warn">Now</span>');
    expect(html).toContain('<span class="badge info">Coming up</span>');
    expect(html).toContain("Deadline");
    expect(html).toContain("Meeting");
    expect(html).toContain("No reply");
  });

  it("offers the right way to open each kind, and always Dismiss", () => {
    const html = renderTimeSensitive([
      item({}),
      item({ kind: "conversation", signalId: null, thoughtId: "t2", id: "conversation:c" }),
      item({ kind: "thought", signalId: null, thoughtId: "t3", id: "thought:t3" }),
    ]);
    expect(html).toContain('data-action="open" data-id="m1"');
    expect(html).toContain('data-action="goal" data-id="t2"');
    expect(html).toContain('data-action="goal" data-id="t3"');
    expect(html).not.toContain('data-action="queue"');
    expect(html.match(/data-action="dismiss"/g)).toHaveLength(3);
  });

  it("escapes text that came from a message", () => {
    const html = renderTimeSensitive([
      item({ title: "<img src=x onerror=alert(1)>", detail: '"><script>x</script>' }),
    ]);
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;img");
  });
});

describe("renderTimeSensitive with values this version does not know", () => {
  it("renders them plainly instead of failing", () => {
    const html = renderTimeSensitive([
      item({ level: "later" as never, kind: "reminder" as never }),
    ]);
    expect(html).toContain("Time-sensitive");
    expect(html).toContain("Item");
  });
});
