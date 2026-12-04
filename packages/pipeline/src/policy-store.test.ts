import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadPolicyStore } from "./policy-store.js";

let policiesDir: string;
let effectorsDir: string;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  policiesDir = mkdtempSync(join(tmpdir(), "mind-policies-"));
  effectorsDir = mkdtempSync(join(tmpdir(), "mind-effectors-"));
  for (const [key, dir] of [
    ["MIND_POLICIES_DIR", policiesDir],
    ["MIND_EFFECTORS_DIR", effectorsDir],
  ] as const) {
    saved[key] = process.env[key];
    process.env[key] = dir;
  }
});

afterEach(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(policiesDir, { recursive: true, force: true });
  rmSync(effectorsDir, { recursive: true, force: true });
});

const writePolicy = (name: string, text: string) => writeFileSync(join(policiesDir, name), text);
const writeEffector = (name: string, text: string) => writeFileSync(join(effectorsDir, name), text);

describe("loadPolicyStore", () => {
  it("returns empty stores when the directories do not exist", () => {
    process.env["MIND_POLICIES_DIR"] = join(policiesDir, "missing");
    process.env["MIND_EFFECTORS_DIR"] = join(effectorsDir, "missing");
    const store = loadPolicyStore();
    expect(store.policies.size).toBe(0);
    expect(store.effectors.size).toBe(0);
    expect(store.problems).toEqual([]);
  });

  it("loads valid policies and effectors keyed by filename", () => {
    writePolicy(
      "agent-run.yml",
      "name: agent-run\ngoverns: agent:run\nenabled: true\nlimits:\n  - kind: rate\n    per: day\n    max: 100\n",
    );
    writeEffector(
      "review-request.yaml",
      "name: review-request\nsteps:\n  - kind: modelCall\n    capability: agent:run\n    policy: agent-run\n",
    );
    const store = loadPolicyStore();
    expect(store.policies.get("agent-run")?.enabled).toBe(true);
    expect(store.policies.get("agent-run")?.limits[0]).toMatchObject({ kind: "rate", max: 100 });
    expect(store.effectors.get("review-request")?.steps).toHaveLength(1);
    expect(store.problems).toEqual([]);
  });

  it("reports invalid files as problems instead of failing", () => {
    writePolicy("broken.yml", "name: [unclosed\n");
    writePolicy("unknown-cap.yml", "name: x\ngoverns: root:shell\n");
    writeEffector("no-steps.yml", "name: e\nsteps: []\n");
    const store = loadPolicyStore();
    expect(store.policies.size).toBe(0);
    expect(store.effectors.size).toBe(0);
    expect(store.problems.map((p) => p.id).sort()).toEqual(["broken", "no-steps", "unknown-cap"]);
    expect(store.problems.every((p) => p.reason.length > 0)).toBe(true);
  });

  it("re-reads a file after it changes on disk", () => {
    writePolicy("p.yml", "name: p\ngoverns: agent:run\nenabled: false\n");
    expect(loadPolicyStore().policies.get("p")?.enabled).toBe(false);
    // Ensure a different mtime/size so the cache misses.
    writePolicy("p.yml", "name: p\ngoverns: agent:run\nenabled: true\nlimits: []\n");
    expect(loadPolicyStore().policies.get("p")?.enabled).toBe(true);
  });
});
