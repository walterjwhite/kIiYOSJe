import * as vscode from "vscode";
import { apiFetch } from "./api-client.js";
import type { Goal } from "./goals.js";

/** Every open goal below `goalId`, at any depth. A cycle cannot loop. */
export function subGoalsOf(goals: readonly Goal[], goalId: string): Goal[] {
  const out: Goal[] = [];
  const seen = new Set<string>([goalId]);
  for (let queue = [goalId]; queue.length > 0; ) {
    const parent = queue.shift() as string;
    for (const g of goals) {
      if (g.parentId === parent && !seen.has(g.id)) {
        seen.add(g.id);
        out.push(g);
        queue.push(g.id);
      }
    }
  }
  return out;
}

/** The confirmation text: what goes, and what stays. */
export function deletePrompt(title: string, subGoals: readonly Goal[]): string {
  const subs =
    subGoals.length === 0
      ? ""
      : ` Its ${subGoals.length} sub-goal${subGoals.length === 1 ? "" : "s"} will be deleted too: ${subGoals
          .slice(0, 5)
          .map((g) => `“${g.title}”`)
          .join(", ")}${subGoals.length > 5 ? ", …" : ""}.`;
  return `Delete “${title}”? This cannot be undone.${subs} Signals linked to it are not deleted: they are unlinked and stay in the Queue.`;
}

/**
 * Asks, then deletes the goal and its sub-goals. Returns true when it was
 * deleted; false on Cancel or an error (which is shown).
 */
export async function confirmAndDeleteGoal(goal: Goal, goals: readonly Goal[]): Promise<boolean> {
  const label = "Delete";
  const pick = await vscode.window.showWarningMessage(
    deletePrompt(goal.title, subGoalsOf(goals, goal.id)),
    { modal: true },
    label,
  );
  if (pick !== label) return false;
  try {
    await apiFetch(`/goals/${encodeURIComponent(goal.id)}`, { method: "DELETE" });
    return true;
  } catch (err) {
    vscode.window.showErrorMessage(`mind: could not delete the goal. ${String(err)}`);
    return false;
  }
}
