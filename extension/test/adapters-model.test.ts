import { describe, expect, it } from "vitest";
import {
  enablePrompt,
  installPrompt,
  packFacts,
  removePrompt,
  sendPrompt,
  stateLabel,
  type InspectionView,
  type PackSummaryView,
} from "../src/adapters-model.js";

const summary: PackSummaryView = {
  id: "acme-tickets",
  name: "Acme tickets",
  version: "1.2.0",
  publisher: "Acme Ltd",
  license: "MIT",
  reads: "Open tickets assigned to you in Acme.",
  canSend: true,
  hosts: ["api.acme.example"],
  credentialsSection: "acme-tickets",
  credentialKeys: ["apiKey"],
};
const found = (over: Partial<InspectionView> = {}): InspectionView => ({
  summary,
  problems: [],
  files: 12,
  bytes: 48_000,
  ...over,
});

describe("what the operator reads before installing", () => {
  it("states who wrote it, what it reads, whether it sends, and which credentials it needs", () => {
    const facts = packFacts(summary).join("\n");
    expect(facts).toContain("Acme tickets 1.2.0, by Acme Ltd. License: MIT.");
    expect(facts).toContain("It reads: Open tickets assigned to you in Acme.");
    expect(facts).toContain("Sending stays off until you switch it on");
    expect(facts).toContain('the "acme-tickets" section of credentials.yml (keys: apiKey)');
    expect(facts).toContain("api.acme.example");
    expect(facts).toContain("mind does not check this");
  });

  it("says plainly when a pack cannot send and needs no credentials", () => {
    const facts = packFacts({
      ...summary,
      canSend: false,
      credentialsSection: null,
      credentialKeys: [],
      hosts: [],
    }).join("\n");
    expect(facts).toContain("It says it cannot send. It only reads.");
    expect(facts).toContain("It needs no credentials.");
    expect(facts).toContain("lists no hosts");
  });

  it("the install text carries the not-reviewed warning and says it stays off", () => {
    const text = installPrompt(found());
    expect(text).toContain("Install the adapter “Acme tickets”?");
    expect(text).toContain(
      "mind has not reviewed this adapter and cannot see where it sends what it reads",
    );
    expect(text).toContain("only install code you trust");
    expect(text).toContain("leaves it off");
    expect(text).toContain("12 files, 47 KB");
  });

  it("explains why a pack cannot be installed, without offering to", () => {
    const text = installPrompt(
      found({ problems: ["the id gmail is already taken", "this pack has no program for win32"] }),
    );
    expect(text).toContain(
      "It cannot be installed: the id gmail is already taken; this pack has no program for win32.",
    );
    expect(text).not.toContain("Install the adapter");
  });

  it("the enable, send and remove texts say what each does and does not do", () => {
    expect(enablePrompt(summary)).toContain("separate program");
    expect(enablePrompt(summary)).toContain("sending off");
    expect(sendPrompt(summary)).toContain("approve it in the Queue");
    expect(sendPrompt(summary)).toContain("cannot see what the adapter does");
    expect(removePrompt(summary)).toContain("credentials are not touched");
  });

  it("labels states in words", () => {
    expect(stateLabel({ state: "observe" })).toBe("Running, sending off");
    expect(stateLabel({ state: "disabled" })).toBe("Off");
    expect(stateLabel({ state: "not configured" })).toBe("Not configured");
    expect(stateLabel(null)).toBe("Built in");
  });
});
