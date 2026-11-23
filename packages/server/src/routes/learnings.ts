/**
 * GET /learnings — the operator's learnings/*.md files, for the Learnings view.
 * Read-only: files are edited in the editor and committed like Directions.
 * Returns titles, scope, file paths, and when each file was last saved, plus the
 * files that were skipped and why.
 * Text is included because the operator wrote it and the view shows it.
 */

import { statSync } from "node:fs";
import { loadLearnings } from "@mind/pipeline";
import { Hono } from "hono";

/** When the file was last saved, or null if it cannot be read. */
function modifiedAt(path: string): string | null {
  try {
    return statSync(path).mtime.toISOString();
  } catch {
    return null;
  }
}

export function learningsRouter() {
  const app = new Hono();

  app.get("/", (c) => {
    const { dir, learnings, problems } = loadLearnings();
    return c.json({
      dir,
      learnings: learnings.map((l) => ({
        id: l.id,
        path: l.path,
        title: l.title,
        applies: l.applies,
        direction: l.direction,
        enabled: l.enabled,
        body: l.body,
        updatedAt: modifiedAt(l.path),
      })),
      problems,
    });
  });

  return app;
}
