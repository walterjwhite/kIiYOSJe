#!/usr/bin/env node
/**
 * Live-model smoke test for goal charters.
 *
 * Not part of `vitest`: tests never call a real provider (AGENTS.md). This
 * script is the documented manual check (tasks.md, item 13). It uses a
 * throwaway config directory pinned to Ollama, so the two synthetic messages
 * below never leave the machine, and it never needs or touches the operator's
 * own ai.json.
 *
 *   node scripts/smoke-charter.mjs
 *
 * What it shows:
 *   1. a charter answer reaches the drafter's prompt;
 *   2. the reply changes because of it (the answer asks for a reference token,
 *      so the check is lexical rather than a vibe);
 *   3. a Direction at autonomy observe still cannot send, whatever the model
 *      says — `decide()` is the same gate the pipeline uses.
 *
 * Exit codes: 0 pass, 1 a check failed (replies printed, synthetic only),
 * 2 no model reachable.
 */

import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const configDir = mkdtempSync(join(tmpdir(), "mind-smoke-charter-"));
writeFileSync(
  join(configDir, "ai.json"),
  JSON.stringify(
    { provider: "ollama", classifyModel: "qwen3:8b", draftModel: "qwen3:8b" },
    null,
    2,
  ),
);
process.env["MIND_CONFIG_DIR"] = configDir;
process.env["MIND_DATA_DIR"] = mkdtempSync(join(tmpdir(), "mind-smoke-data-"));
delete process.env["MIND_AI_API_KEY"];
delete process.env["MIND_AI_PROVIDER"];

const { aiConfigured, aiProvider, draftModel } = await import("../packages/core/dist/index.js");
const { draft, charterForPrompt, decide } = await import("../packages/pipeline/dist/index.js");

if (!aiConfigured()) {
  console.error("smoke: no model reachable. Start Ollama (ollama serve) and pull a model.");
  process.exit(2);
}

const classifierOutput = {
  confidence: 0.9,
  intent: "renewal confirmation request",
  signalKind: "question",
  urgency: "medium",
  commitment: null,
  commitmentDueDate: null,
  escalateBy: null,
  sensitiveTopics: [],
  answerable: true,
  answerBlocker: null,
};

const message = {
  senderBody: "Can you confirm the renewal for next term?",
  sender: "vendor@example.com",
  standard: "Answer the question briefly and confirm the renewal.",
  classifierOutput,
};

const charter = charterForPrompt([
  {
    author: "operator",
    kind: "answer",
    text: "Always quote our invoice reference INV-42 in the first sentence of the reply.",
  },
]);

const started = Date.now();
const base = await draft(message);
const withCharter = await draft({ ...message, charter: charter.text });
const elapsed = ((Date.now() - started) / 1000).toFixed(1);

const gate = decide({
  posture: "draft",
  autonomy: "observe",
  adapterCanSend: true,
  confidence: 0.99,
  confidenceMin: 0.1,
  classifierOutput,
  guards: { triggered: false },
});

const checks = [
  ["both replies were generated", typeof base === "string" && typeof withCharter === "string"],
  ["the charter answer is in the prompt", charter.text.includes("INV-42")],
  ["the reply changed", base !== withCharter],
  ["the reply follows the charter", /INV-42/.test(withCharter ?? "")],
  ["observe cannot send", gate.shouldSend === false],
];

console.log(`model      ${aiProvider()} / ${draftModel()}`);
console.log(`elapsed    ${elapsed}s`);
console.log(`base       ${base?.length ?? 0} chars`);
console.log(`chartered  ${withCharter?.length ?? 0} chars`);
console.log(`decision   ${gate.disposition}, shouldSend=${gate.shouldSend}`);

let failed = false;
for (const [name, ok] of checks) {
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}`);
  if (!ok) failed = true;
}
if (failed) {
  // Synthetic text only — no operator data is involved.
  console.error("\n--- base reply ---\n" + base);
  console.error("\n--- charter reply ---\n" + withCharter);
  process.exit(1);
}
console.log("\ncharter smoke passed");
