/**
 * Marks model calls made while handling an API request as work the operator
 * is waiting on, so they start before background signals (call-queue.ts).
 *
 * The one exception is `POST /signals`: that is signal ingress (an adapter or
 * the demo replay handing in a message), which is background work like the
 * adapters running in-process. Everything else on the API is driven by the
 * operator through the extension or the CLI.
 */

import { asInteractive } from "@mind/pipeline";
import type { MiddlewareHandler } from "hono";

function isSignalIngress(method: string, path: string): boolean {
  return method === "POST" && /^\/signals\/?$/.test(path);
}

export const operatorPriority: MiddlewareHandler = async (c, next) => {
  if (isSignalIngress(c.req.method, c.req.path)) return next();
  return asInteractive(() => next());
};
