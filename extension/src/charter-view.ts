/**
 * Goal charter state for the panel, with no `vscode` import so it is testable.
 *
 * The panel renders this directly: one current question or draft, the answers
 * labelled by author, and the three decisions (preview, accept, abandon). There
 * is deliberately no free-form history view — the default avatars/provider
 * drop-downs are `structured` data, not a chat.
 */

export type CharterStatus = "collecting" | "proposed" | "accepted" | "abandoned";
export type CharterStage = "start" | "waiting" | "draft" | "accepted" | "abandoned";

export interface CharterTurn {
  at: string;
  author: "operator" | "model";
  kind: "question" | "answer" | "note";
  text: string;
}

export interface CharterDraft {
  name: string;
  scope: { kind: string; value: string };
  posture: string;
  autonomy: string;
  standard: string;
  matchPrompt?: string | null;
  responsePrompt?: string | null;
}

export interface Charter {
  id: string;
  thoughtId: string;
  status: CharterStatus;
  questionCount: number;
  turns: CharterTurn[];
  draft: CharterDraft | null;
  acceptedDirectionId: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Mirrors CHARTER_MAX_QUESTIONS on the server; shown, never enforced here. */
export const CHARTER_QUESTION_CAP = 3;

/** The most recent turn of a kind, or undefined. */
export function latestTurn(charter: Charter, kind: CharterTurn["kind"]): CharterTurn | undefined {
  for (let i = charter.turns.length - 1; i >= 0; i -= 1) {
    const turn = charter.turns[i];
    if (turn && turn.kind === kind) return turn;
  }
  return undefined;
}

export function latestQuestion(charter: Charter): CharterTurn | undefined {
  const turn = latestTurn(charter, "question");
  return turn?.author === "model" ? turn : undefined;
}

/** The model's "what is missing" note, shown as an explanation, not a question. */
export function latestNote(charter: Charter): CharterTurn | undefined {
  return latestTurn(charter, "note");
}

export function answers(charter: Charter): CharterTurn[] {
  return charter.turns.filter((t) => t.author === "operator");
}

export function questionsRemaining(charter: Charter): number {
  return Math.max(0, CHARTER_QUESTION_CAP - charter.questionCount);
}

/**
 * What the tab should offer. `waiting` means the model asked and the operator
 * has not answered; `draft` means there is something to review; `start` means
 * the charter exists but nothing has been asked yet.
 */
export function charterStage(charter: Charter): CharterStage {
  if (charter.status === "accepted") return "accepted";
  if (charter.status === "abandoned") return "abandoned";
  if (charter.status === "proposed" && charter.draft) return "draft";
  const last = charter.turns[charter.turns.length - 1];
  return last?.kind === "question" && last.author === "model" ? "waiting" : "start";
}

/** The draft as a document the operator can save as directions/<id>.yaml. */
export function draftDocument(draft: CharterDraft): string {
  return `${JSON.stringify(draft, null, 2)}\n`;
}
