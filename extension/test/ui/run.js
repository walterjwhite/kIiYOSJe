#!/usr/bin/env node
/**
 * UI test runner: launches a real VS Code instance with the extension loaded
 * and runs the suite in extension/test/ui/index.js inside the extension host.
 *
 * Usage: npm run test:ui -w extension   (builds dist/ first)
 *
 * Set MIND_VSCODE_EXECUTABLE to a VS Code executable to reuse an installed
 * build instead of downloading a test build into ~/.vscode-test. Point it at
 * the Electron binary itself (e.g. lib/vscode/code inside the install), not a
 * `bin/code` CLI wrapper: the wrapper spawns VS Code detached and exits
 * immediately, which the runner would misread as a passing run.
 */
const os = require("node:os");
const path = require("node:path");
const { runTests } = require("@vscode/test-electron");

async function main() {
  const extensionDevelopmentPath = path.resolve(__dirname, "..", "..");
  const extensionTestsPath = path.resolve(__dirname, "index.js");
  const options = {
    extensionDevelopmentPath,
    extensionTestsPath,
    // Keep VS Code's user-data/extensions dirs out of the repo: the default
    // `.vscode-test/` location is not gitignored.
    launchArgs: [
      `--user-data-dir=${path.join(os.tmpdir(), "mind-vscode-test-user-data")}`,
      `--extensions-dir=${path.join(os.tmpdir(), "mind-vscode-test-extensions")}`,
    ],
  };
  if (process.env.MIND_VSCODE_EXECUTABLE) {
    options.vscodeExecutablePath = process.env.MIND_VSCODE_EXECUTABLE;
  } else {
    options.version = "stable";
  }
  await runTests(options);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
