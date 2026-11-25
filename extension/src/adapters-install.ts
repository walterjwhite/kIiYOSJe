import * as vscode from "vscode";
import { type InspectionView, installPrompt } from "./adapters-model.js";
import { apiFetch } from "./api-client.js";

/**
 * "mind: Install Adapter from Folder…". Asks for a folder, shows what the pack says
 * about itself, and copies it only after a modal confirmation. Nothing is downloaded and
 * nothing is enabled: the pack is installed off. Returns the installed id, or undefined.
 */
export async function installAdapterFromFolder(): Promise<string | undefined> {
  const picked = await vscode.window.showOpenDialog({
    canSelectFolders: true,
    canSelectFiles: false,
    canSelectMany: false,
    openLabel: "Inspect adapter",
    title: "Choose the adapter folder (it contains adapter.json)",
  });
  const folder = picked?.[0]?.fsPath;
  if (!folder) return undefined;

  let found: InspectionView;
  try {
    found = await apiFetch<InspectionView>("/adapters/inspect", {
      method: "POST",
      body: JSON.stringify({ path: folder }),
    });
  } catch (err) {
    vscode.window.showErrorMessage(`mind: that folder is not an adapter. ${String(err)}`);
    return undefined;
  }

  if (found.problems.length > 0) {
    await vscode.window.showWarningMessage(installPrompt(found), { modal: true });
    return undefined;
  }
  const install = "Install";
  const pick = await vscode.window.showWarningMessage(
    installPrompt(found),
    { modal: true },
    install,
  );
  if (pick !== install) return undefined;

  try {
    await apiFetch("/adapters/install", { method: "POST", body: JSON.stringify({ path: folder }) });
  } catch (err) {
    vscode.window.showErrorMessage(`mind: could not install the adapter. ${String(err)}`);
    return undefined;
  }
  vscode.window.showInformationMessage(
    `mind: installed ${found.summary.name}. It is off. Turn it on in Settings, under Adapters.`,
  );
  return found.summary.id;
}
