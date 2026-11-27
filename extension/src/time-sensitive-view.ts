/** Escapes text for HTML content and double-quoted attributes. Local so this file needs no VS Code. */
const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export interface TimeSensitiveView {
  id: string;
  kind: "meeting" | "conversation" | "thought" | "send";
  level: "overdue" | "now" | "soon";
  title: string;
  detail: string;
  at: string;
  signalId: string | null;
  thoughtId: string | null;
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
  const cards = items.map((item) => {
    const open =
      item.signalId !== null
        ? `<button data-action="open" data-id="${esc(item.signalId)}">${item.kind === "send" ? "View signal" : "View event"}</button>`
        : item.kind === "conversation" && item.thoughtId !== null
          ? `<button data-action="goal" data-id="${esc(item.thoughtId)}">Open goal</button>`
          : `<button data-action="queue">Open Queue</button>`;
    // A value this version does not know is shown plainly rather than breaking the Digest.
    const level = LEVEL[item.level] ?? { text: "Time-sensitive", css: "info" };
    return `<div class="card">
      <div><span class="badge ${level.css}">${level.text}</span> <span class="badge">${esc(KIND[item.kind] ?? "Item")}</span> <strong>${esc(item.title)}</strong></div>
      <div class="meta">${esc(item.detail)}</div>
      <div class="toolbar" style="margin: 6px 0 0;">
        ${open}
        <button data-action="dismiss" data-id="${esc(item.id)}" title="Hide this from the Digest. Nothing else changes.">Dismiss</button>
      </div>
    </div>`;
  });
  return `<h2>Time-sensitive</h2><p class="sub">Meetings to prepare for, conversations nobody answered, and deadlines close or past. Most pressing first.</p>${cards.join("")}`;
}
