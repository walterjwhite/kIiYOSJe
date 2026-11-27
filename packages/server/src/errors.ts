/**
 * One place that turns a thrown error into a response: validation is the
 * client's fault (400), an upstream adapter failure is a bad gateway (502),
 * everything else is logged and reported as 500.
 */

import { HttpError, logger, ValidationError } from "@mind/core";
import type { Context, MiddlewareHandler } from "hono";
import { bodyLimit as honoBodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";

export const MAX_BODY_BYTES = 2 * 1024 * 1024;

/**
 * Caps every request body at 2 MiB. Hono's limiter counts the bytes as they arrive, so a request
 * with no Content-Length (chunked) or one that understates it is stopped too.
 */
export const bodyLimit: MiddlewareHandler = honoBodyLimit({
  maxSize: MAX_BODY_BYTES,
  onError: () => {
    throw new ValidationError("request body too large");
  },
});

export function errorResponse(err: Error, c: Context): Response {
  // Hono's validators throw HTTPException for malformed or invalid bodies.
  if (err instanceof HTTPException) return err.getResponse();
  if (err instanceof ValidationError) {
    return c.json({ error: err.message }, 400);
  }
  // A provider's reply and URL can carry message content or a token: only the status leaves.
  if (err instanceof HttpError) {
    logger.warn({ status: err.status }, "api: provider error");
    return c.json(
      { error: `The provider answered HTTP ${err.status}`, code: "upstream_error" },
      502,
    );
  }
  if (err instanceof SyntaxError) {
    return c.json({ error: "request body must be JSON" }, 400);
  }
  // An unexpected error's message can quote SQL values or message text, so neither the response
  // nor the log carries it. The reference ties the operator's report to the log line.
  const ref = crypto.randomUUID();
  const code = (err as { code?: unknown }).code;
  logger.error(
    { ref, errorType: err.name, ...(typeof code === "string" ? { code } : {}) },
    "api: unhandled error",
  );
  return c.json({ error: "Internal error", code: "internal_error", ref }, 500);
}
