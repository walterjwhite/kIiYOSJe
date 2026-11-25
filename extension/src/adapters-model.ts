/**
 * Plain-language wording for installing and managing adapter packs (spec: adapter-packs,
 * requirement 6). No vscode import, so it is unit-tested. Everything is shown before the
 * operator confirms anything.
 */

export interface PackSummaryView {
  id: string;
  name: string;
  version: string;
  publisher: string;
  license: string;
  reads: string;
  canSend: boolean;
  hosts: string[];
  credentialsSection: string | null;
  credentialKeys: string[];
}

export interface InspectionView {
  summary: PackSummaryView;
  problems: string[];
  files: number;
  bytes: number;
}

export interface AdapterStatusView {
  state: "not configured" | "observe" | "ok" | "failing" | "disabled";
  lastSuccessAt?: string | null;
  reason?: string;
  version?: string;
  publisher?: string;
}

export interface PackInfoView {
  id: string;
  summary: PackSummaryView | null;
  problem?: string;
  enabled: boolean;
  sendEnabled: boolean;
  status: AdapterStatusView;
}

export interface BuiltInView {
  id: string;
  kind: "built-in";
  account: string | null;
  canSend: boolean;
  status: AdapterStatusView | null;
}

export interface AdaptersView {
  platform: string;
  liveAllowed: boolean;
  builtIn: BuiltInView[];
  packs: PackInfoView[];
}

const size = (bytes: number): string =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** The facts about a pack, in order, for the install and enable dialogs. */
export function packFacts(s: PackSummaryView): string[] {
  return [
    `${s.name} ${s.version}, by ${s.publisher}. License: ${s.license}.`,
    `It reads: ${s.reads}`,
    s.canSend
      ? "It says it can send replies. Sending stays off until you switch it on for this adapter."
      : "It says it cannot send. It only reads.",
    s.credentialsSection
      ? `It needs the "${s.credentialsSection}" section of credentials.yml${
          s.credentialKeys.length ? ` (keys: ${s.credentialKeys.join(", ")})` : ""
        }. mind passes it only that section.`
      : "It needs no credentials.",
    s.hosts.length
      ? `It says it contacts: ${s.hosts.join(", ")}. mind does not check this.`
      : "It lists no hosts it contacts. mind does not check this.",
  ];
}

const REMINDER =
  "mind has not reviewed this adapter and cannot see where it sends what it reads. It runs as a separate program on this computer, as you, so only install code you trust. Before you rely on it, check that its author documents the service it uses, that it uses your own credentials, that it asks for the least access, and that you can revoke that access.";

/** The text of the install dialog. */
export function installPrompt(found: InspectionView): string {
  const lines = [...packFacts(found.summary), `${found.files} files, ${size(found.bytes)}.`];
  if (found.problems.length > 0) {
    return `${lines.join("\n\n")}\n\nIt cannot be installed: ${found.problems.join("; ")}.`;
  }
  return `Install the adapter “${found.summary.name}”?\n\n${lines.join("\n\n")}\n\n${REMINDER}\n\nInstalling copies it into your mind folder and leaves it off.`;
}

export function enablePrompt(s: PackSummaryView): string {
  return `Enable “${s.name}”?\n\n${packFacts(s).join("\n\n")}\n\nIt starts as a separate program. It begins with sending off, and its messages go through the same checks as any other source.`;
}

export function sendPrompt(s: PackSummaryView): string {
  return `Let “${s.name}” send replies?\n\nA reply is still sent only when you approve it in the Queue, or when its Direction is set to send, sending is enabled in Settings, and sending is not paused. mind cannot see what the adapter does with a reply once it hands it over.`;
}

export function removePrompt(s: PackSummaryView): string {
  return `Remove “${s.name}”?\n\nThis deletes its folder from your mind folder. Your credentials are not touched.`;
}

const STATE_LABEL: Record<AdapterStatusView["state"], string> = {
  "not configured": "Not configured",
  observe: "Running, sending off",
  ok: "Running",
  failing: "Failing",
  disabled: "Off",
};

export function stateLabel(status: AdapterStatusView | null | undefined): string {
  return status ? STATE_LABEL[status.state] : "Built in";
}
