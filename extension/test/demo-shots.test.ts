import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseControl } from "../src/demo-director-core.js";

const shotsFile = join(
  import.meta.dirname,
  "..",
  "..",
  "scripts",
  "demo-video",
  "lib",
  "shots.json",
);
const project = JSON.parse(readFileSync(shotsFile, "utf8")) as {
  settings: { captions?: string };
  shots: Array<{
    id: string;
    narration: string;
    steps?: unknown[];
    card?: boolean;
    open?: string;
    pending?: string;
  }>;
};
/** The same estimate pass 2 uses before narration is rendered. */
const WORDS_PER_SECOND = 2.5;

describe("demo video shots", () => {
  it("has no subtitles by default", () => {
    expect(project.settings.captions).toBe("off");
  });

  it("opens with a pitch of about thirty seconds", () => {
    const first = project.shots[0];
    expect(first?.card).toBe(true);
    const seconds = (first?.narration.split(/\s+/).length ?? 0) / WORDS_PER_SECOND;
    expect(seconds).toBeGreaterThan(24);
    expect(seconds).toBeLessThan(34);
  });

  for (const shot of project.shots.filter((s) => s.steps)) {
    it(`${shot.id}: every step passes the director's checks and starts before the narration ends`, () => {
      const message = parseControl(JSON.stringify({ seq: 1, shot: shot.id, steps: shot.steps }));
      expect(message).not.toBeNull();
      const seconds = shot.narration.split(/\s+/).length / WORDS_PER_SECOND;
      for (const step of message?.steps ?? []) expect(step.at).toBeLessThan(seconds);
      // The screenshot route opens shots by their palette title.
      expect(shot.open).toBeTruthy();
    });
  }

  it("never clicks Approve: a send is only ever pointed at", () => {
    const clicks = project.shots.flatMap((s) =>
      (s.steps ?? []).filter((st) => (st as { do: string }).do === "click"),
    );
    expect(JSON.stringify(clicks)).not.toMatch(/approve|send/i);
  });

  // A shot with no recording is left out of the cut by lib.mjs, so the video
  // never narrates a screen nobody filmed. Say what still has to be captured.
  it("keeps an unrecorded shot out of the cut rather than narrating a slate", () => {
    for (const shot of project.shots.filter((s) => s.pending)) {
      expect(shot.pending).toMatch(/not recorded/i);
      expect(shot.steps).toBeUndefined();
      expect(shot.open).toBeUndefined();
    }
  });
});
