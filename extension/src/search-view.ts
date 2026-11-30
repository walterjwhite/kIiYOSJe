/**
 * Search results view — pure HTML, no vscode import, so it can be tested.
 * The server groups hits by entity type in a fixed order; this renders them
 * and maps each hit to the command that opens it.
 *
 * Snippets arrive with `<mark>` around matches but are otherwise raw stored
 * text, so they are escaped here and only the mark tags are restored.
 */

import { esc } from "./escape-html.js";
import { ago } from "./format.js";

export interface SearchHit {
  readonly id: string;
  readonly title: string;
  readonly snippet: string;
  readonly at: string;
}

export interface SearchGroup {
  readonly type: string;
  readonly hits: SearchHit[];
}

export const SEARCH_GROUP_LABELS: Readonly<Record<string, string>> = {
  signal: "Signals",
  goal: "Goals",
  direction: "Directions",
  question: "Questions",
  action: "Actions",
  note: "Journal",
};

/**
 * Where a hit opens. Signals and goals have detail panels; the rest navigate
 * to the screen that owns them (per-item open commands are a follow-up).
 */
export function hitTarget(type: string, id: string): { command: string; args: string[] } {
  switch (type) {
    case "signal":
      return { command: "mind.signal.open", args: [id] };
    case "goal":
      return { command: "mind.goal.open", args: [id] };
    case "direction":
      return { command: "mind.directions", args: [] };
    case "note":
      return { command: "mind.journal", args: [] };
    case "question":
    case "action":
      return { command: "mind.queue", args: [] };
    default:
      return { command: "mind.queue", args: [] };
  }
}

/** Escape the snippet, then restore the `<mark>` tags the FTS query added. */
export function snippetHtml(snippet: string): string {
  return esc(snippet).replaceAll("&lt;mark&gt;", "<mark>").replaceAll("&lt;/mark&gt;", "</mark>");
}

/** The results body: one labelled section per non-empty group. */
export function searchResultsHtml(groups: readonly SearchGroup[], now?: number): string {
  if (groups.length === 0) return "";
  return groups
    .map((g) => {
      const label = SEARCH_GROUP_LABELS[g.type] ?? g.type;
      const rows = g.hits
        .map(
          (h) => `<li class="search-hit">
            <button class="hit-open" data-action="open" data-type="${esc(g.type)}" data-id="${esc(h.id)}">${esc(h.title)}</button>
            <span class="hit-snippet">${snippetHtml(h.snippet)}</span>
            <span class="hit-at">${esc(ago(h.at, now))}</span>
          </li>`,
        )
        .join("");
      return `<h2>${esc(label)}</h2><ul class="search-results">${rows}</ul>`;
    })
    .join("");
}
