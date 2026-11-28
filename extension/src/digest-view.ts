/**
 * The Digest's HTML, without the vscode import so it can be tested. Shared by
 * the Overview panel and the per-section panels in the sidebar.
 */

import { ago, channelLabel } from "./format.js";
import { type Resolution, resolutionWhat } from "./resolutions.js";
import { renderTimeSensitive, type TimeSensitiveView } from "./time-sensitive-view.js";

/** Escapes text for HTML content and double-quoted attributes. Local so this file needs no VS Code. */
const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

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

export interface Digest {
  forYou: DigestItem[];
  news: DigestItem[];
  adverts: DigestItem[];
  total: number;
  /** Meetings to prepare for, conversations nobody answered, deadlines near or past. */
  timeSensitive: TimeSensitiveView[];
  /** Signals that arrived for goals in Later. */
  newSignals: GoalSignal[];
}

const CATEGORY_LABEL: Record<string, string> = {
  news: "News",
  newsletter: "Newsletter",
  advert: "Advert",
};

function digestItemCard(item: DigestItem): string {
  const meta = [
    CATEGORY_LABEL[item.category] ?? item.category,
    item.sender,
    ago(item.receivedAt),
    ...(item.matched.length > 0 ? [`matches: ${item.matched.join(", ")}`] : []),
    ...(item.muted ? ["muted"] : []),
  ];
  return `<div class="card">
    <div><strong>${esc(item.subject ?? "(no subject)")}</strong></div>
    <div class="meta">${esc(meta.join(" · "))}</div>
    ${item.summary ? `<div>${esc(item.summary)}</div>` : ""}
    <div class="toolbar" style="margin: 6px 0 0;">
      <button data-action="open" data-id="${esc(item.id)}">View signal</button>
      <button data-action="ack" data-id="${esc(item.id)}" title="Seen, nothing more to do. It leaves the Digest.">Acknowledge</button>
      <button data-action="unfile" data-id="${esc(item.id)}" title="Put this in the Queue as something to act on">Move to Queue</button>
    </div>
  </div>`;
}

function goalSignalCard(s: GoalSignal): string {
  const title = s.subject ?? s.summary ?? "(no subject)";
  return `<div class="card">
    <div style="display: flex; gap: 12px; align-items: flex-start;">
      <div class="clickable" data-action="open" data-id="${esc(s.id)}" style="flex: 1; min-width: 0;">
        <div><strong>${esc(title)}</strong></div>
        <div class="meta">${esc([channelLabel(s.adapter, s.account), s.sender, ago(s.receivedAt)].join(" · "))}</div>
        ${s.summary && s.summary !== s.subject ? `<div>${esc(s.summary)}</div>` : ""}
      </div>
      <div style="flex-shrink: 0;"><button data-action="goal" data-id="${esc(s.goalId)}" title="Open the goal this signal is linked to">${esc(s.goalTitle)}</button></div>
    </div>
  </div>`;
}

function movedCard(r: Resolution): string {
  return `<div class="card">
    <div><strong>${esc(r.subject ?? "(no subject)")}</strong></div>
    <div class="meta">${esc([r.sender, resolutionWhat(r), r.movedAt ? `moved ${ago(r.movedAt)}` : ""].filter(Boolean).join(" · "))}</div>
    <div class="toolbar" style="margin: 6px 0 0;">
      <button data-action="restore" data-id="${esc(r.id)}" title="Take it back out of Trash. Gmail keeps Trash for 30 days.">Restore</button>
      <button data-action="dismiss" data-id="${esc(r.id)}" title="Remove this entry — you have seen it. The email stays in Gmail's Trash; Restore is no longer offered here.">Clear</button>
    </div>
  </div>`;
}

/** The filed-mail groups: For you, then news and newsletters, then adverts. Empty when nothing is filed. */
export function filedMailSection(d: Pick<Digest, "forYou" | "news" | "adverts">): string {
  const section = (title: string, hint: string, items: DigestItem[]) =>
    items.length === 0
      ? ""
      : `<h2>${esc(title)}</h2><p class="sub">${esc(hint)}</p>${items.map(digestItemCard).join("")}`;
  return [
    section(
      "For you",
      "These match your interests (Settings, Adverts, news, and newsletters).",
      d.forYou,
    ),
    section("News and newsletters", "Everything else that is not an advert.", d.news),
    section("Adverts", "", d.adverts),
  ].join("");
}

/** Signals that arrived for goals in Later. Empty when there are none. */
export function newSignalsSection(signals: readonly GoalSignal[]): string {
  return signals.length === 0
    ? ""
    : `<h2>New signals</h2><p class="sub">Signals that arrived for goals in Later. Open a signal for its details, or the goal name for the goal.</p>${signals.map(goalSignalCard).join("")}`;
}

/** Mail mind moved to Trash in the last day. Empty when there is none. */
export function movedToTrashSection(moved: readonly Resolution[]): string {
  return moved.length === 0
    ? ""
    : `<h2>Moved to Trash</h2><p class="sub">Notification emails whose pull request or issue closed, moved in the last day. Restore brings one back; Gmail keeps Trash for 30 days. Clear removes entries you have seen.</p>${moved.map(movedCard).join("")}`;
}

/** Every Digest section in order, for the Overview panel. */
export function digestSections(d: Digest, moved: readonly Resolution[]): string {
  return [
    renderTimeSensitive(d.timeSensitive),
    newSignalsSection(d.newSignals),
    filedMailSection(d),
    movedToTrashSection(moved),
  ].join("");
}
