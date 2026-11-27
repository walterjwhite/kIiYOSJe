import { HttpError, ValidationError } from "@mind/core";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { errorResponse } from "./errors.js";

function appThrowing(err: Error) {
  const app = new Hono();
  app.onError(errorResponse);
  app.get("/", () => {
    throw err;
  });
  return app;
}

const body = async (res: Response) => (await res.json()) as Record<string, unknown>;

describe("errorResponse never puts error text in a response", () => {
  it("answers an unexpected error with a reference, not the error's message", async () => {
    const res = await appThrowing(
      new Error("SQLITE_CONSTRAINT near 'Your biopsy result is ready' for pat@example.test"),
    ).request("/");
    expect(res.status).toBe(500);
    const json = await body(res);
    expect(json).toMatchObject({ error: "Internal error", code: "internal_error" });
    expect(String(json["ref"])).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.stringify(json)).not.toMatch(/biopsy|pat@example|SQLITE/);
  });

  it("answers a provider failure with its status only, not the provider's reply", async () => {
    const res = await appThrowing(
      new HttpError(
        503,
        "https://api.example.test/v1/messages?token=fake",
        "Subject: Contract renewal",
      ),
    ).request("/");
    expect(res.status).toBe(502);
    const json = await body(res);
    expect(json).toEqual({ error: "The provider answered HTTP 503", code: "upstream_error" });
  });

  it("keeps the message of a validation error, which the server wrote itself", async () => {
    const res = await appThrowing(new ValidationError("request body too large")).request("/");
    expect(res.status).toBe(400);
    expect(await body(res)).toEqual({ error: "request body too large" });
  });
});
