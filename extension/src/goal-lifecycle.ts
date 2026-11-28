import * as vscode from "vscode";
import { apiFetch } from "./api-client.js";
import { type Goal, parseFocusFull } from "./goals.js";

/**
 * The "mark done" flow shared by the Queue and the Goal detail panel: confirm
 * what happens to open sub-goals and to signals still waiting, then close the
 * goal. Returns true when the goal was marked done; false on Cancel or error
 * (which is shown).
 */
export async function doneGoal(
  goal: Goal,
  goals: readonly Goal[],
  waitingSignals: number,
): Promise<boolean> {
  const parent = goal.parentId ? goals.find((g) => g.id === goal.parentId) : undefined;
  let subGoals: "done" | "parent" = "parent";
  if (goals.some((g) => g.parentId === goal.id)) {
    const done = "Mark them done too";
    const up = parent ? `Move them under “${parent.title}”` : "Make them top-level goals";
    const pick = await vscode.window.showWarningMessage(
      `“${goal.title}” has open sub-goals.`,
      { modal: true },
      done,
      up,
    );
    if (!pick) return false;
    subGoals = pick === done ? "done" : "parent";
  }
  if (waitingSignals > 0) {
    const handled = "Mark them handled";
    const pick = await vscode.window.showWarningMessage(
      `Signals are still waiting on “${goal.title}”. Marking the goal done marks them handled.`,
      { modal: true },
      handled,
    );
    // Cancel leaves the goal open and the signals waiting.
    if (pick !== handled) return false;
  }
  try {
    await apiFetch(`/goals/${encodeURIComponent(goal.id)}/done`, {
      method: "POST",
      body: JSON.stringify({ subGoals }),
    });
    return true;
  } catch (err) {
    vscode.window.showErrorMessage(`mind: could not mark the goal done. ${String(err)}`);
    return false;
  }
}

/**
 * Puts a goal in the focus set, or moves it to Later. When the set is full,
 * asks which goal to move to Later first.
 */
export async function setGoalFocused(goalId: string, focused: boolean): Promise<void> {
  const what = focused ? "focus the goal" : "move the goal to Later";
  try {
    await apiFetch(`/goals/${encodeURIComponent(goalId)}/focus`, {
      method: focused ? "POST" : "DELETE",
    });
  } catch (err) {
    const full = focused ? parseFocusFull(err) : null;
    if (!full) {
      vscode.window.showErrorMessage(`mind: could not ${what}. ${String(err)}`);
      return;
    }
    const choice = await vscode.window.showQuickPick(
      full.focused.map((g) => ({ label: g.title, id: g.id })),
      {
        placeHolder: `Focus is full (${full.limit}). Move which goal to Later?`,
      },
    );
    if (choice) {
      try {
        await apiFetch(`/goals/${encodeURIComponent(choice.id)}/focus`, { method: "DELETE" });
        await apiFetch(`/goals/${encodeURIComponent(goalId)}/focus`, { method: "POST" });
      } catch (swapErr) {
        vscode.window.showErrorMessage(`mind: could not swap the goals. ${String(swapErr)}`);
      }
    }
  }
}
