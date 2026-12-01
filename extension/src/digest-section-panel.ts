import * as vscode from "vscode";
import { apiFetch } from "./api-client.js";
import {
  ackDigestSignal,
  dismissDigestItems,
  markDigestRead,
  restoreAllMoved,
  restoreMovedEmail,
  unfileDigestSignal,
} from "./digest-actions.js";
import {
  digestQuery,
  getDigestRange,
  isDigestRange,
  rangeButtonsHtml,
  setDigestRange,
} from "./digest-range.js";
import {
  type Digest,
  filedMailSection,
  movedToTrashSection,
  newSignalsSection,
} from "./digest-view.js";
import { QueuePanel } from "./queue-panel.js";
import { type Resolution, recentMoves } from "./resolutions.js";
import { renderTimeSensitive } from "./time-sensitive-view.js";
import { esc, SectionPanel } from "./webview-base.js";

export type DigestSectionId = "timeSensitive" | "newSignals" | "filed" | "moved";

const SECTIONS: Record<DigestSectionId, { label: string; empty: string }> = {
  timeSensitive: {
    label: "Time-sensitive",
    empty: "Nothing time-sensitive right now.",
  },
  newSignals: {
    label: "New signals",
    empty: "No new signals for your goals in Later.",
  },
  filed: {
    label: "Filed",
    empty: "Nothing filed. Adverts, news, and newsletters that need nothing from you wait here.",
  },
  moved: {
    label: "Removed",
    empty: "Nothing removed in the last day.",
  },
};

/**
 * One Digest section on its own page, opened from the sidebar's Digest group.
 * The Overview (digest-panel.ts) shows everything; these show one section with
 * its own bulk action — Dismiss all, Mark all read, or Restore all — so a
 * section can be cleared without scrolling past the others.
 */
export class DigestSectionPanel extends SectionPanel {
  private static readonly panels = new Map<DigestSectionId, DigestSectionPanel>();

  private digest: Digest = {
    forYou: [],
    news: [],
    adverts: [],
    total: 0,
    timeSensitive: [],
    newSignals: [],
    suggestions: [],
  };
  private moved: Resolution[] = [];
  private loadError: string | undefined;

  static show(section: DigestSectionId): void {
    const existing = DigestSectionPanel.panels.get(section);
    if (existing) {
      existing.reveal();
      void existing.load();
      return;
    }
    DigestSectionPanel.panels.set(section, new DigestSectionPanel(section));
  }

  private constructor(private readonly section: DigestSectionId) {
    super(`mind.digest.${section}`, `Digest — ${SECTIONS[section].label}`);
    // Reload when the server records something shown here (live-events.ts).
    this.followEvents(
      [
        "signal.processed",
        "signal.unfiled",
        "digest.",
        "signal.trashed",
        "signal.trash_restored",
        "conversation.expired",
      ],
      () => void this.load(),
    );
    this.load();
  }

  protected onDispose(): void {
    DigestSectionPanel.panels.delete(this.section);
  }

  protected onMessage(msg: unknown): void {
    const m = msg as { command?: string; id?: string; range?: string };
    if (m.command === "refresh") void this.load();
    else if (m.command === "setRange" && isDigestRange(m.range)) {
      setDigestRange(m.range);
      void this.load();
    } else if (m.command === "markRead") void this.markRead();
    else if (m.command === "dismissAll") void this.dismissAll();
    else if (m.command === "restoreAll") void this.restoreAll();
    else if (m.command === "clearMoved") void this.clearMoved();
    else if (m.command === "open" && m.id) {
      void vscode.commands.executeCommand("mind.signal.open", m.id);
    } else if (m.command === "unfile" && m.id) void this.unfile(m.id);
    else if (m.command === "restore" && m.id) void this.restore(m.id);
    else if (m.command === "ack" && m.id) void this.ack(m.id);
    else if (m.command === "dismiss" && m.id) void this.dismiss(m.id);
    else if (m.command === "goal" && m.id) {
      void vscode.commands.executeCommand("mind.goal.open", m.id);
    }
  }

  private sectionHtml(): string {
    const d = this.digest;
    switch (this.section) {
      case "timeSensitive":
        return renderTimeSensitive(d.timeSensitive);
      case "newSignals":
        return newSignalsSection(d.newSignals);
      case "filed":
        return filedMailSection(d);
      case "moved":
        return movedToTrashSection(this.moved);
    }
  }

  private isEmpty(): boolean {
    const d = this.digest;
    switch (this.section) {
      case "timeSensitive":
        return d.timeSensitive.length === 0;
      case "newSignals":
        return d.newSignals.length === 0;
      case "filed":
        return d.total === 0;
      case "moved":
        return this.moved.length === 0;
    }
  }

  /** The section's bulk action, or nothing for New signals (there is nothing to clear). */
  private bulkButton(): string {
    const d = this.digest;
    switch (this.section) {
      case "timeSensitive":
        return `<button data-action="dismissAll"${d.timeSensitive.length === 0 ? " disabled" : ""} title="Hide every item here. The meetings, conversations, and goals are untouched.">Dismiss all</button>`;
      case "filed":
        return `<button data-action="markRead"${d.total === 0 ? " disabled" : ""}>Mark all read</button>`;
      case "moved":
        return `<button data-action="restoreAll"${this.moved.length === 0 ? " disabled" : ""} title="Take every listed email back out of Trash.">Restore all</button>
          <button data-action="clearMoved"${this.moved.length === 0 ? " disabled" : ""} title="Remove every entry — you have seen them. The emails stay in Gmail's Trash.">Clear all</button>`;
      case "newSignals":
        return "";
    }
  }

  private async load(): Promise<void> {
    try {
      this.digest = await apiFetch<Digest>(digestQuery());
      this.loadError = undefined;
    } catch (err) {
      this.loadError = String(err);
    }
    // Only the Removed section needs the resolutions list.
    this.moved =
      this.section === "moved"
        ? recentMoves(await apiFetch<Resolution[]>("/resolutions").catch(() => []), Date.now())
        : [];
    this.render();
  }

  private async dismiss(id: string): Promise<void> {
    await dismissDigestItems([id]);
    await this.load();
  }

  private async dismissAll(): Promise<void> {
    await dismissDigestItems(this.digest.timeSensitive.map((i) => i.id));
    await this.load();
  }

  private async ack(id: string): Promise<void> {
    await ackDigestSignal(id);
    await this.load();
  }

  private async unfile(id: string): Promise<void> {
    await unfileDigestSignal(id);
    QueuePanel.refreshIfOpen();
    await this.load();
  }

  private async markRead(): Promise<void> {
    await markDigestRead();
    await this.load();
  }

  private async restore(id: string): Promise<void> {
    if (!this.moved.some((r) => r.id === id)) return;
    await restoreMovedEmail(id);
    await this.load();
  }

  private async restoreAll(): Promise<void> {
    await restoreAllMoved(this.moved);
    await this.load();
  }

  /** Clears every moved entry from the log. The emails stay in Gmail's Trash. */
  private async clearMoved(): Promise<void> {
    await dismissDigestItems(this.moved.map((r) => r.id));
    await this.load();
  }

  private render(): void {
    if (this.loadError) {
      this.renderPage(
        `err:${this.loadError}:${this.section}`,
        "Digest",
        `<p class="danger">Can't reach the mind server.</p>
         <p class="sub">${esc(this.loadError)}</p>
         <button data-action="refresh">↺ Retry</button>`,
      );
      return;
    }
    const meta = SECTIONS[this.section];
    const body = `
      <div class="toolbar">
        ${rangeButtonsHtml()}
        <button data-action="refresh">↺ Refresh</button>
        ${this.bulkButton()}
      </div>
      ${
        this.isEmpty()
          ? `<h2>${esc(meta.label)}</h2><p class="empty">${esc(meta.empty)}</p>`
          : this.sectionHtml()
      }`;
    this.renderPage(
      JSON.stringify({ s: this.section, r: getDigestRange(), d: this.digest, m: this.moved }),
      "Digest",
      body,
    );
  }
}
