/**
 * Whether this window hides real data (redact.ts). Kept in memory only: it
 * lasts until the window closes or the command is run again, so it can never be
 * left on by accident in a saved setting. No vscode import, so it is testable.
 */

import { resetRedaction } from "./redact.js";

let on = false;

export function presentationMode(): boolean {
  return on;
}

export function setPresentationMode(value: boolean): void {
  if (on && !value) resetRedaction();
  on = value;
}
