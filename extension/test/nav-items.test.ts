import { describe, expect, it } from "vitest";
import { NAV_GROUPS, NAV_ITEMS, navChildren, navTopLevel } from "../src/nav-items.js";

describe("nav structure", () => {
  it("keeps the operator's path first and the machine's screens behind a group", () => {
    const ids = navTopLevel().map((row) => (row.kind === "item" ? row.item.id : row.group.id));
    expect(ids).toEqual([
      "queue",
      "search",
      "map",
      "calendar",
      "digest",
      "signals",
      "directions",
      "learnings",
      "policies",
      "effectors",
      "activity",
      "analytics",
      "journal",
      "developer",
      "devices",
      "settings",
    ]);
  });

  it("puts System Events and Model Trace under Developer, not on the default path", () => {
    expect(navChildren("developer").map((i) => i.id)).toEqual(["systemEvents", "modelTrace"]);
    const topLevel = navTopLevel().filter((row) => row.kind === "item");
    expect(topLevel.map((row) => (row.kind === "item" ? row.item.id : ""))).not.toContain(
      "modelTrace",
    );
  });

  it("puts the Digest sections under an open Digest group", () => {
    expect(navChildren("digest").map((i) => i.id)).toEqual([
      "digestOverview",
      "digestTimeSensitive",
      "digestNewSignals",
      "digestFiled",
      "digestMoved",
    ]);
    expect(NAV_GROUPS.find((g) => g.id === "digest")?.open).toBe(true);
    // The Overview keeps the plain "mind: Open Digest" command.
    expect(navChildren("digest")[0]?.command).toBe("mind.digest");
  });

  it("gives every item one command, and no group is empty", () => {
    const commands = NAV_ITEMS.map((i) => i.command);
    expect(new Set(commands).size).toBe(commands.length);
    expect(commands.every((c) => c.startsWith("mind."))).toBe(true);
    for (const group of navTopLevel()) {
      if (group.kind === "group") expect(navChildren(group.group.id).length).toBeGreaterThan(0);
    }
  });

  it("shows only the link name, with no trailing description", () => {
    expect(NAV_ITEMS.every((i) => i.description === undefined)).toBe(true);
    expect(NAV_GROUPS.every((g) => g.description === undefined)).toBe(true);
    expect(JSON.stringify(NAV_ITEMS)).not.toContain("time saved");
  });
});
