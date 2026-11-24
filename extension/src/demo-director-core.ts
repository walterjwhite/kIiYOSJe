/**
 * The demo director's message, read and checked with no editor API (so it is
 * unit-tested). The recorder writes one per shot; see demo-director.ts.
 *
 * Only known step shapes pass: `command` (mind's own commands only), page steps
 * that point at, highlight, click, hover, drag, or scroll to an element, `wait`,
 * and `stage` (done by the recorder, ignored here). The server must be on this
 * machine. Anything else and the whole message is refused.
 */

export interface Target {
  readonly selector: string;
  /** Only elements whose text contains this. */
  readonly text?: string;
  /** Which match, from 0. */
  readonly nth?: number;
}

export type Step =
  | { at: number; do: "command"; command: string }
  | {
      at: number;
      do: "point" | "highlight" | "click" | "hover" | "scroll";
      target: Target;
      seconds?: number;
    }
  | { at: number; do: "drag"; from: Target; to: Target }
  | { at: number; do: "wait" }
  | { at: number; do: "stage"; what: string };

export interface ControlMessage {
  readonly seq: number;
  readonly shot: string;
  readonly serverUrl?: string;
  readonly steps: readonly Step[];
}

const PAGE_STEPS = new Set(["point", "highlight", "click", "hover", "scroll"]);

function target(raw: unknown): Target | null {
  if (!raw || typeof raw !== "object") return null;
  const t = raw as Record<string, unknown>;
  if (typeof t["selector"] !== "string" || t["selector"].length === 0 || t["selector"].length > 200)
    return null;
  if (t["text"] !== undefined && (typeof t["text"] !== "string" || t["text"].length > 200))
    return null;
  if (t["nth"] !== undefined && (!Number.isInteger(t["nth"]) || (t["nth"] as number) < 0))
    return null;
  return {
    selector: t["selector"],
    ...(typeof t["text"] === "string" ? { text: t["text"] } : {}),
    ...(typeof t["nth"] === "number" ? { nth: t["nth"] } : {}),
  };
}

function step(raw: unknown): Step | null {
  if (!raw || typeof raw !== "object") return null;
  const s = raw as Record<string, unknown>;
  const at = s["at"];
  if (typeof at !== "number" || !Number.isFinite(at) || at < 0 || at > 600) return null;
  const kind = s["do"];
  if (kind === "command") {
    const command = s["command"];
    return typeof command === "string" && /^mind\.[A-Za-z0-9.]+$/.test(command)
      ? { at, do: "command", command }
      : null;
  }
  if (typeof kind === "string" && PAGE_STEPS.has(kind)) {
    const t = target(s["target"]);
    if (!t) return null;
    const seconds = s["seconds"];
    return {
      at,
      do: kind as "point" | "highlight" | "click" | "hover" | "scroll",
      target: t,
      ...(typeof seconds === "number" && seconds > 0 && seconds <= 30 ? { seconds } : {}),
    };
  }
  if (kind === "drag") {
    const from = target(s["from"]);
    const to = target(s["to"]);
    return from && to ? { at, do: "drag", from, to } : null;
  }
  if (kind === "wait") return { at, do: "wait" };
  if (kind === "stage") {
    return typeof s["what"] === "string" ? { at, do: "stage", what: s["what"] } : null;
  }
  return null;
}

function loopback(url: unknown): url is string {
  if (typeof url !== "string") return false;
  try {
    const u = new URL(url);
    return u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost");
  } catch {
    return false;
  }
}

export function parseControl(text: string): ControlMessage | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Record<string, unknown>;
  if (!Number.isInteger(m["seq"]) || typeof m["shot"] !== "string" || !Array.isArray(m["steps"]))
    return null;
  if (m["serverUrl"] !== undefined && !loopback(m["serverUrl"])) return null;
  const steps: Step[] = [];
  for (const s of m["steps"]) {
    const parsed = step(s);
    if (!parsed) return null;
    steps.push(parsed);
  }
  steps.sort((a, b) => a.at - b.at);
  return {
    seq: m["seq"] as number,
    shot: m["shot"],
    ...(typeof m["serverUrl"] === "string" ? { serverUrl: m["serverUrl"] } : {}),
    steps,
  };
}

/**
 * What the director writes to `demo-director.ack` once it starts a shot, so the
 * recorder can tell a playing director from one that never turned on.
 */
export function ackMessage(seq: number): string {
  return JSON.stringify({ seq });
}

/** The seq in an ack file, or null if it is not one. */
export function parseAck(text: string): number | null {
  try {
    const raw: unknown = JSON.parse(text);
    if (raw && typeof raw === "object") {
      const seq = (raw as Record<string, unknown>)["seq"];
      if (Number.isInteger(seq)) return seq as number;
    }
  } catch {
    // not JSON
  }
  return null;
}
