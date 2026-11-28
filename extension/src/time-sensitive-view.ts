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
  /** The goal the item is about, when it has one. The card's title may already say it. */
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
  const cards = items.map((item) => {
    // A value this version does not know is shown plainly rather than breaking the Digest.
    const level = LEVEL[item.level] ?? { text: "Time-sensitive", css: "info" };
    // Clicking the card opens the signal, or the goal when there is no signal. Buttons inside
    // still win: the page's click handler takes the closest data-action.
    const cardAction =
      item.signalId !== null
        ? `data-action="open" data-id="${esc(item.signalId)}"`
        : item.thoughtId !== null
          ? `data-action="goal" data-id="${esc(item.thoughtId)}"`
          : "";
    const open =
      item.signalId !== null
        ? `<button data-action="open" data-id="${esc(item.signalId)}">${item.kind === "send" ? "View signal" : "View event"}</button>`
        : "";
    // The goal name goes on the right — unless the title already is it, as on a deadline card.
    const goalTitle = item.goalTitle ?? null;
    const goal =
      goalTitle !== null && goalTitle !== item.title && item.thoughtId !== null
        ? `<div style="flex-shrink: 0;"><button data-action="goal" data-id="${esc(item.thoughtId)}" title="Open the goal this item is about">${esc(goalTitle)}</button></div>`
        : "";
    return `<div class="card">
      <div style="display: flex; gap: 12px; align-items: flex-start;">
        <div${cardAction ? ` class="clickable" ${cardAction}` : ""} style="flex: 1; min-width: 0;">
          <div><span class="badge ${level.css}">${level.text}</span> <span class="badge">${esc(KIND[item.kind] ?? "Item")}</span> <strong>${esc(item.title)}</strong></div>
          <div class="meta">${esc(item.detail)}</div>
          <div class="toolbar" style="margin: 6px 0 0;">
            ${open}
            <button data-action="dismiss" data-id="${esc(item.id)}" title="Hide this from the Digest. Nothing else changes.">Dismiss</button>
          </div>
        </div>
        ${goal}
      </div>
    </div>`;
  });
  return `<h2>Time-sensitive</h2><p class="sub">Meetings to prepare for, conversations nobody answered, and deadlines close or past. Most pressing first.</p>${cards.join("")}`;
}
