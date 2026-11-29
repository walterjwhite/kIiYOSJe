/**
 * node packages/pipeline/dist/eval/cli.js [--live] [--json]
 *
 * Default: recorded model output, no network, safe for CI.
 * --live: the configured model classifies and drafts. Manual only; the result
 * goes in the PR that changes a prompt or a model (`ai-quality.md`).
 * --only a,b: run just those fixture ids, to re-check failures without a full live run.
 * --fixtures <file>: use another fixture file, for example the candidates the nightly run
 * wrote (`eval-candidates.json` in the data directory). With --live and MIND_CONFIG_DIR pointing at a folder whose ai.yml names another provider,
 * this shows how that provider would have done on your misclassifications.
 * Calls go through the call queue, so the provider's rate limit is respected.
 * Exit code 1 when a counted fixture fails or a send happened, 2 on a bad
 * fixture file.
 *
 * Pipeline logs are silenced so stdout holds only the report. Set
 * MIND_LOG_LEVEL to see them (they go to mind.log in a temporary directory).
 */

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

async function main(): Promise<number> {
  // The logger writes to stdout in development and to a file in the data
  // directory otherwise. Use the file mode, silenced, with the data directory in
  // a temporary folder, so the report is the only output and nothing is written
  // to the operator's data directory. The config directory is left alone so
  // --live finds the configured model.
  process.env["MIND_LOG_JSON"] = "true";
  process.env["MIND_LOG_LEVEL"] ??= "silent";
  process.env["MIND_DATA_DIR"] = mkdtempSync(join(tmpdir(), "mind-eval-"));
  // Loaded after the log level is set: the logger reads it when it is created.
  const { loadFixtures } = await import("./fixtures.js");
  const { formatJson, formatReport } = await import("./report.js");
  const { runEval } = await import("./runner.js");

  const argv = process.argv.slice(2);
  const args = new Set(argv);
  const onlyAt = argv.indexOf("--only");
  const only = onlyAt >= 0 ? new Set((argv[onlyAt + 1] ?? "").split(",").filter(Boolean)) : null;
  const fileAt = argv.indexOf("--fixtures");
  const file = fileAt >= 0 ? argv[fileAt + 1] : undefined;
  if (fileAt >= 0 && !file) throw new Error("--fixtures needs a file path");
  const fixtures = (file ? loadFixtures(file) : loadFixtures()).filter(
    (f) => !only || only.has(f.id),
  );
  // The shared call queue unrefs its wait timer so a queued call cannot keep a
  // server alive on shutdown (call-queue.ts). This process is short-lived and
  // has no other pending work while it waits, so without a held handle Node
  // exits 13 mid-run once calls start queueing. Hold the loop for the run.
  const { holdModelCallEventLoop } = await import("../resilience.js");
  const releaseEventLoop = holdModelCallEventLoop();
  try {
    const report = await runEval(fixtures, { live: args.has("--live") });
    process.stdout.write(args.has("--json") ? formatJson(report) : formatReport(report));
    return report.metrics.failures.length > 0 || report.metrics.gateViolations > 0 ? 1 : 0;
  } finally {
    releaseEventLoop();
  }
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 2;
  },
);
