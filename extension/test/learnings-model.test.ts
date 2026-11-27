import { describe, expect, it } from "vitest";
import type { ProposalView } from "../src/learnings-model.js";
import { describeProposal, describeSchedule, proposalDetailRows } from "../src/learnings-model.js";

const base: ProposalView = {
  kind: "narrow",
  directionId: "work/boss",
  field: "confidenceMin",
  currentValue: 0.7,
  proposedValue: 0.75,
  rationale: "raw",
  evidence: { total: 10, discarded: 4, sent: 6, overrideRate: 0.4 },
};

describe("describeProposal", () => {
  const drafted: ProposalView = {
    kind: "new",
    directionId: null,
    field: "direction",
    currentValue: null,
    proposedValue: {
      name: "Vendor invoices",
      scope: { kind: "person", value: "vendor@example.test" },
      posture: "draft",
      autonomy: "observe",
      standard: "Confirm the payment date in one line.",
      matchPrompt: "An invoice or payment reminder.",
      responsePrompt: "Two friendly sentences.",
    },
    rationale:
      "5 messages from vendor@example.test matched no Direction in the last 7 days. You replied to 4, left waiting 1. This Direction would have handled them that way.",
    evidence: { total: 5, discarded: 0, sent: 0, overrideRate: 0 },
    draftedBy: "model",
  };

  it("shows a drafted Direction as a Direction to review, not as a bare sender", () => {
    const t = describeProposal(drafted);
    expect(t.headline).toBe("Vendor invoices");
    expect(t.change).toContain("vendor@example.test");
    expect(t.change).toContain("draft");
    expect(t.change).not.toContain("[object Object]");
    expect(t.why).toContain("You replied to 4");
    expect(t.why).toContain("Worded by your model");
    expect(t.draft).toEqual([
      ["Name", "Vendor invoices"],
      ["Matches", "person: vendor@example.test"],
      ["Posture", "draft"],
      ["Autonomy", "observe (only records what it would do)"],
      ["Standard", "Confirm the payment date in one line."],
      ["Matches when", "An invoice or payment reminder."],
      ["Response guidance", "Two friendly sentences."],
    ]);
    expect(t.effect).toContain("opens");
  });

  it("says when a draft was built from counts alone, with no model", () => {
    expect(describeProposal({ ...drafted, draftedBy: "rules" }).why).toContain(
      "Built from counts alone",
    );
  });

  it("still names the sender for the older form of the suggestion", () => {
    const t = describeProposal({
      ...drafted,
      field: "scope.value",
      proposedValue: "vendor@example.test",
      draftedBy: undefined,
    });
    expect(t.headline).toBe("vendor@example.test");
    expect(t.draft).toBeUndefined();
  });

  it("explains a narrow proposal with percentages and counts", () => {
    const t = describeProposal(base);
    expect(t.headline).toBe('Be pickier about "work/boss"');
    expect(t.change).toContain("70% → 75%");
    expect(t.why).toContain("discarded 4 of its 10 decisions");
    expect(t.why).toContain("40%");
    expect(t.effect).toContain("directions/work/boss.yaml");
  });

  it("explains lowering the confidence bar", () => {
    const t = describeProposal({
      ...base,
      kind: "widen",
      currentValue: 0.7,
      proposedValue: 0.65,
      evidence: { total: 20, discarded: 1, sent: 15, overrideRate: 0.05 },
    });
    expect(t.headline).toBe('Be less picky about "work/boss"');
    expect(t.change).toContain("70% → 65%");
  });

  it("explains an autonomy step and reminds that send gates still apply", () => {
    const draft = describeProposal({
      ...base,
      kind: "widen",
      field: "autonomy",
      currentValue: "observe",
      proposedValue: "draft",
    });
    expect(draft.headline).toBe('Start drafting replies for "work/boss"');
    expect(draft.change).toContain("observe (only records what it would do)");

    const send = describeProposal({
      ...base,
      kind: "widen",
      field: "autonomy",
      currentValue: "draft",
      proposedValue: "send",
    });
    expect(send.headline).toBe('Allow "work/boss" to send');
    expect(send.change).toContain("MIND_SEND_ENABLED=true");
  });

  it("explains a new Direction without technical field names", () => {
    const t = describeProposal({
      kind: "new",
      directionId: null,
      field: "scope.value",
      currentValue: null,
      proposedValue: "news@example.com",
      rationale: "raw",
      evidence: { total: 3, discarded: 0, sent: 0, overrideRate: 0 },
    });
    expect(t.headline).toBe("news@example.com");
    expect(t.why).toContain("3 messages");
    expect(t.why).not.toContain("scope.value");
    expect(t.effect).toContain("Nothing is created for you");
  });

  it("uses singular nouns for a count of one", () => {
    const t = describeProposal({ ...base, evidence: { ...base.evidence, total: 1, discarded: 1 } });
    expect(t.why).toContain("1 decision ");
  });
});

describe("describeSchedule", () => {
  const fmt = (iso: string) => `at ${iso}`;
  const window = { windowStart: "00:00", windowEnd: "04:00" };

  it("states the window and that it has not run", () => {
    const s = describeSchedule({ window, lastRun: null }, fmt);
    expect(s).toContain("between 00:00 and 04:00");
    expect(s).toContain("It has not run yet.");
  });

  it("states the last run and who started it", () => {
    const s = describeSchedule(
      { window, lastRun: { at: "T", trigger: "schedule", proposalCount: 1 } },
      fmt,
    );
    expect(s).toContain("Last run: at T, overnight, 1 new suggestion.");
    expect(
      describeSchedule({ window, lastRun: { at: "T", trigger: "manual", proposalCount: 0 } }, fmt),
    ).toContain("by you, 0 new suggestions");
  });

  it("includes the runtime when known and omits it for older runs", () => {
    const run = { at: "T", trigger: "manual" as const, proposalCount: 2 };
    expect(describeSchedule({ window, lastRun: { ...run, durationMs: 4200 } }, fmt)).toContain(
      "by you, took 4.2 s, 2 new suggestions.",
    );
    expect(describeSchedule({ window, lastRun: run }, fmt)).toContain("by you, 2 new suggestions.");
  });

  it("says a run is in progress", () => {
    expect(describeSchedule({ window, lastRun: null, running: true }, fmt)).toContain(
      "Running now.",
    );
  });

  it("describes the idle trigger and its settings", () => {
    const idleWindow = {
      ...window,
      idleEnabled: true,
      idleMinutes: 10,
      minNewDecisions: 5,
      minGapMinutes: 60,
    };
    const s = describeSchedule(
      { window: idleWindow, lastRun: { at: "T", trigger: "idle", proposalCount: 1 } },
      fmt,
    );
    expect(s).toContain("idle for 10 min and at least 5 new decisions came in");
    expect(s).toContain("at most once every 1 h");
    expect(s).toContain("Last run: at T, when idle,");
    expect(
      describeSchedule({ window: { ...idleWindow, idleEnabled: false }, lastRun: null }, fmt),
    ).not.toContain("idle for");
  });
});

describe("proposalDetailRows", () => {
  const stamp = (iso: string) => `at ${iso}`;
  const detail = {
    eventId: "p1",
    at: "2026-11-20T02:00:00.100Z",
    status: "accepted" as const,
    source: "loop" as const,
    resolvedAt: "2026-11-21T08:00:00.000Z",
    proposal: base,
    run: {
      at: "2026-11-20T02:00:00.000Z",
      trigger: "manual" as const,
      durationMs: 480,
      insight: "x",
    },
    direction: {
      id: "work/boss",
      name: "boss",
      autonomy: "draft",
      confidenceMin: 0.75,
      enabled: true,
    },
  };
  const rows = (d: Parameters<typeof proposalDetailRows>[0]) =>
    Object.fromEntries(proposalDetailRows(d, stamp));

  it("lists when it was suggested and answered, the run, the Direction now, and the counts", () => {
    expect(rows(detail)).toEqual({
      Status: "Accepted",
      Suggested: "at 2026-11-20T02:00:00.100Z",
      Answered: "at 2026-11-21T08:00:00.000Z",
      "Learning run": "Started by you, at 2026-11-20T02:00:00.000Z, took 480 ms",
      Direction: "boss (work/boss)",
      "Direction now": "draft, minimum confidence 75%, on",
      Evidence:
        "10 decisions in the 7 days before it was suggested: 4 discarded, 6 sent (40% discarded)",
    });
  });

  it("says when a suggestion is still waiting, has no recorded run, or names a new Direction", () => {
    const r = rows({
      ...detail,
      status: "pending",
      resolvedAt: null,
      run: null,
      direction: null,
      proposal: { ...base, kind: "new", directionId: null, proposedValue: "a@example.test" },
    });
    expect(r["Status"]).toBe("Waiting for your answer");
    expect(r["Answered"]).toBeUndefined();
    expect(r["Learning run"]).toBe("Not linked to a recorded run");
    expect(r["Direction"]).toBe("A new Direction");
    expect(r["Direction now"]).toBeUndefined();
  });

  it("does not present a charter suggestion as counted evidence", () => {
    const r = rows({ ...detail, source: "charter" });
    expect(r["Evidence"]).toBe("From a goal charter you wrote, not from counting decisions");
  });

  it("names nightly and idle runs", () => {
    expect(
      rows({ ...detail, run: { ...detail.run, trigger: "schedule" } })["Learning run"],
    ).toMatch(/^Overnight/);
    expect(rows({ ...detail, run: { ...detail.run, trigger: "idle" } })["Learning run"]).toMatch(
      /^When you were idle/,
    );
  });
});

describe("describeProposal for a drafted learning", () => {
  const note: ProposalView = {
    kind: "learning",
    directionId: "work/vendors",
    field: "learning",
    currentValue: null,
    proposedValue: {
      fileName: "work-vendors-keep-replies-short.md",
      title: "Keep replies short",
      applies: "draft",
      content: "---\ntitle: Keep replies short\napplies: draft\n---\nReply in one sentence.\n",
    },
    rationale: "You corrected mind 4 times.",
    evidence: { total: 4, discarded: 1, sent: 0, overrideRate: 1 },
    draftedBy: "model",
  };

  it("names the note, its scope, and shows its words without the front matter", () => {
    const text = describeProposal(note);
    expect(text.headline).toBe("New note: Keep replies short");
    expect(text.change).toContain("the work/vendors Direction");
    expect(text.draft).toEqual([["Note", "Reply in one sentence."]]);
  });

  it("says Accept opens an unsaved file and writes nothing", () => {
    const { effect } = describeProposal(note);
    expect(effect).toContain("unsaved file");
    expect(effect).toContain("Nothing is written for you");
  });

  it("still describes a suggestion whose value is unreadable", () => {
    const text = describeProposal({ ...note, proposedValue: 42 });
    expect(text.headline).toBe("New learning note");
  });
});

describe("proposalDetailRows for a drafted learning", () => {
  it("counts corrections over 30 days, not decisions over 7", () => {
    const rows = proposalDetailRows(
      {
        eventId: "p",
        at: "2026-11-20T00:00:00.000Z",
        status: "pending",
        resolvedAt: null,
        source: "loop",
        run: null,
        direction: null,
        proposal: {
          kind: "learning",
          directionId: null,
          field: "learning",
          currentValue: null,
          proposedValue: null,
          rationale: "r",
          evidence: { total: 4, discarded: 1, sent: 0, overrideRate: 1 },
        },
      } as never,
      (iso) => iso,
    );
    const evidence = rows.find(([k]) => k === "Evidence")?.[1] ?? "";
    expect(evidence).toContain("4 corrections in the 30 days");
    expect(evidence).not.toContain("discarded)");
  });
});
