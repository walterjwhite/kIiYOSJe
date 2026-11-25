import { cpSync, existsSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  adaptersFile,
  packDir,
  resetCredentialCache,
  writeAdaptersFile,
  type NewSignal,
} from "@mind/core";
import { AdapterRegistry } from "@mind/pipeline";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PackManager } from "./manager.js";

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "fake-pack");

let config: string;
let managers: PackManager[] = [];
let signals: NewSignal[];
let events: Array<[string, Record<string, unknown>]>;
let registry: AdapterRegistry;

function manager(over: Partial<ConstructorParameters<typeof PackManager>[0]> = {}) {
  const m = new PackManager({
    registry,
    sink: (s) => signals.push(s),
    record: (kind, payload) => events.push([kind, payload]),
    packOptions: { startTimeoutMs: 3000, backoffMs: () => 10, stableMs: 50 },
    ...over,
  });
  managers.push(m);
  return m;
}

/** A copy of the fixture, with edits to its manifest, to install from. */
function source(edit: (m: Record<string, unknown>) => void = () => {}): string {
  const dir = mkdtempSync(join(tmpdir(), "mind-pack-src-"));
  cpSync(FIXTURE, dir, { recursive: true });
  const manifest = JSON.parse(readFileSync(join(dir, "adapter.json"), "utf8")) as Record<
    string,
    unknown
  >;
  edit(manifest);
  writeFileSync(join(dir, "adapter.json"), JSON.stringify(manifest));
  return dir;
}

function credentials(on = true) {
  writeFileSync(
    join(config, "credentials.yml"),
    on ? "fake-pack:\n  apiKey: pack-key-1\n" : "other: {}\n",
  );
  resetCredentialCache();
}

const until = async (check: () => boolean, what: string, ms = 4000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out waiting for ${what}`);
};

beforeEach(() => {
  config = mkdtempSync(join(tmpdir(), "mind-packs-config-"));
  process.env["MIND_CONFIG_DIR"] = config;
  registry = new AdapterRegistry();
  signals = [];
  events = [];
  managers = [];
  credentials();
});
afterEach(async () => {
  await Promise.all(managers.map((m) => m.stopAll()));
  delete process.env["MIND_CONFIG_DIR"];
  resetCredentialCache();
});

describe("inspect and install", () => {
  it("shows what the pack says about itself, and copies it without enabling anything", async () => {
    const m = manager();
    const found = await m.inspect(source());
    expect(found.problems).toEqual([]);
    expect(found.summary).toMatchObject({
      id: "fake-pack",
      publisher: "mind tests",
      canSend: true,
      credentialsSection: "fake-pack",
      credentialKeys: ["apiKey"],
    });
    await m.install(source());
    expect(existsSync(join(packDir("fake-pack"), "adapter.json"))).toBe(true);
    expect(existsSync(join(packDir("fake-pack"), "index.mjs"))).toBe(true);
    // Off: nothing listed, nothing registered, nothing running.
    expect(adaptersFile().enabled).toEqual([]);
    expect(registry.get("fake-pack")).toBeUndefined();
    expect((await m.list())[0]).toMatchObject({
      id: "fake-pack",
      enabled: false,
      sendEnabled: false,
    });
    expect((await m.list())[0]?.status.state).toBe("disabled");
    expect(events.map(([k]) => k)).toContain("adapter.pack_installed");
  });

  it("will not install the same pack twice, or one that takes a built-in id", async () => {
    const m = manager();
    await m.install(source());
    await expect(m.install(source())).rejects.toThrow(/already installed/);
    await expect(m.install(source((x) => (x["id"] = "gmail")))).rejects.toThrow(/already taken/);
  });

  it("names the field when the manifest is wrong", async () => {
    const m = manager();
    await expect(m.inspect(source((x) => (x["entry"] = "../evil.mjs")))).rejects.toThrow(/entry/);
    await expect(m.inspect(source((x) => (x["protocol"] = 2)))).rejects.toThrow(/protocol/);
    const empty = mkdtempSync(join(tmpdir(), "mind-pack-empty-"));
    await expect(m.inspect(empty)).rejects.toThrow(/no adapter.json/);
  });

  it("refuses a pack that contains a link, and copies nothing", async (ctx) => {
    const dir = source();
    try {
      symlinkSync("/etc/hosts", join(dir, "link.txt"));
    } catch {
      ctx.skip();
    }
    const m = manager();
    await expect(m.install(dir)).rejects.toThrow(/link/);
    expect(existsSync(packDir("fake-pack"))).toBe(false);
  });

  it("says when a pack has no program for this platform, before anything is copied", async () => {
    const m = manager({ platform: "win32" });
    const dir = source((x) => {
      x["runtime"] = "executable";
      x["entry"] = { linux: "bin/pack" };
    });
    const found = await m.inspect(dir);
    expect(found.problems.join(" ")).toMatch(/no program for win32/);
    await expect(m.install(dir)).rejects.toThrow(/no program for win32/);
  });
});

describe("enabling", () => {
  it("starts the pack with sends off, and its signals carry the pack's own id", async () => {
    const m = manager();
    await m.install(source());
    await m.enable("fake-pack");
    await until(() => signals.length === 1, "the signal");
    expect(signals[0]).toMatchObject({
      adapter: "fake-pack",
      account: "default",
      externalId: "fake-1",
    });
    expect(signals[0]).not.toHaveProperty("autonomy");
    expect(adaptersFile().enabled).toEqual(["fake-pack"]);
    const adapter = registry.get("fake-pack");
    expect(adapter?.capabilities.canSend).toBe(false);
    expect(adapter?.send).toBeUndefined();
    expect(adapter?.describe?.()).toMatchObject({
      state: "observe",
      version: "1.0.0",
      publisher: "mind tests",
    });
    expect(events.map(([k]) => k)).toEqual(
      expect.arrayContaining(["adapter.pack_enabled", "adapter.pack_started"]),
    );
  });

  it("stays idle, with no process, when its credentials are missing", async () => {
    credentials(false);
    const m = manager();
    await m.install(source());
    await m.enable("fake-pack");
    expect(registry.get("fake-pack")?.describe?.()).toMatchObject({ state: "not configured" });
    await new Promise((r) => setTimeout(r, 200));
    expect(signals).toHaveLength(0);
  });

  it("does not start a pack that is installed but not enabled", async () => {
    const m = manager();
    await m.install(source());
    await m.startEnabled();
    expect(registry.get("fake-pack")).toBeUndefined();
    expect(signals).toHaveLength(0);
  });

  it("starts the enabled packs at startup, and one broken pack does not stop the rest", async () => {
    const m = manager();
    await m.install(source());
    await m.install(source((x) => (x["id"] = "second-pack")));
    writeAdaptersFile({ ...adaptersFile(), enabled: ["missing-pack", "fake-pack", "second-pack"] });
    credentials();
    await m.startEnabled();
    expect(registry.get("fake-pack")).toBeDefined();
    expect(registry.get("second-pack")).toBeDefined();
    expect(
      events.some(
        ([k, p]) => k === "adapter.pack_failed_to_load" && p["adapter"] === "missing-pack",
      ),
    ).toBe(true);
  });

  it("gives up after repeated failures, and says so, without taking anything else down", async () => {
    const m = manager({
      packOptions: { startTimeoutMs: 1000, backoffMs: () => 10, maxFailures: 2 },
    });
    await m.install(source());
    writeAdaptersFile({ ...adaptersFile(), settings: { "fake-pack": { mode: "crash" } } });
    await m.enable("fake-pack");
    await until(() => events.some(([k]) => k === "adapter.pack_gave_up"), "the give-up");
    expect(registry.get("fake-pack")?.describe?.()).toMatchObject({ state: "failing" });
  });
});

describe("the send switch", () => {
  it("is off until switched on, needs the pack enabled, and then reaches the pack", async () => {
    const m = manager();
    await m.install(source());
    await expect(m.setSend("fake-pack", true)).rejects.toThrow(/enable the pack first/);
    await m.enable("fake-pack");
    await m.setSend("fake-pack", true);
    const adapter = registry.get("fake-pack");
    expect(adapter?.capabilities.canSend).toBe(true);
    const draft = {
      to: ["person@example.test"],
      body: "Hi",
      threadId: "t",
      replyToExternalId: null,
    };
    await expect(adapter?.send?.(draft)).resolves.toEqual({ externalId: "out-r1" });
    expect(adaptersFile().sendEnabled).toEqual(["fake-pack"]);

    await m.setSend("fake-pack", false);
    expect(registry.get("fake-pack")?.send).toBeUndefined();
    expect(registry.get("fake-pack")?.capabilities.canSend).toBe(false);
  });

  it("will not switch send on for a pack that does not declare it can send", async () => {
    const m = manager();
    await m.install(source((x) => (x["canSend"] = false)));
    await m.enable("fake-pack");
    await expect(m.setSend("fake-pack", true)).rejects.toThrow(/does not declare/);
    expect(registry.get("fake-pack")?.send).toBeUndefined();
  });

  it("is switched off again when the pack is disabled", async () => {
    const m = manager();
    await m.install(source());
    await m.enable("fake-pack");
    await m.setSend("fake-pack", true);
    await m.disable("fake-pack");
    expect(adaptersFile().sendEnabled).toEqual([]);
    await m.enable("fake-pack");
    expect(registry.get("fake-pack")?.send).toBeUndefined();
  });
});

describe("disabling and removing", () => {
  it("stops the pack and takes it out of the registry at once", async () => {
    const m = manager();
    await m.install(source());
    await m.enable("fake-pack");
    await m.disable("fake-pack");
    expect(registry.get("fake-pack")).toBeUndefined();
    expect(adaptersFile().enabled).toEqual([]);
    expect(events.map(([k]) => k)).toContain("adapter.pack_disabled");
    const before = signals.length;
    await new Promise((r) => setTimeout(r, 200));
    expect(signals.length).toBe(before);
  });

  it("removes the folder and its entries, and leaves credentials alone", async () => {
    const m = manager();
    await m.install(source());
    await m.enable("fake-pack");
    await m.remove("fake-pack");
    expect(existsSync(packDir("fake-pack"))).toBe(false);
    expect(adaptersFile()).toMatchObject({ enabled: [], sendEnabled: [] });
    expect(readFileSync(join(config, "credentials.yml"), "utf8")).toContain("pack-key-1");
    expect(await m.list()).toEqual([]);
  });

  it("refuses an id that is not a pack id, so no path can be built from it", async () => {
    const m = manager();
    for (const bad of ["../x", "a/b", "..", "A", ""]) {
      await expect(m.remove(bad)).rejects.toThrow(/not a pack id/);
      await expect(m.enable(bad)).rejects.toThrow(/not a pack id/);
    }
  });
});

describe("events and logs", () => {
  it("record ids, versions and counts, never messages or credentials", async () => {
    const m = manager();
    await m.install(source());
    await m.enable("fake-pack");
    await until(() => signals.length === 1, "the signal");
    await m.setSend("fake-pack", true);
    await m.disable("fake-pack");
    const text = JSON.stringify(events);
    expect(text).not.toContain("pack-key-1");
    expect(text).not.toContain("Please clarify the requirements");
    expect(text).not.toContain("person@example.test");
  });
});
