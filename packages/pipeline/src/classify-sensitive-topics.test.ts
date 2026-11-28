import { beforeEach, describe, expect, it, vi } from "vitest";
import { classify } from "./classify.js";

const prompts: string[] = [];

vi.mock("@mind/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mind/core")>();
  return { ...actual, aiConfigured: () => true };
});

vi.mock("./model.js", () => ({
  generateStructured: async (_schema: unknown, req: { prompt: string }) => {
    prompts.push(req.prompt);
    return {
      confidence: 0.9,
      intent: "x",
      signalKind: "question",
      urgency: "low",
      commitment: null,
      commitmentDueDate: null,
      escalateBy: null,
      sensitiveTopics: [],
      answerable: true,
      answerBlocker: null,
    };
  },
}));

const base = {
  signalBody: "hello",
  sender: "a@example.com",
  standard: "s",
  receivedAt: new Date("2026-01-01T00:00:00Z"),
};

beforeEach(() => {
  prompts.length = 0;
});

describe("classify sensitive topic instruction", () => {
  it("tells the model to tag only the sensitive substance, not routine mentions", async () => {
    await classify({ ...base, sensitiveTopicNames: ["financial", "health", "legal"] });
    const prompt = prompts[0] ?? "";
    expect(prompt).toContain("financial, health, legal");
    // Issue #24: "is about" made the model tag every payment and invoice.
    // The instruction must narrow tagging to substance that needs a human.
    expect(prompt).toContain("sensitive substance");
    expect(prompt).toContain("Routine business is not enough");
  });

  it("adds no topic block when the operator has no enabled topics", async () => {
    await classify({ ...base, sensitiveTopicNames: [] });
    await classify(base);
    expect(prompts[0]).toBe(prompts[1]);
    expect(prompts[0]).not.toContain("sensitive substance");
  });
});
