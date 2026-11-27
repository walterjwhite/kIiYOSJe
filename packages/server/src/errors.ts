/**
 * One place that turns a thrown error into a response: validation is the
 * client's fault (400), an upstream adapter failure is a bad gateway (502),
 * everything else is logged and reported as 500.
 */

import { HttpError, logger, ValidationError } from "@mind/core";
import type { Context, MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";

const MAX_BODY_BYTES = 2 * 1024 * 1024;

export const bodyLimit: MiddlewareHandler = async (c, next) => {
  const declared = Number(c.req.header("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) {
    throw new ValidationError("request body too large");
  }
  await next();
};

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
