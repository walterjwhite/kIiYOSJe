/**
 * GET /activity — the weekly Activity files under activityDir(), newest week
 * first, for the Activity view. Read-only listing; the files are opened and
 * edited in the editor, never through the API.
 */

import { activityDir } from "@mind/core";
import { listActivityFiles } from "@mind/pipeline";
import { Hono } from "hono";

export function activityRouter() {
  const app = new Hono();

  app.get("/", (c) => {
    return c.json({ dir: activityDir(), entries: listActivityFiles() });
  });

  return app;
}
