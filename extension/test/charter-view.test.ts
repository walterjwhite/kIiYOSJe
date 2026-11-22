import { describe, expect, it } from "vitest";
import {
  answers,
  CHARTER_QUESTION_CAP,
  type Charter,
  type CharterDraft,
  charterStage,
  draftDocument,
  latestNote,
  latestQuestion,
  questionsRemaining,
} from "../src/charter-view.js";

const charter = (over: Partial<Charter> = {}): Charter => ({
  id: "c1",
  thoughtId: "g1",
  status: "collecting",
  questionCount: 0,
  turns: [],
  draft: null,
  acceptedDirectionId: null,
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
  ...over,
});

const turn = (
  author: "operator" | "model",
  kind: "question" | "answer" | "note",
  text: string,
) => ({ at: "2026-11-01T00:00:00.000Z", author, kind, text });

const draft: CharterDraft = {
  name: "Vendor renewals",
  scope: { kind: "topic", value: "vendors" },
  posture: "draft",
  autonomy: "observe",
  standard: "Be brief.",
};

describe("charterStage", () => {
  it("starts before anything is asked", () => {
    expect(charterStage(charter())).toBe("start");
  });

  it("waits when the model's question is the last turn", () => {
    expect(
      charterStage(
        charter({ questionCount: 1, turns: [turn("model", "question", "who reads it?")] }),
      ),
    ).toBe("waiting");
  });

  it("offers the draft only once the charter is proposed with one", () => {
    expect(charterStage(charter({ status: "proposed", draft }))).toBe("draft");
    expect(charterStage(charter({ status: "proposed", draft: null }))).toBe("start");
  });

  it("is terminal after accept or abandon", () => {
    expect(charterStage(charter({ status: "accepted" }))).toBe("accepted");
    expect(charterStage(charter({ status: "abandoned" }))).toBe("abandoned");
  });
});

describe("turns", () => {
  const c = charter({
    questionCount: 2,
    turns: [
      turn("model", "question", "who reads it?"),
      turn("operator", "answer", "platform engineers"),
      turn("model", "question", "how often?"),
      turn("operator", "answer", "weekly"),
      turn("model", "note", "a reply deadline is missing"),
    ],
  });

  it("shows the latest question and ignores an operator question", () => {
    expect(latestQuestion(c)?.text).toBe("how often?");
    expect(
      latestQuestion(charter({ turns: [turn("operator", "question", "is this mine?")] })),
    ).toBeUndefined();
  });

  it("lists answers by author only", () => {
    expect(answers(c).map((t) => t.text)).toEqual(["platform engineers", "weekly"]);
  });

  it("surfaces the model's insufficient note separately", () => {
    expect(latestNote(c)?.text).toBe("a reply deadline is missing");
  });

  it("counts the questions left from the server's count", () => {
    expect(questionsRemaining(c)).toBe(CHARTER_QUESTION_CAP - 2);
    expect(questionsRemaining(charter({ questionCount: 9 }))).toBe(0);
  });
});

describe("draftDocument", () => {
  it("writes the draft as an indented document, observe included", () => {
    expect(draftDocument(draft)).toContain('"autonomy": "observe"');
    expect(draftDocument(draft)).toContain('"kind": "topic"');
    expect(draftDocument(draft).endsWith("\n")).toBe(true);
  });
});
