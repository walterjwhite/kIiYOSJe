/**
 * The Digest's HTML, without the vscode import so it can be tested. Shared by
 * the Overview panel and the per-section panels in the sidebar.
 */

import { esc } from "./escape-html.js";
import { ago, channelLabel } from "./format.js";
import { type Resolution, resolutionWhat } from "./resolutions.js";
import { renderTimeSensitive, type TimeSensitiveView } from "./time-sensitive-view.js";

export interface DigestItem {
  id: string;
  sender: string;
  subject: string | null;
  category: string;
  receivedAt: string;
  summary: string | null;
  matched: string[];
  muted: boolean;
}

/** A signal that arrived for a Later goal — the reason the goal needs a look. */
export interface GoalSignal {
  id: string;
  adapter: string;
  account: string | null;
  sender: string;
  subject: string | null;
  summary: string | null;
  receivedAt: string;
  goalId: string;
  goalTitle: string;
}

/** A sender the operator keeps pulling out of the digest — advisory only. */
export interface SenderSuggestion {
  id: string;
  sender: string;
  count: number;
  lastAt: string;
  unsubscribeUrl: string | null;
}

export interface Digest {
  forYou: DigestItem[];
  news: DigestItem[];
  adverts: DigestItem[];
  total: number;
  /** Unread filed signals in the window before the server's list cap. */
  filedTotal?: number;
  /** Meetings to prepare for, conversations nobody answered, deadlines near or past. */
  timeSensitive: TimeSensitiveView[];
  /** Signals that arrived for goals in Later. */
  newSignals: GoalSignal[];
  /** Senders worth an unsubscribe look. Dismiss hides one for good. */
  suggestions: SenderSuggestion[];
}

const CATEGORY_LABEL: Record<string, string> = {
  news: "News",
  newsletter: "Newsletter",
  advert: "Advert",
};

/** The filed-mail actions every item row carries: open it, handle it, or send it to Map. */
function filedActions(item: DigestItem): string {
  return `<button data-action="open" data-id="${esc(item.id)}">View</button>
    <button data-action="ack" data-id="${esc(item.id)}" title="Seen, nothing more to do. It leaves the Digest.">Acknowledge</button>
    <button data-action="unfile" data-id="${esc(item.id)}" title="Put this in Map so you can link it to a goal">Move to Map</button>`;
}

function filedRow(item: DigestItem, group: string): string {
  const matched = [
    ...(item.matched.length > 0 ? [`matches: ${item.matched.join(", ")}`] : []),
    ...(item.muted ? ["muted"] : []),
  ].join(" · ");
  return `<tr class="clickable" data-action="open" data-id="${esc(item.id)}">
    <td>${esc(group)}</td>
    <td>${esc(item.sender)}</td>
    <td>${esc(item.subject ?? "(no subject)")}</td>
    <td class="meta">${esc(item.summary ?? "")}</td>
    <td>${esc(matched || "—")}</td>
    <td data-sort-value="${esc(item.receivedAt)}">${esc(ago(item.receivedAt))}</td>
    <td>${filedActions(item)}</td>
  </tr>`;
}

/**
 * Filed signals as one sortable table. The old three card groups (For you, news,
 * adverts) survive as the Category column, which is also its filter — so the
 * table does the grouping the headings used to.
 */
export function filedMailSection(
  d: Pick<Digest, "forYou" | "news" | "adverts"> & Partial<Pick<Digest, "total" | "filedTotal">>,
): string {
  const rows = [
    ...d.forYou.map((i) => filedRow(i, "For you")),
    ...d.news.map((i) => filedRow(i, CATEGORY_LABEL[i.category] ?? i.category)),
    ...d.adverts.map((i) => filedRow(i, "Advert")),
  ].join("");
  const truncated =
    d.filedTotal !== undefined && d.total !== undefined && d.filedTotal > d.total
      ? `<p class="sub">Showing newest ${d.total} of ${d.filedTotal} unread filed — narrow the range or page back with an earlier window to reach the rest.</p>`
      : "";
  return rows === ""
    ? ""
    : `<h2>Filed</h2>
    ${truncated}
    <p class="sub">Adverts, news, and newsletters that needed nothing from you. "For you" rows match your interests (Settings); muted rows matched a muted topic. Click a row for the signal.</p>
    <table class="sortable">
      <thead><tr><th data-sort="text" data-filter="enum">Category</th><th data-sort="text" data-filter="text">From</th><th data-sort="text" data-filter="text">Subject</th><th data-sort="text" data-filter="text">Summary</th><th data-sort="text" data-filter="text">Matched</th><th data-sort="text" data-filter="date">Received</th><th></th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
}

/** Signals that arrived for goals in Later. Empty when there are none. */
export function newSignalsSection(signals: readonly GoalSignal[]): string {
  if (signals.length === 0) return "";
  const rows = signals
    .map((s) => {
      const title = s.subject ?? s.summary ?? "(no subject)";
      return `<tr class="clickable" data-action="open" data-id="${esc(s.id)}">
        <td>${esc(channelLabel(s.adapter, s.account))}</td>
        <td>${esc(s.sender)}</td>
        <td>${esc(title)}</td>
        <td class="meta">${esc(s.summary && s.summary !== s.subject ? s.summary : "")}</td>
        <td>${esc(s.goalTitle)}</td>
        <td data-sort-value="${esc(s.receivedAt)}">${esc(ago(s.receivedAt))}</td>
        <td><button data-action="goal" data-id="${esc(s.goalId)}" title="Open the goal this signal is linked to">${esc(s.goalTitle)}</button></td>
      </tr>`;
    })
    .join("");
  return `<h2>New signals</h2>
    <p class="sub">Signals that arrived for goals in Later. Click a row for the signal, or the goal name for the goal.</p>
    <table class="sortable">
      <thead><tr><th data-sort="text" data-filter="enum">Source</th><th data-sort="text" data-filter="text">From</th><th data-sort="text" data-filter="text">Subject</th><th data-sort="text" data-filter="text">Summary</th><th data-sort="text" data-filter="text">Goal</th><th data-sort="text" data-filter="date">Received</th><th></th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
}

/** Items mind moved out of the way in the last day. Empty when there is none. */
export function movedToTrashSection(moved: readonly Resolution[]): string {
  if (moved.length === 0) return "";
  const rows = moved
    .map(
      (r) => `<tr>
        <td>${esc(resolutionWhat(r))}</td>
        <td>${esc(r.sender)}</td>
        <td>${esc(r.subject ?? "(no subject)")}</td>
        <td data-sort-value="${esc(r.movedAt ?? "")}">${r.movedAt ? esc(ago(r.movedAt)) : "—"}</td>
        <td><button data-action="restore" data-id="${esc(r.id)}" title="Take it back out. Restore is offered while the provider still has it.">Restore</button>
          <button data-action="dismiss" data-id="${esc(r.id)}" title="Remove this entry — you have seen it. Restore is no longer offered here.">Clear</button></td>
      </tr>`,
    )
    .join("");
  return `<h2>Removed</h2>
    <p class="sub">Items mind moved out of the way in the last day — closed pull requests and issues, acknowledged mail. Restore brings one back while the provider still has it. Clear removes entries you have seen.</p>
    <table class="sortable">
      <thead><tr><th data-sort="text" data-filter="enum">What</th><th data-sort="text" data-filter="text">From</th><th data-sort="text" data-filter="text">Subject</th><th data-sort="text" data-filter="date">Moved</th><th></th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
}

/**
 * Senders the operator keeps unfiling. Advisory: the unsubscribe link opens a
 * page the operator chooses to visit; Dismiss records `digest.dismissed` and
 * the suggestion never comes back.
 */
export function senderSuggestionsSection(suggestions: readonly SenderSuggestion[]): string {
  if (suggestions.length === 0) return "";
  const rows = suggestions
    .map((s) => {
      const link = s.unsubscribeUrl
        ? `<button data-action="openUrl" data-url="${esc(s.unsubscribeUrl)}" title="Opens the sender's unsubscribe page in your browser. Nothing is sent from here.">Unsubscribe page</button>`
        : "";
      return `<tr>
        <td>${esc(s.sender)}</td>
        <td>${esc(String(s.count))}</td>
        <td data-sort-value="${esc(s.lastAt)}">${esc(ago(s.lastAt))}</td>
        <td>${link}<button data-action="dismiss" data-id="${esc(s.id)}" title="Stop suggesting this sender. Mail keeps arriving as before.">Dismiss</button></td>
      </tr>`;
    })
    .join("");
  return `<h2>Worth an unsubscribe?</h2>
    <p class="sub">You have pulled several messages from these senders out of the digest. If they keep arriving, the sender's own unsubscribe page is one click away — mind never unsubscribes for you.</p>
    <table class="sortable">
      <thead><tr><th data-sort="text" data-filter="text">Sender</th><th data-sort="num" data-filter="num">Pulled</th><th data-sort="text" data-filter="date">Last</th><th></th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
}

/** Every Digest section in order, for the Overview panel. */
export function digestSections(d: Digest, moved: readonly Resolution[]): string {
  return [
    renderTimeSensitive(d.timeSensitive),
    newSignalsSection(d.newSignals),
    senderSuggestionsSection(d.suggestions),
    filedMailSection(d),
    movedToTrashSection(moved),
  ].join("");
}
