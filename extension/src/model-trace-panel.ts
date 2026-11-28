import * as vscode from "vscode";
import { apiFetch } from "./api-client.js";
import {
  type GoalLinks,
  localOllamaRoot,
  type RawEvent,
  type RunningCall,
  runningCalls,
  summarize,
  type TraceSummary,
} from "./trace-model.js";
import { TRACE_SCRIPT, TRACE_STYLE, TRACE_VIEWBOX } from "./trace-script.js";
import { esc, SectionPanel } from "./webview-base.js";

type TraceRange = "1h" | "4h" | "12h" | "today" | "7d" | "30d";

const RANGE_LABEL: Record<TraceRange, string> = {
  "1h": "Last hour",
  "4h": "Last 4 hours",
  "12h": "Last 12 hours",
  today: "Today",
  "7d": "7 days",
  "30d": "30 days",
};

interface SignalInfo {
  sender: string;
  subject: string | null;
  thoughtId: string | null;
}

/**
 * Model Trace — an interactive graph of where model calls go. Built from the
 * `ai.calls` recorded on every signal.processed event, so it shows what
 * actually happened rather than what is configured. The "Check Ollama" button
 * also asks a local Ollama server which models are installed and loaded.
 */
export class ModelTracePanel extends SectionPanel {
  private static current: ModelTracePanel | undefined;
  private range: TraceRange = "today";
  private live = true;
  private summary: TraceSummary | undefined;
  private loadError: string | undefined;
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;

  static show(): void {
    if (ModelTracePanel.current) {
      ModelTracePanel.current.reveal();
      return;
    }
    ModelTracePanel.current = new ModelTracePanel();
  }

  private constructor() {
    super("mind.modelTrace", "Model Trace — mind");
    this.renderShell();
    // Live: reload when a signal is processed or a model call starts or ends
    // (live-events.ts), instead of asking the server every few seconds.
    this.followEvents(["signal.processed", "ai.call."], () => {
      if (this.live) void this.load();
    });
  }

  protected onDispose(): void {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    ModelTracePanel.current = undefined;
  }

  protected onMessage(msg: unknown): void {
    const m = msg as { command?: string; range?: TraceRange; id?: string };
    if (m.command === "ready" || m.command === "refresh") void this.load();
    else if (m.command === "setRange" && m.range && m.range in RANGE_LABEL) {
      this.range = m.range;
      this.renderShell();
    } else if (m.command === "toggleLive") this.setLive(!this.live);
    else if (m.command === "ping") void this.ping();
    else if (m.command === "open" && m.id) vscode.commands.executeCommand("mind.signal.open", m.id);
  }

  private setLive(on: boolean): void {
    this.live = on;
    this.renderShell();
  }

  /** Model calls asked for in the last hour that have not finished yet. Never blocks the graph. */
  private async running(): Promise<RunningCall[]> {
    try {
      const [started, finished] = await Promise.all([
        apiFetch<RawEvent[]>("/events?kind=ai.call.started&range=1h&limit=200"),
        apiFetch<RawEvent[]>("/events?kind=ai.call.finished&range=1h&limit=200"),
      ]);
      return runningCalls(started, finished, Date.now());
    } catch {
      return [];
    }
  }

  private async load(): Promise<void> {
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = undefined;
    }
    try {
      const events = await apiFetch<RawEvent[]>(
        `/events?kind=signal.processed&range=${this.range}&limit=1000`,
      );
      const signals = await this.signalLookup();
      this.summary = summarize(events, await this.goalLinks(signals));
      this.loadError = undefined;
      const running = await this.running();
      void this.panel.webview.postMessage({
        type: "data",
        summary: this.summary,
        signals,
        live: this.live,
        running,
      });
      // A call can run for minutes with no events in between; keep the
      // "Running now" list and elapsed times fresh while any are in flight.
      if (this.live && running.length > 0) {
        this.refreshTimer = setTimeout(() => {
          this.refreshTimer = undefined;
          void this.load();
        }, 5000);
      }
    } catch (err) {
      this.loadError = String(err);
      void this.panel.webview.postMessage({
        type: "ping",
        result: { lines: [{ text: this.loadError, bad: true }] },
      });
    }
  }

  /** Who and what each processed signal was, so a row can say more than an id. Never blocks the graph. */
  private async signalLookup(): Promise<Record<string, SignalInfo>> {
    try {
      const rows = await apiFetch<
        { id: string; sender: string; subject: string | null; thoughtId: string | null }[]
      >(`/signals?range=${this.range}`);
      return Object.fromEntries(
        rows.map((r) => [
          r.id,
          { sender: r.sender, subject: r.subject, thoughtId: r.thoughtId ?? null },
        ]),
      );
    } catch {
      return {};
    }
  }

  /** The goal each signal is linked to now. Signals that are not stored or not linked are left out. */
  private async goalLinks(signals: Record<string, SignalInfo>): Promise<GoalLinks> {
    try {
      const goals = await apiFetch<{ id: string; title: string }[]>("/thoughts?state=goal");
      const byId = new Map(goals.map((g) => [g.id, g]));
      const links: Record<string, { id: string; title: string }> = {};
      for (const [signalId, info] of Object.entries(signals)) {
        const goal = info.thoughtId ? byId.get(info.thoughtId) : undefined;
        if (goal) links[signalId] = { id: goal.id, title: goal.title };
      }
      return links;
    } catch {
      return {};
    }
  }

  /** Asks a local Ollama server what is installed and loaded. Remote hosts are never contacted. */
  private async ping(): Promise<void> {
    const lines: { text: string; bad?: boolean }[] = [];
    const used = [...new Set((this.summary?.calls ?? []).map((c) => c.model))];
    const endpoint = this.summary?.calls[0]?.endpoint ?? null;
    const root = localOllamaRoot(endpoint);
    if (!root) {
      lines.push({
        text: `The configured endpoint (${endpoint ?? "none"}) is not on this machine, so it was not contacted.`,
        bad: true,
      });
    } else {
      try {
        const get = async <T>(p: string): Promise<T> => {
          const res = await fetch(root + p, { signal: AbortSignal.timeout(3000) });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return (await res.json()) as T;
        };
        const tags = await get<{ models?: { name: string }[] }>("/api/tags");
        const ps = await get<{
          models?: { name: string; size_vram?: number; context_length?: number }[];
        }>("/api/ps");
        const installed = (tags.models ?? []).map((m) => m.name);
        lines.push({ text: `Ollama is answering at ${root}.` });
        lines.push({ text: `Installed: ${installed.join(", ") || "nothing"}` });
        const running = ps.models ?? [];
        lines.push({
          text: running.length
            ? `Loaded in memory now: ${running.map((m) => m.name + (m.size_vram ? " (on GPU)" : " (CPU)") + (m.context_length ? `, ${m.context_length} token window` : "")).join(", ")}`
            : "No model is loaded right now. Ollama unloads idle models after a few minutes, so this is normal when nothing ran recently.",
        });
        for (const m of used) {
          if (!installed.includes(m))
            lines.push({
              text: `Model "${m}" appears in recent calls but is not installed.`,
              bad: true,
            });
        }
      } catch (err) {
        lines.push({ text: `Could not reach Ollama at ${root}: ${String(err)}`, bad: true });
      }
    }
    void this.panel.webview.postMessage({ type: "ping", result: { lines } });
  }

  private renderShell(): void {
    if (this.isDisposed) return;
    const rangeButtons = `<span class="seg">${(Object.keys(RANGE_LABEL) as TraceRange[])
      .map(
        (r) =>
          `<button data-action="setRange" data-range="${r}" class="${r === this.range ? "on" : ""}">${RANGE_LABEL[r]}</button>`,
      )
      .join("")}</span>`;
    const body = `
      <div class="toolbar">
        ${rangeButtons}
        <button data-action="refresh">↺ Refresh</button>
        <button id="replay">▶ Replay</button>
        <button data-action="toggleLive" class="${this.live ? "live-on" : ""}">${this.live ? "● Live" : "○ Live"}</button>
        <button data-action="ping">Check Ollama</button>
      </div>
      <div id="verdict"><strong></strong></div>
      <div id="stats" class="stats"></div>
      <div id="graph-wrap">
        <svg id="graph" viewBox="0 0 ${TRACE_VIEWBOX.width} ${TRACE_VIEWBOX.height}" role="img" aria-label="Model call flow graph"></svg>
      </div>
      <div id="ping" class="meta"></div>
      <div id="running"></div>
      <div id="calls"></div>
      <noscript>${esc("Scripts are disabled.")}</noscript>
    `;
    this.panel.webview.html = this.shell("Model Trace", body, TRACE_STYLE, TRACE_SCRIPT);
  }
}
