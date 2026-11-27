import { HttpError, ValidationError } from "@mind/core";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { bodyLimit, errorResponse, MAX_BODY_BYTES } from "./errors.js";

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

describe("bodyLimit", () => {
  const app = () => {
    const a = new Hono();
    a.onError(errorResponse);
    a.use("/*", bodyLimit);
    a.post("/", async (c) => c.json({ size: (await c.req.text()).length }));
    return a;
  };

  it("accepts a body under the limit", async () => {
    const res = await app().request("/", { method: "POST", body: "x".repeat(1000) });
    expect(res.status).toBe(200);
  });

  it("refuses a body over the limit even when no Content-Length says so", async () => {
    const big = new ReadableStream({
      start(controller) {
        const chunk = new TextEncoder().encode("x".repeat(1024 * 1024));
        for (let i = 0; i < 3; i++) controller.enqueue(chunk);
        controller.close();
      },
    });
    const res = await app().request("/", {
      method: "POST",
      body: big,
      duplex: "half", // Node needs this for a stream body
    });
    expect(res.status).toBe(400);
    expect(await body(res)).toEqual({ error: "request body too large" });
    expect(MAX_BODY_BYTES).toBe(2 * 1024 * 1024);
  });
});
