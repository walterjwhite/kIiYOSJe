import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { NewSignal } from "@mind/core";
import { AdapterRegistry } from "@mind/pipeline";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PackManager } from "./manager.js";

const EXAMPLE = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "examples", "hello-pack");

let manager: PackManager;
beforeEach(() => {
  process.env["MIND_CONFIG_DIR"] = mkdtempSync(join(tmpdir(), "mind-example-config-"));
});
afterEach(async () => {
  await manager?.stopAll();
  delete process.env["MIND_CONFIG_DIR"];
});

describe("the documented example pack", () => {
  it("installs, enables, and delivers its one made-up signal", async () => {
    const signals: NewSignal[] = [];
    manager = new PackManager({
      registry: new AdapterRegistry(),
      sink: (s) => signals.push(s),
      record: () => {},
    });
    expect((await manager.inspect(EXAMPLE)).problems).toEqual([]);
    await manager.install(EXAMPLE);
    await manager.enable("hello-pack");
    const end = Date.now() + 4000;
    while (signals.length === 0 && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
    expect(signals[0]).toMatchObject({
      adapter: "hello-pack",
      account: "default",
      externalId: "hello-1",
      kind: "ticket",
    });
    expect(signals[0]?.body).toContain("Reason: assigned to you");
  });
});
