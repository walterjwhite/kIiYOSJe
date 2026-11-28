/**
 * The writes the Digest panels can make, shared by the Overview and the
 * per-section panels. Each toasts on failure and resolves; the caller reloads.
 */

import * as vscode from "vscode";
import { apiFetch } from "./api-client.js";
import { acknowledgeSignal } from "./queue-actions.js";
import type { Resolution } from "./resolutions.js";

/** Posts one digest action; toasts and resolves false on failure. */
async function post(urlPath: string, body: unknown, what: string): Promise<boolean> {
  try {
    await apiFetch(urlPath, { method: "POST", body: JSON.stringify(body) });
    return true;
  } catch (err) {
    vscode.window.showErrorMessage(`mind: could not ${what}. ${String(err).slice(0, 300)}`);
    return false;
  }
}

/** Hides time-sensitive items. The meeting, conversation, or Thought itself is untouched. */
export async function dismissDigestItems(ids: readonly string[]): Promise<void> {
  // /digest/dismiss takes at most 50 ids per call.
  for (let i = 0; i < ids.length; i += 50) {
    await post("/digest/dismiss", { ids: ids.slice(i, i + 50) }, "dismiss it");
  }
}

/** Marks one signal handled. It leaves the Digest; nothing else changes. */
export async function ackDigestSignal(id: string): Promise<void> {
  try {
    await acknowledgeSignal(id);
  } catch (err) {
    vscode.window.showErrorMessage(`mind: could not acknowledge it. ${String(err)}`);
  }
}

/** Takes a message mind moved to Trash back out. Only a listed move can be restored. */
export async function restoreMovedEmail(id: string): Promise<void> {
  await post(`/resolutions/${encodeURIComponent(id)}/restore`, {}, "restore it");
}

/** Restores every move still inside the restore window, one at a time. */
export async function restoreAllMoved(moved: readonly Resolution[]): Promise<void> {
  for (const r of moved) await restoreMovedEmail(r.id);
}

/** Marks every unread filed signal read — the whole Filed mail section. */
export async function markDigestRead(): Promise<void> {
  await post("/digest/read", {}, "mark the digest read");
}

/** Puts a filed signal into Map, unlinked, so it can be tied to a goal. */
export async function unfileDigestSignal(id: string): Promise<void> {
  await post(`/digest/${encodeURIComponent(id)}/unfile`, {}, "move it to Map");
}
