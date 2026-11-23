import { currentPriority } from "@mind/pipeline";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { operatorPriority } from "./priority.js";

function app() {
  const a = new Hono();
  a.use("/*", operatorPriority);
  const report = async () => {
    // Cross an await, as a route that calls the model does.
    await new Promise((r) => setImmediate(r));
    return currentPriority();
  };
  a.post("/signals", async (c) => c.text(await report()));
  a.post("/signals/", async (c) => c.text(await report()));
  a.patch("/signals/:id", async (c) => c.text(await report()));
  a.post("/actions/:id/regenerate", async (c) => c.text(await report()));
  a.get("/digest", async (c) => c.text(await report()));
  return a;
}

describe("operatorPriority", () => {
  it("runs requests from the operator ahead of background signals", async () => {
    const a = app();
    expect(await (await a.request("/actions/x/regenerate", { method: "POST" })).text()).toBe(
      "interactive",
    );
    expect(await (await a.request("/digest")).text()).toBe("interactive");
    expect(await (await a.request("/signals/x", { method: "PATCH" })).text()).toBe("interactive");
  });

  it("leaves signal ingress as background work", async () => {
    const a = app();
    expect(await (await a.request("/signals", { method: "POST" })).text()).toBe("background");
    expect(await (await a.request("/signals/", { method: "POST" })).text()).toBe("background");
  });
});
