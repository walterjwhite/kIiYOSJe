import { DirectionConfigSchema } from "@mind/core";
import { describe, expect, it } from "vitest";
import { absorbRuleFor, decideResolution, ruleFor } from "./resolve.js";

describe("resolve rules in a Direction", () => {
  const base = {
    name: "n",
    scope: { kind: "person", value: "notifications@github.test" },
    posture: "surface",
    autonomy: "observe",
    standard: "s",
  };
  it("are optional, and validated when present", () => {
    expect(DirectionConfigSchema.safeParse(base).success).toBe(true);
    const ok = DirectionConfigSchema.safeParse({
      ...base,
      resolve: [
        { when: "pr_closed", do: "trash" },
        { when: "issue_closed", do: "acknowledge" },
      ],
    });
    expect(ok.success).toBe(true);
    expect(
      DirectionConfigSchema.safeParse({ ...base, resolve: [{ when: "pr_opened", do: "trash" }] })
        .success,
    ).toBe(false);
    expect(
      DirectionConfigSchema.safeParse({ ...base, resolve: [{ when: "pr_closed", do: "delete" }] })
        .success,
    ).toBe(false);
  });
});

describe("ruleFor", () => {
  const rules = [
    { when: "pr_merged" as const, do: "trash" as const },
    { when: "pr_closed" as const, do: "acknowledge" as const },
    { when: "issue_closed" as const, do: "trash" as const },
  ];
  it("takes the first rule that fits the state, in the order written", () => {
    expect(ruleFor(rules, "pr", "merged")?.do).toBe("trash");
    expect(ruleFor(rules, "pr", "closed")?.do).toBe("acknowledge");
    expect(ruleFor(rules, "issue", "closed")?.do).toBe("trash");
  });
  it("has nothing for an open or unknown state, or no fitting rule", () => {
    expect(ruleFor(rules, "pr", "open")).toBeNull();
    expect(ruleFor(rules, "issue", "unknown")).toBeNull();
    expect(ruleFor([{ when: "pr_closed", do: "trash" }], "issue", "closed")).toBeNull();
  });
});

describe("decideResolution", () => {
  const ok = {
    autonomy: "send" as const,
    do: "trash" as const,
    adapterCanTrash: true,
    mailboxWriteEnabled: true,
    paused: false,
    held: false,
    approved: false,
  };

  it("only records at observe", () => {
    expect(decideResolution({ ...ok, autonomy: "observe" })).toEqual({ outcome: "observe" });
  });

  it("acknowledges when the rule says acknowledge", () => {
    expect(decideResolution({ ...ok, do: "acknowledge" })).toEqual({ outcome: "acknowledge" });
  });

  it("moves to Trash at send when every gate passes", () => {
    expect(decideResolution(ok)).toEqual({ outcome: "trash" });
  });

  it("asks first at draft, and trashes once approved", () => {
    expect(decideResolution({ ...ok, autonomy: "draft" })).toEqual({ outcome: "propose-trash" });
    expect(decideResolution({ ...ok, autonomy: "draft", approved: true })).toEqual({
      outcome: "trash",
    });
  });

  it("names the first gate that stops a move to Trash, and still acknowledges", () => {
    expect(decideResolution({ ...ok, adapterCanTrash: false })).toEqual({
      outcome: "blocked",
      gate: "adapter_cannot_trash",
    });
    expect(decideResolution({ ...ok, mailboxWriteEnabled: false })).toEqual({
      outcome: "blocked",
      gate: "mailbox_write_disabled",
    });
    expect(decideResolution({ ...ok, paused: true })).toEqual({
      outcome: "blocked",
      gate: "paused",
    });
  });

  it("does nothing on its own to a held signal, not even acknowledge", () => {
    expect(decideResolution({ ...ok, held: true })).toEqual({ outcome: "held" });
    expect(decideResolution({ ...ok, do: "acknowledge", held: true })).toEqual({
      outcome: "held",
    });
    expect(decideResolution({ ...ok, autonomy: "observe", held: true })).toEqual({
      outcome: "observe",
    });
  });
});

describe("on_absorb rules", () => {
  const base = {
    name: "n",
    scope: { kind: "person", value: "promo@example.test" },
    posture: "absorb",
    autonomy: "observe",
    standard: "s",
  };
  it("are accepted in a Direction", () => {
    const ok = DirectionConfigSchema.safeParse({
      ...base,
      resolve: [{ when: "on_absorb", do: "trash" }],
    });
    expect(ok.success).toBe(true);
  });
  it("absorbRuleFor takes the first on_absorb rule and ignores the GitHub ones", () => {
    expect(
      absorbRuleFor([
        { when: "pr_closed", do: "trash" },
        { when: "on_absorb", do: "acknowledge" },
        { when: "on_absorb", do: "trash" },
      ]),
    ).toEqual({ when: "on_absorb", do: "acknowledge" });
    expect(absorbRuleFor([{ when: "pr_closed", do: "trash" }])).toBeNull();
    expect(absorbRuleFor([])).toBeNull();
  });
  it("never fit a pull request or an issue", () => {
    const rules = [{ when: "on_absorb" as const, do: "trash" as const }];
    expect(ruleFor(rules, "pr", "closed")).toBeNull();
    expect(ruleFor(rules, "issue", "closed")).toBeNull();
  });
});
