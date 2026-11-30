/**
 * One live connection for the whole extension: `GET /stream/events?kindsOnly=1`
 * (Server-Sent Events). Each event's kind is passed to the open panels that
 * follow it; a panel decides when to reload (RefreshGate in live-events-core.ts).
 *
 * - Connects when the first panel subscribes and closes when the last one goes.
 * - Starts from "now", and after a drop resumes from the last event id
 *   (`Last-Event-ID`), so nothing is missed or repeated.
 * - Reconnects with a growing wait (1 s doubling to 30 s) while the server is down.
 * - Carries kinds, ids, and times only: no event payload crosses this connection.
 */

import { readToken, serverTrustsToken, serverUrl } from "./api-client.js";
import { SseParser } from "./live-events-core.js";

type Listener = (kind: string) => void;

const FIRST_RETRY_MS = 1_000;
const MAX_RETRY_MS = 30_000;

class LiveEvents {
  private readonly listeners = new Set<Listener>();
  private abort: AbortController | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private retryMs = FIRST_RETRY_MS;
  private lastId: string | undefined;
  private since: string | undefined;

  /** Reconnect from now, for example after the server address changed. */
  restart(): void {
    if (this.listeners.size === 0) return;
    this.close();
    this.open();
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    if (this.listeners.size === 1) this.open();
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) this.close();
    };
  }

  private open(): void {
    this.since = new Date().toISOString();
    void this.connect();
  }

  private close(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    this.abort?.abort();
    this.abort = undefined;
    this.lastId = undefined;
  }

  private async connect(): Promise<void> {
    if (this.listeners.size === 0) return;
    const token = readToken();
    if (!token) {
      this.retry();
      return;
    }
    const abort = new AbortController();
    this.abort = abort;
    const query = this.lastId
      ? ""
      : `&since=${encodeURIComponent(this.since ?? new Date().toISOString())}`;
    try {
      const res = await fetch(`${serverUrl()}/stream/events?kindsOnly=1${query}`, {
        headers: {
          ...(serverTrustsToken() ? { Authorization: `Bearer ${token}` } : {}),
          Accept: "text/event-stream",
          ...(this.lastId ? { "Last-Event-ID": this.lastId } : {}),
        },
        signal: abort.signal,
      });
      if (!res.ok || !res.body) throw new Error(`stream ${res.status}`);
      this.retryMs = FIRST_RETRY_MS;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      const parser = new SseParser();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        for (const ev of parser.push(decoder.decode(value, { stream: true }))) {
          if (ev.id) this.lastId = ev.id;
          if (ev.event !== "audit") continue;
          let kind: unknown;
          try {
            kind = (JSON.parse(ev.data) as { kind?: unknown }).kind;
          } catch {
            continue;
          }
          if (typeof kind !== "string") continue;
          for (const listener of this.listeners) {
            try {
              listener(kind);
            } catch {
              /* one panel must not stop the others */
            }
          }
        }
      }
    } catch {
      if (abort.signal.aborted) return;
    }
    if (this.abort === abort) this.retry();
  }

  private retry(): void {
    if (this.listeners.size === 0 || this.retryTimer) return;
    const wait = this.retryMs;
    this.retryMs = Math.min(this.retryMs * 2, MAX_RETRY_MS);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      void this.connect();
    }, wait);
  }
}

export const liveEvents = new LiveEvents();
