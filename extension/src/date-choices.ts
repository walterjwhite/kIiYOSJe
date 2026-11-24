/**
 * Choosing a day: the same short list wherever a date is asked for (planning a
 * Queue item, a goal's review date or deadline), plus "Pick a date…" and a way
 * to clear it. The conversion to a goal date is in goal-dates.ts.
 */

import * as vscode from "vscode";
import { addDays, nextMonday, parsePlanDate, planLabel } from "./queue-view.js";

/** undefined = cancelled, null = the "none" choice (clear), otherwise YYYY-MM-DD. */
export async function pickDay(
  today: string,
  placeHolder: string,
  noneLabel: string,
  noneDescription: string,
): Promise<string | null | undefined> {
  const fmt = (d: string) => planLabel(d, today);
  const choices: Array<{ label: string; description?: string; date: string | null | "custom" }> = [
    { label: "Today", description: today, date: today },
    { label: "Tomorrow", description: addDays(today, 1), date: addDays(today, 1) },
    { label: "Next Monday", description: fmt(nextMonday(today)), date: nextMonday(today) },
    { label: "In a week", description: fmt(addDays(today, 7)), date: addDays(today, 7) },
    { label: "Pick a date…", date: "custom" },
    { label: noneLabel, description: noneDescription, date: null },
  ];
  const picked = await vscode.window.showQuickPick(choices, { placeHolder });
  if (!picked) return undefined;
  if (picked.date !== "custom") return picked.date;
  const typed = await vscode.window.showInputBox({
    prompt: "Date (YYYY-MM-DD)",
    value: addDays(today, 2),
    validateInput: (v) =>
      parsePlanDate(v, today) ? undefined : "Enter a real date, today or later: YYYY-MM-DD",
  });
  return typed === undefined ? undefined : parsePlanDate(typed, today);
}
