#!/usr/bin/env node
/**
 * spec-index — regenerate .kiro/specs/README.md from the task lists.
 *
 * The index exists so a reviewer can see, in one table, which specs are shipped
 * and which are not, without opening 30 folders. The counts come from the same
 * checkboxes the work is tracked in, so the table cannot drift from the tasks.
 *
 * Usage: node scripts/spec-index.mjs [--check]
 *   --check  exit 1 if README.md is stale (for a pre-commit or a review)
 */

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = process.env.MIND_REPO_ROOT ?? resolve(dirname(fileURLToPath(import.meta.url)), "..");
const specsDir = join(root, ".kiro", "specs");
const outFile = join(specsDir, "README.md");

/** Specs whose status needs a sentence the checkboxes cannot say. */
const NOTES = {
  "bitbucket-adapter": "decided: external adapter pack, not built here",
  "jenkins-adapter": "decided: external adapter pack, not built here",
  "ci-failure-linking": "specified; implementation open in a pull request",
  "guidance-prompt": "not started; needs an issue with `human-approved-scope`",
  "knowledge-base": "separate extension; actions tasks S5+ not built",
  "steering-updates": "no task list; steering edits are tracked by commit",
};

const folders = readdirSync(specsDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

const rows = folders.map((name) => {
  let text = "";
  try {
    text = readFileSync(join(specsDir, name, "tasks.md"), "utf8");
  } catch {
    text = "";
  }
  const checked = (text.match(/^\s*- \[x\]/gm) ?? []).length;
  const open = (text.match(/^\s*- \[ \]/gm) ?? []).length;
  const status =
    checked === 0 && open === 0
      ? "no task list"
      : open === 0
        ? "complete"
        : checked === 0
          ? "not started"
          : "in progress";
  return { name, checked, open, status, note: NOTES[name] ?? "" };
});

const totalChecked = rows.reduce((sum, row) => sum + row.checked, 0);
const totalOpen = rows.reduce((sum, row) => sum + row.open, 0);
const empty = rows.filter((row) => row.checked === 0 && row.open > 0);

const lines = [
  "# Specs",
  "",
  "The build record: one folder per spec, with requirements, design where it was",
  "needed, and a task list. Checked boxes are shipped code; an unchecked box is",
  "either deferred with a reason in the list or not started.",
  "",
  `${rows.length} specs, ${totalChecked} tasks checked, ${totalOpen} open. Regenerate this`,
  "table with `node scripts/spec-index.mjs`.",
  "",
  "| Spec | Status | Tasks | Note |",
  "| --- | --- | --- | --- |",
  ...rows.map(
    (row) =>
      `| \`${row.name}\` | ${row.status} | ${row.checked} checked, ${row.open} open | ${row.note} |`,
  ),
  "",
  `${empty.length} specs have no checked task, and each is a disclosed gap rather than an`,
  "omission: `bitbucket-adapter` and `jenkins-adapter` record the decision to ship as",
  "external adapter packs, and `ci-failure-linking` and `guidance-prompt` are specified",
  "but not landed.",
  "",
];

const content = lines.join("\n");
if (process.argv.includes("--check")) {
  let current = "";
  try {
    current = readFileSync(outFile, "utf8");
  } catch {
    current = "";
  }
  if (current !== content) {
    console.error(".kiro/specs/README.md is stale; run node scripts/spec-index.mjs");
    process.exit(1);
  }
  console.log(".kiro/specs/README.md is current");
} else {
  writeFileSync(outFile, content);
  console.log(
    `wrote ${outFile} (${rows.length} specs, ${totalChecked} checked, ${totalOpen} open)`,
  );
}
