import { describe, expect, it } from "vitest";
import {
  type DigestItem,
  filedMailSection,
  type GoalSignal,
  movedToTrashSection,
  newSignalsSection,
  type SenderSuggestion,
  senderSuggestionsSection,
} from "../src/digest-view.js";
import type { Resolution } from "../src/resolutions.js";

const filed = (over: Partial<DigestItem> = {}): DigestItem => ({
  id: "s1",
  sender: "news@example.com",
  subject: "Weekly digest",
  category: "newsletter",
  receivedAt: new Date().toISOString(),
  summary: null,
  matched: [],
  muted: false,
  ...over,
});

const goalSignal = (over: Partial<GoalSignal> = {}): GoalSignal => ({
  id: "g1",
  adapter: "gmail",
  account: null,
  sender: "pat@example.com",
  subject: "Venue confirmed",
  summary: null,
  receivedAt: new Date().toISOString(),
  goalId: "t1",
  goalTitle: "Book the venue",
  ...over,
});

const moved = (over: Partial<Resolution> = {}): Resolution => ({
  id: "a1",
  signalId: "s1",
  status: "trashed",
  key: "pr:1",
  state: "merged",
  rule: "pr_merged",
  sender: "github@example.com",
  subject: "[repo] PR #1 merged",
  movedAt: new Date().toISOString(),
  ...over,
});

describe("filedMailSection", () => {
  it("renders nothing when nothing is filed", () => {
    expect(filedMailSection({ forYou: [], news: [], adverts: [] })).toBe("");
  });

  it("is a sortable, filterable table with every item openable", () => {
    const html = filedMailSection({
      forYou: [filed({ id: "f1", category: "news", matched: ["rust"] })],
      news: [filed({ id: "n1" })],
      adverts: [filed({ id: "a1", category: "advert" })],
    });
    expect(html).toContain("<h2>Filed</h2>");
    expect(html).toContain('class="sortable"');
    expect(html).toContain('data-filter="enum"'); // Category
    expect(html).toContain('data-filter="date"'); // Received
    expect(html).toContain(">For you</td>");
    expect(html).toContain(">Newsletter</td>");
    expect(html).toContain(">Advert</td>");
    expect(html).toContain('data-action="open" data-id="f1"');
    expect(html).toContain('data-action="ack" data-id="n1"');
    expect(html).toContain('data-action="unfile" data-id="a1"');
    expect(html).toContain("matches: rust");
  });

  it("escapes text that came from a message", () => {
    const html = filedMailSection({
      forYou: [],
      news: [filed({ subject: "<img src=x>", summary: '"><script>x</script>' })],
      adverts: [],
    });
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<script>");
  });
});

describe("filedMailSection truncation", () => {
  it("says when the list cap hides older unread filed signals", () => {
    const html = filedMailSection({
      forYou: [],
      news: [filed({ id: "n1" })],
      adverts: [],
      total: 1,
      filedTotal: 305,
    });
    expect(html).toContain("newest 1 of 305");
  });

  it("says nothing when everything in the window is shown", () => {
    const html = filedMailSection({
      forYou: [],
      news: [filed({ id: "n1" })],
      adverts: [],
      total: 1,
      filedTotal: 1,
    });
    expect(html).not.toContain("of 1");
  });
});

describe("newSignalsSection", () => {
  it("renders nothing when there are no goal signals", () => {
    expect(newSignalsSection([])).toBe("");
  });

  it("opens the signal on row click and the goal by name on the right", () => {
    const html = newSignalsSection([goalSignal()]);
    expect(html).toContain("<h2>New signals</h2>");
    expect(html).toContain('class="clickable" data-action="open" data-id="g1"');
    expect(html).toContain('data-action="goal" data-id="t1"');
    expect(html).toContain(">Book the venue</button>");
    expect(html).toContain("sortable");
  });
});

describe("senderSuggestionsSection", () => {
  const suggestion = (over: Partial<SenderSuggestion> = {}): SenderSuggestion => ({
    id: "unsubscribe:deals@shop.example",
    sender: "deals@shop.example",
    count: 4,
    lastAt: new Date().toISOString(),
    unsubscribeUrl: "https://shop.example/unsubscribe/abc",
    ...over,
  });

  it("renders nothing when there are no suggestions", () => {
    expect(senderSuggestionsSection([])).toBe("");
  });

  it("offers the unsubscribe page and a dismiss that reuses digest.dismissed", () => {
    const html = senderSuggestionsSection([suggestion()]);
    expect(html).toContain("Worth an unsubscribe?");
    expect(html).toContain("deals@shop.example");
    expect(html).toContain('data-action="openUrl"');
    expect(html).toContain("https://shop.example/unsubscribe/abc");
    expect(html).toContain('data-action="dismiss" data-id="unsubscribe:deals@shop.example"');
  });

  it("omits the unsubscribe button when no link was found, and escapes the url", () => {
    const noLink = senderSuggestionsSection([suggestion({ unsubscribeUrl: null })]);
    expect(noLink).not.toContain("openUrl");
    const evil = senderSuggestionsSection([
      suggestion({ unsubscribeUrl: 'https://x.example/" onclick="alert(1)' }),
    ]);
    expect(evil).not.toContain('onclick="alert(1)');
    expect(evil).toContain("&quot;");
  });
});

describe("movedToTrashSection", () => {
  it("renders nothing when nothing was moved", () => {
    expect(movedToTrashSection([])).toBe("");
  });

  it("offers Restore and Clear for each moved email", () => {
    const html = movedToTrashSection([moved()]);
    expect(html).toContain("<h2>Removed</h2>");
    expect(html).toContain("Pull request merged");
    expect(html).toContain('data-action="restore" data-id="a1"');
    expect(html).toContain('data-action="dismiss" data-id="a1"');
    expect(html).toContain("sortable");
  });

  it("labels an acknowledged move differently from a rule-driven one", () => {
    const html = movedToTrashSection([moved({ rule: "acknowledge", key: null, state: null })]);
    expect(html).toContain("Acknowledged — moved to Trash");
    expect(html).not.toContain("Pull request");
  });
});
