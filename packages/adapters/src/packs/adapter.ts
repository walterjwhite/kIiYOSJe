/**
 * An adapter pack as an ordinary adapter (spec: .kiro/specs/adapter-packs).
 *
 * `PackAdapter` implements the same `Adapter` contract as the built-in sources, so the
 * pipeline, the registry, and `/health` need no special case. It owns one pack process:
 * it starts it, restarts it with backoff when it dies, and turns what it says into signals
 * with `adapter` and `account` set by the server.
 *
 * `send` exists only while the operator's send switch for this pack is on and the manifest
 * says the pack can send. With no `send`, every existing send path already refuses. The
 * rest of the gates (Direction autonomy, `MIND_SEND_ENABLED`, the pause flag, a non-empty
 * draft) are the existing ones and are not repeated here.
 */

import type {
  Adapter,
  AdapterCapabilities,
  AdapterStatus,
  NewSignal,
  OutboundDraft,
  PackManifest,
  SendResult,
} from "@mind/core";
import { logger } from "@mind/core";
import { PackProcess, type PackReportedState } from "./process.js";
import type { Platform } from "./platform.js";
import { toNewSignal } from "./protocol.js";

export interface PackAdapterDeps {
  /** The values for the manifest's credential keys, or null when one is missing. */
  readonly credentials: () => Record<string, string> | null;
  readonly settings: () => Record<string, unknown>;
  /** Writes an `events` row. Ids and counts only. */
  readonly record: (kind: string, payload: Record<string, unknown>) => void;
  readonly platform?: Platform;
  readonly execPath?: string;
  readonly sourceEnv?: NodeJS.ProcessEnv;
  /** Test hooks. */
  readonly backoffMs?: (failures: number) => number;
  readonly maxFailures?: number;
  readonly stableMs?: number;
  readonly startTimeoutMs?: number;
  readonly requestTimeoutMs?: number;
  readonly maxSignalsPerMinute?: number;
  readonly maxBadLinesPerMinute?: number;
}

const DEFAULT_BACKOFF = (failures: number): number =>
  Math.min(60_000, 1000 * 2 ** Math.max(0, failures - 1)) * (0.75 + Math.random() * 0.5);

export class PackAdapter implements Adapter {
  readonly id: string;
  readonly account = "default";
  send?: (draft: OutboundDraft) => Promise<SendResult>;

  private proc: PackProcess | undefined;
  private sink: ((signal: NewSignal) => void) | undefined;
  private wanted = false;
  private failures = 0;
  private restartTimer: NodeJS.Timeout | undefined;
  private stableTimer: NodeJS.Timeout | undefined;
  private state: AdapterStatus["state"] = "disabled";
  private reason: string | undefined;
  private lastSuccessAt: string | null = null;

  constructor(
    readonly manifest: PackManifest,
    private readonly folder: string,
    private readonly deps: PackAdapterDeps,
  ) {
    this.id = manifest.id;
  }

  get capabilities(): AdapterCapabilities {
    return { canSend: this.send !== undefined, canStream: false };
  }

  /** Turns the pack's send on or off. A pack whose manifest does not say canSend never sends. */
  setSendEnabled(on: boolean): void {
    if (on && this.manifest.canSend) this.send = (draft) => this.sendThroughPack(draft);
    else delete this.send;
    if (this.state === "ok" || this.state === "observe")
      this.state = on && this.send ? "ok" : "observe";
  }

  describe(): AdapterStatus {
    return {
      state: this.state,
      lastSuccessAt: this.lastSuccessAt,
      reason: this.reason,
      version: this.manifest.version,
      publisher: this.manifest.publisher,
    };
  }

  async start(sink: (signal: NewSignal) => void): Promise<void> {
    this.sink = sink;
    this.wanted = true;
    this.failures = 0;
    await this.launch();
  }

  async stop(): Promise<void> {
    this.wanted = false;
    clearTimeout(this.restartTimer);
    clearTimeout(this.stableTimer);
    this.restartTimer = undefined;
    const proc = this.proc;
    this.proc = undefined;
    await proc?.stop();
    this.state = "disabled";
    this.reason = undefined;
  }

  private async launch(): Promise<void> {
    const credentials = this.deps.credentials();
    if (credentials === null) {
      this.state = "not configured";
      this.reason = "credentials are missing";
      logger.info({ adapter: this.id }, "adapter pack: not configured, idle");
      return;
    }
    const proc = new PackProcess({
      id: this.id,
      manifest: this.manifest,
      folder: this.folder,
      credentials,
      settings: this.deps.settings(),
      ...(this.deps.platform ? { platform: this.deps.platform } : {}),
      ...(this.deps.execPath ? { execPath: this.deps.execPath } : {}),
      ...(this.deps.sourceEnv ? { sourceEnv: this.deps.sourceEnv } : {}),
      ...(this.deps.startTimeoutMs ? { startTimeoutMs: this.deps.startTimeoutMs } : {}),
      ...(this.deps.requestTimeoutMs ? { requestTimeoutMs: this.deps.requestTimeoutMs } : {}),
      ...(this.deps.maxSignalsPerMinute
        ? { maxSignalsPerMinute: this.deps.maxSignalsPerMinute }
        : {}),
      ...(this.deps.maxBadLinesPerMinute
        ? { maxBadLinesPerMinute: this.deps.maxBadLinesPerMinute }
        : {}),
      onSignal: (signal) => {
        this.lastSuccessAt = new Date().toISOString();
        this.sink?.(toNewSignal(signal, this.id, this.account));
      },
      onState: (state, reason) => this.onReportedState(state, reason),
      onExit: ({ requested }) => {
        if (this.proc === proc) this.proc = undefined;
        if (requested || !this.wanted) return;
        this.failures += 1;
        this.deps.record("adapter.pack_exited", {
          adapter: this.id,
          version: this.manifest.version,
        });
        this.scheduleRestart("the pack exited");
      },
      onLog: (line) => logger.debug({ adapter: this.id, pack: true, line }, "adapter pack: stderr"),
      onGuard: (kind, count) => {
        this.deps.record(`adapter.pack_${kind}`, { adapter: this.id, count });
        logger.warn({ adapter: this.id, kind, count }, "adapter pack: held back");
      },
    });
    this.proc = proc;
    try {
      await proc.start();
    } catch (err) {
      if (this.proc === proc) this.proc = undefined;
      this.failures += 1;
      this.scheduleRestart(err instanceof Error ? err.message.slice(0, 200) : "did not start");
      return;
    }
    this.state = this.send ? "ok" : "observe";
    this.reason = undefined;
    // A pack that stays up for a while is not crash-looping: forget earlier failures.
    clearTimeout(this.stableTimer);
    this.stableTimer = setTimeout(() => {
      this.failures = 0;
    }, this.deps.stableMs ?? 60_000);
    this.stableTimer.unref?.();
    this.deps.record("adapter.pack_started", { adapter: this.id, version: this.manifest.version });
  }

  private onReportedState(state: PackReportedState, reason?: string): void {
    if (state === "ok") {
      this.state = this.send ? "ok" : "observe";
      this.reason = undefined;
    } else if (state === "not_configured") {
      this.state = "not configured";
      this.reason = reason;
    } else {
      this.state = "failing";
      this.reason = reason;
    }
  }

  private scheduleRestart(why: string): void {
    if (!this.wanted) return;
    this.state = "failing";
    this.reason = why;
    if (this.failures >= (this.deps.maxFailures ?? 5)) {
      this.deps.record("adapter.pack_gave_up", { adapter: this.id, failures: this.failures });
      logger.warn({ adapter: this.id, failures: this.failures }, "adapter pack: giving up");
      return;
    }
    const delay = (this.deps.backoffMs ?? DEFAULT_BACKOFF)(this.failures);
    // One line per backoff window, not a stream.
    logger.warn(
      { adapter: this.id, retryInMs: Math.round(delay) },
      "adapter pack: restarting later",
    );
    this.restartTimer = setTimeout(() => void this.launch(), delay);
    this.restartTimer.unref?.();
  }

  private async sendThroughPack(draft: OutboundDraft): Promise<SendResult> {
    const proc = this.proc;
    if (!proc?.running) throw new Error(`${this.id}: the pack is not running`);
    const externalId = await proc.send(draft);
    this.lastSuccessAt = new Date().toISOString();
    return { externalId };
  }
}
