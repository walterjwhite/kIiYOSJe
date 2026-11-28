/**
 * Mail the pull request and issue rule moves to Trash (pr-resolution spec), as the
 * Queue and the Digest see it. Pure, so it can be tested without VS Code.
 *
 * Two different things, shown in two different places:
 *   - a move waiting for your approval is a decision, so it is in the Queue;
 *   - a move already made is news you can read later, so it is in the Digest.
 */

/** One row of GET /resolutions. */
export interface Resolution {
  id: string;
  signalId: string;
  status: "trash_pending" | "trashed";
  key: string | null;
  state: string | null;
  /** The rule or gesture that moved it: pr_closed, pr_merged, issue_closed, on_absorb, acknowledge. */
  rule: string | null;
  sender: string;
  subject: string | null;
  movedAt: string | null;
}

/** Moved mail is offered back for a day; after that it is still in Gmail's Trash for 30. */
export const RESTORE_OFFER_MS = 24 * 3_600_000;

/** Moves that wait for you to approve or keep them. */
export function pendingMoves(resolutions: readonly Resolution[]): Resolution[] {
  return resolutions.filter((r) => r.status === "trash_pending");
}

/** Mail moved to Trash within the restore window, in the order the server listed it. */
export function recentMoves(resolutions: readonly Resolution[], now: number): Resolution[] {
  return resolutions.filter(
    (r) => r.status === "trashed" && r.movedAt && now - Date.parse(r.movedAt) < RESTORE_OFFER_MS,
  );
}

/** "Acknowledged — moved to Trash", "Pull request merged", "Issue closed", or "Absorbed — moved to Trash". */
export function resolutionWhat(r: Resolution): string {
  if (r.rule === "acknowledge") return "Acknowledged — moved to Trash";
  if (r.rule === "on_absorb" || (!r.key && !r.state)) return "Absorbed — moved to Trash";
  return `${r.key?.startsWith("issue:") ? "Issue" : "Pull request"} ${r.state === "merged" ? "merged" : "closed"}`;
}
