/**
 * One adapter pack process (spec: .kiro/specs/adapter-packs, requirements 4 and 5).
 *
 * The pack is started with an argument array and no shell, in its own folder, with a
 * scrubbed environment, and talks over standard input and output in the protocol of
 * `protocol.ts`. This wrapper owns the handshake, request timeouts, the rate limits on
 * what the pack sends, and stopping the pack and everything it started. It decides
 * nothing: it hands validated signals and states to its owner.
 */

import { spawn, type ChildProcess } from "node:child_process";
import type { OutboundDraft, PackManifest } from "@mind/core";
import type { z } from "zod";
import { programIsContained } from "./files.js";
import {
  isInside,
  ownProcessGroup,
  type Platform,
  resolveProgram,
  scrubbedEnv,
  stopPlan,
} from "./platform.js";
import {
  encode,
  type FromPack,
  LineSplitter,
  type PackSignalSchema,
  parseLine,
} from "./protocol.js";

export type PackSignal = z.infer<typeof PackSignalSchema>;
export type PackReportedState = "ok" | "not_configured" | "failing";

export interface PackProcessOptions {
  readonly id: string;
  readonly manifest: PackManifest;
  readonly folder: string;
  /** Values for the manifest's credential keys, passed as `MIND_PACK_<KEY>`. */
  readonly credentials: Record<string, string>;
  readonly settings: Record<string, unknown>;
  readonly platform?: Platform;
  readonly execPath?: string;
  readonly sourceEnv?: NodeJS.ProcessEnv;
  readonly startTimeoutMs?: number;
  readonly requestTimeoutMs?: number;
  readonly maxSignalsPerMinute?: number;
  readonly maxBadLinesPerMinute?: number;
  readonly onSignal: (signal: PackSignal) => void;
  readonly onState: (state: PackReportedState, reason?: string) => void;
  readonly onExit: (info: { code: number | null; requested: boolean }) => void;
  /** A line the pack wrote to standard error, clipped. For the server log. */
  readonly onLog?: (line: string) => void;
  /** The pack was paused or stopped by this wrapper, with why. Counts only. */
  readonly onGuard?: (kind: "rate_limited" | "bad_lines", count: number) => void;
}

interface Pending {
  resolve: (externalId: string) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

const STDERR_LINE_CHARS = 300;

export class PackProcess {
  private child: ChildProcess | undefined;
  private readonly splitter = new LineSplitter();
  private readonly errSplitter = new LineSplitter(STDERR_LINE_CHARS * 4);
  private readonly pending = new Map<string, Pending>();
  private readyResolve: (() => void) | undefined;
  private requestedStop = false;
  private exited = false;
  private nextId = 1;
  private signalTimes: number[] = [];
  private badTimes: number[] = [];
  private pausedUntil = 0;
  private readonly platform: Platform;

  constructor(private readonly o: PackProcessOptions) {
    this.platform = o.platform ?? process.platform;
  }

  get pid(): number | undefined {
    return this.child?.pid;
  }

  get running(): boolean {
    return this.child !== undefined && !this.exited;
  }

  /** Starts the pack and waits for `ready`. Rejects, and stops the pack, if it does not. */
  async start(): Promise<void> {
    const run = resolveProgram(
      this.o.manifest,
      this.platform,
      this.o.folder,
      this.o.execPath ?? process.execPath,
    );
    // The program's real path must be inside the pack's real folder (no link tricks).
    const entry = this.o.manifest.runtime === "node" ? (run.args[0] ?? run.program) : run.program;
    if (!(await programIsContained(this.o.folder, entry, this.platform))) {
      throw new Error("the pack's program is missing or outside its folder");
    }

    const env = scrubbedEnv(
      this.platform,
      this.o.sourceEnv ?? process.env,
      this.o.folder,
      this.o.credentials,
    );
    const child = spawn(run.program, run.args, {
      cwd: this.o.folder,
      env,
      stdio: ["pipe", "pipe", "pipe"],
      detached: ownProcessGroup(this.platform),
      windowsHide: true,
      shell: false,
    });
    this.child = child;
    let timer: NodeJS.Timeout | undefined;

    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => this.onStdout(chunk));
    child.stderr?.on("data", (chunk: string) => {
      for (const line of this.errSplitter.push(chunk).lines) {
        this.o.onLog?.(line.slice(0, STDERR_LINE_CHARS));
      }
    });
    // A closed pipe is the pack's problem, not a crash of the server.
    child.stdin?.on("error", () => {});
    child.on("exit", (code) => this.onExit(code));
    child.on("error", () => this.onExit(null));

    const ready = new Promise<void>((resolve, reject) => {
      this.readyResolve = resolve;
      timer = setTimeout(
        () => reject(new Error("the pack did not say ready in time")),
        this.o.startTimeoutMs ?? 10_000,
      );
      child.once("exit", () => reject(new Error("the pack exited before it was ready")));
    });
    this.write({
      type: "start",
      protocol: 1,
      credentials: this.o.credentials,
      settings: this.o.settings,
    });
    try {
      await ready;
    } catch (err) {
      await this.stop();
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Asks the pack to send a message. Resolves with the provider's id for it. */
  send(draft: OutboundDraft): Promise<string> {
    if (!this.running) return Promise.reject(new Error("the pack is not running"));
    const id = `r${this.nextId++}`;
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("the pack did not answer the send in time"));
      }, this.o.requestTimeoutMs ?? 30_000);
      this.pending.set(id, { resolve, reject, timer });
      this.write({ type: "send", id, draft });
    });
  }

  /** Stops the pack: asks politely, then ends it and everything it started. */
  async stop(): Promise<void> {
    this.requestedStop = true;
    const child = this.child;
    if (!child || this.exited) return;
    this.write({ type: "stop" });
    child.stdin?.end();
    const gone = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), 2000);
      child.once("exit", () => {
        clearTimeout(timer);
        resolve(true);
      });
    });
    // Even after a polite exit, sweep the group: a pack may have left children behind.
    this.kill(gone);
  }

  /** Ends the pack and its children now. `sweep` also clears children after the pack itself exited. */
  kill(sweep = false): void {
    const child = this.child;
    if (!child?.pid || (this.exited && !sweep)) return;
    const plan = stopPlan(this.platform, child.pid);
    if (plan.kind === "signal-group") {
      try {
        process.kill(-plan.pid, "SIGKILL");
      } catch {
        // The group is already gone, or there never was one.
        if (!this.exited) child.kill("SIGKILL");
      }
    } else {
      // No shell: taskkill with an argument array ends the whole process tree.
      const killer = spawn(plan.command, plan.args, {
        stdio: "ignore",
        windowsHide: true,
        shell: false,
      });
      killer.on("error", () => child.kill());
    }
  }

  private write(message: Parameters<typeof encode>[0]): void {
    const stdin = this.child?.stdin;
    if (!stdin || stdin.destroyed) return;
    try {
      stdin.write(encode(message));
    } catch {
      /* the pack is gone */
    }
  }

  private onStdout(chunk: string): void {
    const { lines, dropped } = this.splitter.push(chunk);
    if (dropped > 0) this.countBad(dropped);
    for (const line of lines) {
      const result = parseLine(line);
      if (result.kind === "bad") {
        this.countBad(1);
        continue;
      }
      this.dispatch(result.message);
    }
  }

  private countBad(n: number): void {
    const now = Date.now();
    for (let i = 0; i < n; i += 1) this.badTimes.push(now);
    this.badTimes = this.badTimes.filter((t) => now - t < 60_000);
    if (this.badTimes.length > (this.o.maxBadLinesPerMinute ?? 20)) {
      this.o.onGuard?.("bad_lines", this.badTimes.length);
      this.o.onState("failing", "the pack sent too many messages that were not valid");
      this.badTimes = [];
      this.requestedStop = true;
      this.kill();
    }
  }

  private dispatch(message: FromPack): void {
    switch (message.type) {
      case "ready":
        this.readyResolve?.();
        this.readyResolve = undefined;
        return;
      case "state":
        this.o.onState(message.state, message.reason);
        return;
      case "signal": {
        const now = Date.now();
        if (now < this.pausedUntil) return;
        this.signalTimes = this.signalTimes.filter((t) => now - t < 60_000);
        if (this.signalTimes.length >= (this.o.maxSignalsPerMinute ?? 100)) {
          // Paused for the rest of the minute, once; signals meanwhile are dropped.
          this.pausedUntil = now + 60_000;
          this.signalTimes = [];
          this.o.onGuard?.("rate_limited", this.o.maxSignalsPerMinute ?? 100);
          return;
        }
        this.signalTimes.push(now);
        this.o.onSignal(message.signal);
        return;
      }
      case "sent": {
        // A reply to a request nobody made is ignored.
        const p = this.pending.get(message.id);
        if (!p) return;
        clearTimeout(p.timer);
        this.pending.delete(message.id);
        p.resolve(message.externalId);
        return;
      }
      case "error": {
        if (message.id === undefined) {
          this.o.onState("failing", message.reason);
          return;
        }
        const p = this.pending.get(message.id);
        if (!p) return;
        clearTimeout(p.timer);
        this.pending.delete(message.id);
        p.reject(new Error(message.reason));
        return;
      }
    }
  }

  private onExit(code: number | null): void {
    if (this.exited) return;
    this.exited = true;
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new Error("the pack exited"));
      this.pending.delete(id);
    }
    this.o.onExit({ code, requested: this.requestedStop });
  }
}

/** Re-exported for tests that check containment the way the process does. */
export { isInside };
