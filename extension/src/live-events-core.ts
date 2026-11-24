/**
 * The parts of live refresh that need no VS Code API, so they are unit-tested:
 * reading Server-Sent Events, matching event kinds, and deciding when a panel
 * reloads. See live-events.ts.
 */

export interface SseEvent {
  id: string | undefined;
  event: string;
  data: string;
}

/** Incremental Server-Sent Events reader: push text as it arrives, get whole events back. */
export class SseParser {
  private buffer = "";

  push(chunk: string): SseEvent[] {
    this.buffer += chunk.replace(/\r\n/g, "\n");
    const out: SseEvent[] = [];
    let end = this.buffer.indexOf("\n\n");
    while (end >= 0) {
      const block = this.buffer.slice(0, end);
      this.buffer = this.buffer.slice(end + 2);
      const parsed = parseBlock(block);
      if (parsed) out.push(parsed);
      end = this.buffer.indexOf("\n\n");
    }
    return out;
  }
}

function parseBlock(block: string): SseEvent | null {
  let id: string | undefined;
  let event = "message";
  const data: string[] = [];
  for (const line of block.split("\n")) {
    if (line === "" || line.startsWith(":")) continue;
    const colon = line.indexOf(":");
    const field = colon < 0 ? line : line.slice(0, colon);
    const value = colon < 0 ? "" : line.slice(colon + 1).replace(/^ /, "");
    if (field === "id") id = value;
    else if (field === "event") event = value;
    else if (field === "data") data.push(value);
  }
  return data.length === 0 && event === "message" ? null : { id, event, data: data.join("\n") };
}

/**
 * Whether `kind` is one a panel follows. A pattern is an exact kind
 * (`signal.processed`), a prefix ending in a dot (`signal.`), or `*`.
 */
export function matchesKind(patterns: readonly string[], kind: string): boolean {
  return patterns.some((p) => p === "*" || p === kind || (p.endsWith(".") && kind.startsWith(p)));
}

/**
 * Decides when a panel reloads. A burst of events becomes one reload after
 * `delayMs`. A hidden panel is only marked stale and reloads once when shown, so
 * a panel nobody is looking at costs nothing.
 */
export class RefreshGate {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stale = false;
  private disposed = false;

  constructor(
    private readonly reload: () => void,
    private readonly visible: () => boolean,
    private readonly delayMs = 500,
  ) {}

  /** Something the panel shows has changed. */
  notify(): void {
    if (this.disposed) return;
    if (!this.visible()) {
      this.stale = true;
      return;
    }
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (!this.disposed) this.reload();
    }, this.delayMs);
  }

  /** The panel became visible: catch up if anything changed while hidden. */
  shown(): void {
    if (this.disposed || !this.stale) return;
    this.stale = false;
    this.reload();
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }
}
