import type { ReplayResult } from "./replay.js";

/**
 * The closing note `mind-demo seed` prints. Outcomes are genuinely
 * probabilistic — a run can legitimately leave zero live proposed actions —
 * so the note states that up front, reports what this run produced, and
 * points at demo:summary instead of promising a fixed Queue.
 */
export function seedOutcomeNote(results: ReplayResult[]): string {
  const proposed = results.reduce((n, r) => n + r.liveLeftProposed, 0);
  const header =
    "Open the mind extension in VS Code and work the Review panel. What you\n" +
    "find there varies with the model and provider — classification is a real,\n" +
    "probabilistic call, not a script.";

  if (proposed === 0) {
    return (
      `${header}\n\n` +
      "This run left no live proposed actions — that is a normal outcome, not a\n" +
      "failure. Look instead at the absorbed and escalated counts in\n" +
      "`npm run demo:summary`, the digest, and the Directions table: the demo\n" +
      "still shows the full pipeline, it just had nothing to propose this time."
    );
  }

  return (
    `${header}\n\n` +
    `This run left ${proposed} live proposed action${proposed === 1 ? "" : "s"} ` +
    "waiting for you, produced by the configured AI provider.\n" +
    "`npm run demo:summary` shows the full breakdown for this seed."
  );
}
