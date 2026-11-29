import { formatTimestamp } from "./format.js";

/** Escapes text for HTML content and double-quoted attributes. Local so this file needs no VS Code. */
const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
  .replace(/'/g, "&#39;");

export interface TimeSensitiveView {
  id: string;
  kind: "meeting" | "conversation" | "thought" | "send";
  level: "overdue" | "now" | "soon";
  title: string;
  detail: string;
  at: string;
  signalId: string | null;
  thoughtId: string | null;
  /** The goal the item is about, when it has one. The title may already say it. */
  goalTitle: string | null;
}

/** What each badge says. The wording carries the meaning, so colour is never the only signal. */
const LEVEL: Record<TimeSensitiveView["level"], { text: string; css: string }> = {
  overdue: { text: "Overdue", css: "bad" },
  now: { text: "Now", css: "warn" },
  soon: { text: "Coming up", css: "info" },
};

const KIND: Record<TimeSensitiveView["kind"], string> = {
  meeting: "Meeting",
  conversation: "No reply",
  thought: "Deadline",
  send: "Send failed",
};

/** The "Time-sensitive" section of the Digest. Empty text when there is nothing to show. */
export function renderTimeSensitive(items: readonly TimeSensitiveView[]): string {
  if (items.length === 0) return "";
  const rows = items.map((item) => {
    // A value this version does not know is shown plainly rather than breaking the Digest.
    const level = LEVEL[item.level] ?? { text: "Time-sensitive", css: "info" };
    const kind = KIND[item.kind] ?? "Item";
    // Clicking the row opens the signal, or the goal when there is no signal. Buttons inside
    // still win: the page's click handler takes the closest data-action.
    const target =
      item.signalId !== null
        ? { action: "open", id: item.signalId }
        : item.thoughtId !== null
          ? { action: "goal", id: item.thoughtId }
          : null;
    const open =
      item.signalId !== null
        ? `<button data-action="open" data-id="${esc(item.signalId)}">${item.kind === "send" ? "View signal" : "View event"}</button>`
        : "";
    // The goal gets its own button only when the title does not already say it.
    const goal =
      item.goalTitle !== null && item.goalTitle !== item.title && item.thoughtId !== null
        ? `<button data-action="goal" data-id="${esc(item.thoughtId)}" title="Open the goal this item is about">${esc(item.goalTitle)}</button>`
        : "";
    return `<tr${target ? ` class="clickable" data-action="${target.action}" data-id="${esc(target.id)}"` : ""}>
      <td><span class="badge ${level.css}">${esc(level.text)}</span></td>
      <td><span class="badge">${esc(kind)}</span></td>
      <td>${esc(item.title)}</td>
      <td class="meta">${esc(item.detail)}</td>
      <td data-sort-value="${esc(item.at)}">${esc(formatTimestamp(item.at))}</td>
      <td>${esc(item.goalTitle ?? "—")}</td>
      <td>${open}
        ${goal}
        <button data-action="dismiss" data-id="${esc(item.id)}" title="Hide this from the Digest. Nothing else changes.">Dismiss</button>
      </td>
    </tr>`;
  });
  return `<h2>Time-sensitive</h2><p class="sub">Meetings to prepare for, conversations nobody answered, and deadlines close or past. Most pressing first.</p>
    <table class="sortable">
      <thead><tr><th data-sort="text" data-filter="enum">Level</th><th data-sort="text" data-filter="enum">Kind</th><th data-sort="text" data-filter="text">What</th><th data-sort="text" data-filter="text">Detail</th><th data-sort="text" data-filter="date">When</th><th data-sort="text" data-filter="text">Goal</th><th></th></tr></thead>
      <tbody>${rows.join("")}</tbody>
    </table>`;
}
