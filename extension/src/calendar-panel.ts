import * as vscode from "vscode";
import { apiFetch } from "./api-client.js";
import {
  type AgendaEvent,
  type CalendarRange,
  DEFAULT_RANGE,
  eventTimeLabel,
  groupByDay,
  RANGE_LABEL,
  rangeBounds,
} from "./calendar-view.js";
import { ago } from "./format.js";
import { esc, SectionPanel } from "./webview-base.js";

interface CalendarResponse {
  snapshot: { at: string } | null;
  events: AgendaEvent[];
}

/**
 * Calendar — the upcoming schedule, read from the ledger's event signals
 * (GET /calendar). Four ranges behind a segmented control like Signals'; a
 * needs-prep toggle narrows to meetings whose preparation window is open.
 * Read-only: clicking an event opens its signal. Spec: .kiro/specs/calendar-view.
 */
export class CalendarPanel extends SectionPanel {
  private static current: CalendarPanel | undefined;
  private events: AgendaEvent[] = [];
  private snapshotAt: string | null = null;
  private range: CalendarRange = DEFAULT_RANGE;
  private prepOnly = false;
  private loadError: string | undefined;

  static show(): void {
    if (CalendarPanel.current) {
      CalendarPanel.current.reveal();
      return;
    }
    CalendarPanel.current = new CalendarPanel();
  }

  private constructor() {
    super("mind.calendar", "Calendar — mind");
    // Reload when the server records something shown here (live-events.ts).
    this.followEvents(["signal."], () => void this.load());
    void this.load();
  }

  protected onDispose(): void {
    CalendarPanel.current = undefined;
  }

  protected onMessage(msg: unknown): void {
    const m = msg as { command?: string; range?: CalendarRange };
    if (m.command === "refresh") void this.load();
    else if (m.command === "setRange" && m.range && m.range in RANGE_LABEL) {
      this.range = m.range;
      void this.load();
    } else if (m.command === "togglePrep") {
      this.prepOnly = !this.prepOnly;
      this.render();
    } else if (m.command === "open" && typeof (msg as { id?: unknown }).id === "string") {
      void vscode.commands.executeCommand("mind.signal.open", (msg as { id: string }).id);
    }
  }

  private async load(): Promise<void> {
    try {
      const { from, to } = rangeBounds(this.range);
      const body = await apiFetch<CalendarResponse>(
        `/calendar?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`,
      );
      this.events = body.events;
      this.snapshotAt = body.snapshot?.at ?? null;
      this.loadError = undefined;
    } catch (err) {
      this.loadError = String(err);
    }
    this.render();
  }

  private render(): void {
    if (this.isDisposed) return;
    if (this.loadError) {
      this.renderPage(
        `err:${this.loadError}:${this.range}`,
        "Calendar",
        `<p class="danger">Can't reach the mind server.</p>
         <p class="sub">${esc(this.loadError)}</p>
         <button data-action="refresh">↺ Retry</button>`,
      );
      return;
    }

    const rangeButtons = `<span class="seg">${(Object.keys(RANGE_LABEL) as CalendarRange[])
      .map(
        (r) =>
          `<button data-action="setRange" data-range="${r}" class="${r === this.range ? "on" : ""}">${RANGE_LABEL[r]}</button>`,
      )
      .join("")}</span>`;

    const shown = this.prepOnly ? this.events.filter((e) => e.needsPrep) : this.events;
    const groups = groupByDay(shown);

    const dayHtml = groups
      .map((g) => {
        const rows = g.events
          .map((ev) => {
            const meta = [
              ev.location ? esc(ev.location) : "",
              ev.sources.length > 1 ? `${ev.sources.length} calendars` : "",
              ev.prep.signals.length > 0
                ? `prep: ${ev.prep.signals.map((s) => esc(s.sender)).join(", ")}`
                : "",
            ]
              .filter(Boolean)
              .join(" · ");
            return `<tr class="clickable" data-action="open" data-id="${esc(ev.id)}">
              <td class="meta">${esc(eventTimeLabel(ev))}</td>
              <td>${esc(ev.title)}${ev.needsPrep ? ' <span class="badge">Prep</span>' : ""}</td>
              <td class="meta">${meta}</td>
            </tr>`;
          })
          .join("");
        return `<h3 style="margin: 14px 0 4px;">${esc(g.label)}</h3>
          <table><tbody>${rows}</tbody></table>`;
      })
      .join("");

    const snapshotNote = this.snapshotAt
      ? `calendar updated ${ago(this.snapshotAt)}`
      : "no calendar poll yet";

    const body = `
      <div class="toolbar">
        ${rangeButtons}
        <button data-action="togglePrep" class="${this.prepOnly ? "on" : ""}" title="Show only meetings whose preparation window is open">Needs prep</button>
        <button data-action="refresh">↺ Refresh</button>
        <span class="meta">${snapshotNote}</span>
      </div>
      ${
        groups.length > 0
          ? dayHtml
          : this.events.length === 0 && this.snapshotAt === null
            ? '<p class="empty">No calendar adapter has reported yet. Events appear here after the calendar adapter polls.</p>'
            : this.prepOnly
              ? '<p class="empty">No meetings need preparation in this range.</p>'
              : '<p class="empty">Nothing on the calendar in this range.</p>'
      }
    `;

    this.renderPage(
      JSON.stringify({ r: this.range, p: this.prepOnly, e: this.events, s: this.snapshotAt }),
      "Calendar",
      body,
    );
  }
}
