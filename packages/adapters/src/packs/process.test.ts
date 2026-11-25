import { mkdtempSync, symlinkSync, writeFileSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PackManifestSchema, type PackManifest } from "@mind/core";
import { afterEach, describe, expect, it } from "vitest";
import { readManifest } from "./files.js";
import { PackProcess, type PackProcessOptions, type PackSignal } from "./process.js";

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "fake-pack");

interface Run {
  proc: PackProcess;
  signals: PackSignal[];
  states: Array<[string, string | undefined]>;
  guards: Array<[string, number]>;
  exits: Array<{ code: number | null; requested: boolean }>;
  logs: string[];
}

const running: PackProcess[] = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map((p) => p.stop()));
});

async function make(
  mode: string,
  over: Partial<PackProcessOptions> = {},
  manifest?: PackManifest,
  folder = FIXTURE,
): Promise<Run> {
  const run: Run = {
    proc: undefined as never,
    signals: [],
    states: [],
    guards: [],
    exits: [],
    logs: [],
  };
  run.proc = new PackProcess({
    id: "fake-pack",
    manifest: manifest ?? (await readManifest(FIXTURE)),
    folder,
    credentials: { apiKey: "pack-secret-key" },
    settings: { mode },
    startTimeoutMs: 3000,
    onSignal: (s) => run.signals.push(s),
    onState: (s, r) => run.states.push([s, r]),
    onExit: (e) => run.exits.push(e),
    onLog: (l) => run.logs.push(l),
    onGuard: (k, n) => run.guards.push([k, n]),
    ...over,
  });
  running.push(run.proc);
  return run;
}

const until = async (check: () => boolean, what: string, ms = 4000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out waiting for ${what}`);
};

const draft = {
  to: ["person@example.test"],
  body: "Hello",
  threadId: "fake-thread",
  replyToExternalId: null,
};

describe("a pack that behaves", () => {
  it("says ready and sends signals, and fields a pack may not set are stripped", async () => {
    const run = await make("normal");
    await run.proc.start();
    await until(() => run.signals.length === 1, "the signal");
    const signal = run.signals[0] as Record<string, unknown>;
    expect(signal["externalId"]).toBe("fake-1");
    expect(signal).not.toHaveProperty("adapter");
    expect(signal).not.toHaveProperty("account");
    expect(signal).not.toHaveProperty("autonomy");
  });

  it("sends a draft and returns the provider's id", async () => {
    const run = await make("normal");
    await run.proc.start();
    await expect(run.proc.send(draft)).resolves.toBe("out-r1");
  });

  it("accepts lines that end with a carriage return, as a Windows program writes them", async () => {
    const run = await make("crlf");
    await run.proc.start();
    await until(() => run.signals.length === 1, "the CRLF signal");
  });

  it("reports a state the pack declares", async () => {
    const run = await make("state");
    await run.proc.start();
    await until(() => run.states.length > 0, "the state");
    expect(run.states[0]).toEqual(["failing", "the fake service is down"]);
  });

  it("stops politely and says it was asked to", async () => {
    const run = await make("normal");
    await run.proc.start();
    await run.proc.stop();
    await until(() => run.exits.length === 1, "the exit");
    expect(run.exits[0]?.requested).toBe(true);
  });
});

describe("a pack that does not", () => {
  it("fails to start when it never says ready, and leaves nothing running", async () => {
    const run = await make("silent", { startTimeoutMs: 300 });
    await expect(run.proc.start()).rejects.toThrow(/did not say ready/);
    await until(() => run.exits.length === 1, "the process ended");
  });

  it("fails to start when it exits first", async () => {
    const run = await make("crash");
    await expect(run.proc.start()).rejects.toThrow(/exited before/);
  });

  it("fails a send that gets no answer, and one the pack refuses", async () => {
    const quiet = await make("no-reply", { requestTimeoutMs: 100 });
    await quiet.proc.start();
    await expect(quiet.proc.send(draft)).rejects.toThrow(/did not answer/);
    const refusing = await make("send-error");
    await refusing.proc.start();
    await expect(refusing.proc.send(draft)).rejects.toThrow("refused by the fake service");
  });

  it("ignores a 'sent' nobody asked for, and still answers real sends", async () => {
    const run = await make("unrequested-sent");
    await run.proc.start();
    await until(() => run.signals.length === 1, "the signal");
    // The stray message resolved nothing, and a real request still gets its own answer.
    await expect(run.proc.send(draft)).resolves.toBe("out-r1");
  }, 10_000);

  it("pauses a pack that floods, once, and drops the rest", async () => {
    const run = await make("flood", { maxSignalsPerMinute: 10 });
    await run.proc.start();
    await until(() => run.guards.length > 0, "the rate limit");
    expect(run.signals).toHaveLength(10);
    expect(run.guards).toEqual([["rate_limited", 10]]);
  });

  it("stops a pack that keeps sending what is not the protocol", async () => {
    const run = await make("garbage", { maxBadLinesPerMinute: 5 });
    await run.proc.start();
    await until(() => run.guards.some(([k]) => k === "bad_lines"), "the guard");
    await until(() => run.exits.length === 1, "the pack stopped");
    expect(run.states.some(([s]) => s === "failing")).toBe(true);
  });

  it("drops one line over the size limit and carries on with the next", async () => {
    const run = await make("oversize");
    await run.proc.start();
    await until(() => run.signals.length === 1, "the signal after the oversize line");
  });
});

describe("what the pack can see", () => {
  it("gets its own credentials and none of the server's secrets", async () => {
    const run = await make("env", {
      sourceEnv: {
        PATH: process.env["PATH"],
        SystemRoot: process.env["SystemRoot"],
        MIND_API_TOKEN: "server-token",
        MIND_DB_PATH: "/secret/db",
        OPENAI_API_KEY: "model-key",
        GITHUB_TOKEN: "other-section",
      },
    });
    await run.proc.start();
    await until(() => run.signals.length === 1, "the env report");
    const names = JSON.parse(run.signals[0]?.body ?? "[]") as string[];
    expect(names).toContain("MIND_PACK_APIKEY");
    for (const secret of ["MIND_API_TOKEN", "MIND_DB_PATH", "OPENAI_API_KEY", "GITHUB_TOKEN"]) {
      expect(names).not.toContain(secret);
    }
  });
});

describe("stopping", () => {
  it("ends what the pack started too", async () => {
    const run = await make("child");
    await run.proc.start();
    await until(() => run.signals.length === 1, "the grandchild's pid");
    const grandchild = Number(run.signals[0]?.body);
    expect(Number.isInteger(grandchild)).toBe(true);
    process.kill(grandchild, 0); // alive now
    await run.proc.stop();
    await until(() => {
      try {
        process.kill(grandchild, 0);
        return false;
      } catch {
        return true;
      }
    }, "the grandchild to end");
  }, 15_000);
});

describe("where the program is", () => {
  it("refuses a program that is a link out of the folder", async (ctx) => {
    const outside = mkdtempSync(join(tmpdir(), "mind-pack-out-"));
    const folder = mkdtempSync(join(tmpdir(), "mind-pack-in-"));
    copyFileSync(join(FIXTURE, "index.mjs"), join(outside, "evil.mjs"));
    writeFileSync(join(folder, "adapter.json"), "{}");
    try {
      symlinkSync(join(outside, "evil.mjs"), join(folder, "index.mjs"));
    } catch {
      // Creating a link may need rights this machine does not give (Windows).
      ctx.skip();
    }
    const run = await make("normal", {}, undefined, folder);
    await expect(run.proc.start()).rejects.toThrow(/outside its folder/);
    expect(run.signals).toHaveLength(0);
  });

  it("refuses a manifest whose entry leaves the folder", () => {
    expect(() =>
      PackManifestSchema.parse({
        id: "x",
        name: "x",
        version: "1",
        publisher: "x",
        protocol: 1,
        runtime: "node",
        entry: "../evil.mjs",
        reads: "x",
        license: "MIT",
      }),
    ).toThrow();
  });
});
