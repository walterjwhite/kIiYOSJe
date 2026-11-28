import * as vscode from "vscode";
import { apiFetch } from "./api-client.js";
import { ago, channelLabel } from "./format.js";
import { acknowledgeSignal } from "./queue-actions.js";
import { QueuePanel } from "./queue-panel.js";
import { type Resolution, recentMoves, resolutionWhat } from "./resolutions.js";
import { renderTimeSensitive, type TimeSensitiveView } from "./time-sensitive-view.js";
import { esc, SectionPanel } from "./webview-base.js";

interface DigestItem {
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
interface GoalSignal {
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

interface Digest {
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

/**
 * Digest — what was filed instead of reaching the Queue: adverts, news, and
 * newsletters that needed nothing. Opened when the operator chooses, typically
 * at the end of the day. Items matching the operator's interests come first,
 * muted ones last, and nothing is removed. Reading the digest marks it read.
 *
 * It also lists mail mind moved to Trash in the last day, with Restore. That is
 * news, not a decision, so it waits here instead of in the Queue.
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
    const m = msg as { command?: string; id?: string };
    if (m.command === "refresh") void this.load();
    else if (m.command === "summarize") void this.summarize();
    else if (m.command === "markRead") void this.markRead();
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

  /** Hides one time-sensitive item. The meeting, conversation, or Thought itself is untouched. */
  private async dismiss(id: string): Promise<void> {
    try {
      await apiFetch("/digest/dismiss", { method: "POST", body: JSON.stringify({ ids: [id] }) });
    } catch (err) {
      vscode.window.showErrorMessage(`mind: could not dismiss it. ${String(err)}`);
    }
    await this.load();
  }

  /** Marks one signal handled. It leaves the Digest; nothing else changes. */
  private async ack(id: string): Promise<void> {
    try {
      await acknowledgeSignal(id);
    } catch (err) {
      vscode.window.showErrorMessage(`mind: could not acknowledge it. ${String(err)}`);
    }
    await this.load();
  }

  /** Takes a message mind moved to Trash back out. Only a move listed here can be restored. */
  private async restore(id: string): Promise<void> {
    if (!this.moved.some((r) => r.id === id)) return;
    try {
      await apiFetch(`/resolutions/${encodeURIComponent(id)}/restore`, { method: "POST" });
    } catch (err) {
      vscode.window.showErrorMessage(`mind: could not restore it. ${String(err).slice(0, 300)}`);
    }
    await this.load();
  }

  private async load(): Promise<void> {
    try {
      this.digest = await apiFetch<Digest>("/digest");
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
    try {
      await apiFetch("/digest/read", { method: "POST", body: JSON.stringify({}) });
    } catch (err) {
      vscode.window.showErrorMessage(`mind: could not mark the digest read. ${String(err)}`);
    }
    await this.load();
  }

  private async unfile(id: string): Promise<void> {
    try {
      await apiFetch(`/digest/${encodeURIComponent(id)}/unfile`, { method: "POST" });
    } catch (err) {
      vscode.window.showErrorMessage(`mind: could not move it to the Queue. ${String(err)}`);
    }
    QueuePanel.refreshIfOpen();
    await this.load();
  }

  private card(item: DigestItem): string {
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

  /**
   * A signal that arrived for a Later goal. Clicking the signal opens its
   * details; the goal name on the right opens the goal.
   */
  private goalSignalCard(s: GoalSignal): string {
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

  private movedCard(r: Resolution): string {
    return `<div class="card">
      <div><strong>${esc(r.subject ?? "(no subject)")}</strong></div>
      <div class="meta">${esc([r.sender, resolutionWhat(r), r.movedAt ? `moved ${ago(r.movedAt)}` : ""].filter(Boolean).join(" · "))}</div>
      <div class="toolbar" style="margin: 6px 0 0;">
        <button data-action="restore" data-id="${esc(r.id)}" title="Take it back out of Trash. Gmail keeps Trash for 30 days.">Restore</button>
      </div>
    </div>`;
  }

  private render(): void {
    if (this.isDisposed) return;
    if (this.loadError) {
      this.panel.webview.html = this.shell(
        "Digest",
        `<p class="danger">Can't reach the mind server.</p>
         <p class="sub">${esc(this.loadError)}</p>
         <button data-action="refresh">↺ Retry</button>`,
      );
      return;
    }
    const d = this.digest;
    const section = (title: string, hint: string, items: DigestItem[]) =>
      items.length === 0
        ? ""
        : `<h2>${esc(title)}</h2><p class="sub">${esc(hint)}</p>${items.map((i) => this.card(i)).join("")}`;

    const body = `
      <p class="sub">Adverts, news, and newsletters that needed nothing from you were put here instead of the Queue. Nothing is pushed. Read it when you like, then mark it read.</p>
      <div class="toolbar">
        <button data-action="refresh">↺ Refresh</button>
        <button data-action="summarize"${this.busy || d.forYou.length === 0 ? " disabled" : ""}>${this.busy ? "Summarizing…" : "Summarize For you"}</button>
        <button data-action="markRead"${d.total === 0 ? " disabled" : ""}>Mark all read</button>
      </div>
      ${
        d.total === 0 &&
        this.moved.length === 0 &&
        d.timeSensitive.length === 0 &&
        d.newSignals.length === 0
          ? '<p class="empty">Nothing waiting. Anything filed will appear here.</p>'
          : [
              renderTimeSensitive(d.timeSensitive),
              d.newSignals.length === 0
                ? ""
                : `<h2>New signals</h2><p class="sub">Signals that arrived for goals in Later. Open a signal for its details, or the goal name for the goal.</p>${d.newSignals.map((s) => this.goalSignalCard(s)).join("")}`,
              section(
                "For you",
                "These match your interests (Settings, Adverts, news, and newsletters).",
                d.forYou,
              ),
              section("News and newsletters", "Everything else that is not an advert.", d.news),
              section("Adverts", "", d.adverts),
              this.moved.length === 0
                ? ""
                : `<h2>Moved to Trash</h2><p class="sub">Notification emails whose pull request or issue closed, moved in the last day. Restore brings one back; Gmail keeps Trash for 30 days.</p>${this.moved.map((r) => this.movedCard(r)).join("")}`,
            ].join("")
      }`;
    this.panel.webview.html = this.shell("Digest", body);
  }
}
