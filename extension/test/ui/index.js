/**
 * Mocha entry point executed inside the VS Code extension host by
 * @vscode/test-electron (see run.js). The host requires this module and calls
 * its `run()` export — it must be a named export, not module.exports itself.
 * Plain CommonJS on purpose: this code runs in the host, not through the
 * extension's tsc build.
 */
const path = require("node:path");
const Mocha = require("mocha");

exports.run = async function run() {
  const mocha = new Mocha({ ui: "bdd", timeout: 30000, color: false });
  mocha.addFile(path.resolve(__dirname, "panels.test.js"));
  await new Promise((resolve, reject) => {
    mocha.run((failures) => {
      if (failures > 0) reject(new Error(`${failures} UI test(s) failed`));
      else resolve();
    });
  });
};
