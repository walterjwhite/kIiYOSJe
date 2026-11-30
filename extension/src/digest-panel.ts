import * as vscode from "vscode";
import { apiFetch } from "./api-client.js";
import {
  ackDigestSignal,
  dismissDigestItems,
  markDigestRead,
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
import { type Digest, digestSections } from "./digest-view.js";
import { QueuePanel } from "./queue-panel.js";
import { type Resolution, recentMoves } from "./resolutions.js";
import { esc, SectionPanel } from "./webview-base.js";

/**
 * Digest — what was filed instead of reaching the Queue: adverts, news, and
 * newsletters that needed nothing. Opened when the operator chooses, typically
 * at the end of the day. Items matching the operator's interests come first,
 * muted ones last, and nothing is removed. Reading the digest marks it read.
 *
 * It also lists items mind moved out of the way in the last day, with Restore. That is
 * news, not a decision, so it waits here instead of in the Queue.
 *
 * This is the Overview: every section on one page. The sidebar's Digest group
 * also opens each section on its own (digest-section-panel.ts).
 */
export class DigestPanel extends SectionPanel {
  private static current: DigestPanel | undefined;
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
  private busy = false;

  static show(): void {
    if (DigestPanel.current) {
      DigestPanel.current.reveal();
      DigestPanel.current.load();
      return;
    }
    DigestPanel.current = new DigestPanel();
  }

  private constructor() {
    super("mind.digest", "Digest — mind");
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
    DigestPanel.current = undefined;
  }

  protected onMessage(msg: unknown): void {
    const m = msg as { command?: string; id?: string; url?: unknown; range?: string };
    if (m.command === "refresh") void this.load();
    else if (m.command === "setRange" && isDigestRange(m.range)) {
      setDigestRange(m.range);
      void this.load();
    } else if (m.command === "summarize") void this.summarize();
    else if (m.command === "markRead") void this.markRead();
    else if (m.command === "open" && m.id) {
      void vscode.commands.executeCommand("mind.signal.open", m.id);
    } else if (m.command === "unfile" && m.id) void this.unfile(m.id);
    else if (m.command === "restore" && m.id) void this.restore(m.id);
    else if (m.command === "ack" && m.id) void this.ack(m.id);
    else if (m.command === "dismiss" && m.id) void this.dismiss(m.id);
    else if (m.command === "openUrl" && typeof m.url === "string") {
      // Advisory links only ever come from findUnsubscribeUrl (https?://), but
      // check again here — the webview is not a trusted source.
      try {
        const uri = vscode.Uri.parse(m.url, true);
        if (uri.scheme === "https" || uri.scheme === "http") {
          void vscode.env.openExternal(uri);
        }
      } catch {
        // not a URL; ignore
      }
    } else if (m.command === "goal" && m.id) {
      void vscode.commands.executeCommand("mind.goal.open", m.id);
    }
  }

  /** Hides one time-sensitive item. The meeting, conversation, or Thought itself is untouched. */
  private async dismiss(id: string): Promise<void> {
    await dismissDigestItems([id]);
    await this.load();
  }

  /** Marks one signal handled. It leaves the Digest; nothing else changes. */
  private async ack(id: string): Promise<void> {
    await ackDigestSignal(id);
    await this.load();
  }

  /** Takes a message mind moved to Trash back out. Only a move listed here can be restored. */
  private async restore(id: string): Promise<void> {
    if (!this.moved.some((r) => r.id === id)) return;
    await restoreMovedEmail(id);
    await this.load();
  }

  private async load(): Promise<void> {
    try {
      this.digest = await apiFetch<Digest>(digestQuery());
      this.loadError = undefined;
    } catch (err) {
      this.loadError = String(err);
    }
    // The moved-mail list is a courtesy: if it cannot be read, the rest still shows.
    this.moved = recentMoves(
      await apiFetch<Resolution[]>("/resolutions").catch(() => []),
      Date.now(),
    );
    this.render();
  }

  private async summarize(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.render();
    try {
      const r = await apiFetch<{ summarized: number; reason?: string }>("/digest/summarize", {
        method: "POST",
        body: JSON.stringify({}),
      });
      if (r.reason) vscode.window.showInformationMessage(`mind: ${r.reason}`);
      else if (r.summarized === 0) {
        vscode.window.showInformationMessage(
          "mind: nothing to summarize. Add interests in Settings to choose what gets a summary.",
        );
      }
    } catch (err) {
      vscode.window.showErrorMessage(`mind: could not summarize. ${String(err)}`);
    }
    this.busy = false;
    await this.load();
  }

  private async markRead(): Promise<void> {
    await markDigestRead();
    await this.load();
  }

  private async unfile(id: string): Promise<void> {
    await unfileDigestSignal(id);
    QueuePanel.refreshIfOpen();
    await this.load();
  }

  private render(): void {
    if (this.isDisposed) return;
    if (this.loadError) {
      this.renderPage(
        `err:${this.loadError}`,
        "Digest",
        `<p class="danger">Can't reach the mind server.</p>
         <p class="sub">${esc(this.loadError)}</p>
         <button data-action="refresh">↺ Retry</button>`,
      );
      return;
    }
    const d = this.digest;
    const empty =
      d.total === 0 &&
      this.moved.length === 0 &&
      d.timeSensitive.length === 0 &&
      d.newSignals.length === 0 &&
      d.suggestions.length === 0;

    const body = `
      <p class="sub">Adverts, news, and newsletters that needed nothing from you were put here instead of the Queue. Nothing is pushed. Read it when you like, then mark it read.</p>
      <div class="toolbar">
        ${rangeButtonsHtml()}
        <button data-action="refresh">↺ Refresh</button>
        <button data-action="summarize"${this.busy || d.forYou.length === 0 ? " disabled" : ""}>${this.busy ? "Summarizing…" : "Summarize For you"}</button>
        <button data-action="markRead"${d.total === 0 ? " disabled" : ""}>Mark all read</button>
      </div>
      ${empty ? '<p class="empty">Nothing waiting. Anything filed will appear here.</p>' : digestSections(d, this.moved)}`;
    this.renderPage(
      JSON.stringify({ r: getDigestRange(), d: this.digest, m: this.moved, busy: this.busy }),
      "Digest",
      body,
    );
  }
}
