import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { addSet, listSets, lowerAutonomy } from "./directions.js";

function samples(): string {
  const root = mkdtempSync(join(tmpdir(), "mind-sets-"));
  mkdirSync(join(root, "demo", "engineer"), { recursive: true });
  writeFileSync(
    join(root, "demo", "engineer", "a.yaml"),
    "name: a\nautonomy: send\nposture: absorb\n",
  );
  writeFileSync(join(root, "demo", "engineer", "b.yaml"), "name: b\nautonomy: observe\n");
  writeFileSync(join(root, "work.yaml"), "name: top\n");
  return root;
}

describe("lowerAutonomy", () => {
  it("lowers send and draft to observe and leaves other lines alone", () => {
    expect(lowerAutonomy("name: a\nautonomy: send\nposture: absorb\n")).toBe(
      "name: a\nautonomy: observe\nposture: absorb\n",
    );
    expect(lowerAutonomy("autonomy: draft # reviewed\n")).toBe("autonomy: observe # reviewed\n");
    expect(lowerAutonomy('autonomy: "send"\n')).toBe("autonomy: observe\n");
  });
  it("does not touch an unrelated key that contains the word", () => {
    expect(lowerAutonomy("note: autonomy: send\n")).toBe("note: autonomy: send\n");
  });
});

describe("listSets", () => {
  it("returns folders that directly hold YAML", () => {
    expect(listSets(samples())).toEqual([".", "demo/engineer"]);
  });
});

describe("addSet", () => {
  it("copies with autonomy lowered and never overwrites without force", () => {
    const root = samples();
    const target = join(mkdtempSync(join(tmpdir(), "mind-target-")), "directions");
    const first = addSet(root, "demo/engineer", target);
    expect(first.written.sort()).toEqual(["a.yaml", "b.yaml"]);
    expect(readFileSync(join(target, "a.yaml"), "utf8")).toContain("autonomy: observe");

    writeFileSync(join(target, "a.yaml"), "mine\n");
    const second = addSet(root, "demo/engineer", target);
    expect(second.skipped.sort()).toEqual(["a.yaml", "b.yaml"]);
    expect(readFileSync(join(target, "a.yaml"), "utf8")).toBe("mine\n");

    addSet(root, "demo/engineer", target, { force: true, keepAutonomy: true });
    expect(readFileSync(join(target, "a.yaml"), "utf8")).toContain("autonomy: send");
  });

  it("rejects a set outside the samples and a folder with no Directions", () => {
    const root = samples();
    const target = mkdtempSync(join(tmpdir(), "mind-target-"));
    expect(() => addSet(root, "../x", target)).toThrow(/Not a sample set/);
    expect(() => addSet(root, "nope", target)).toThrow(/No set/);
    expect(() => addSet(root, "demo", target)).toThrow(/holds no Directions/);
  });
});
