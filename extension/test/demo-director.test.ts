import { describe, expect, it } from "vitest";
import { ackMessage, parseAck, parseControl } from "../src/demo-director-core.js";

const ok = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    seq: 3,
    shot: "04-queue",
    serverUrl: "http://127.0.0.1:8788",
    steps: [
      { at: 0, do: "command", command: "mind.queue" },
      { at: 1.5, do: "highlight", target: { selector: ".goals-col" }, seconds: 2 },
      {
        at: 4,
        do: "drag",
        from: { selector: "#queue-list .queue-item" },
        to: { selector: ".goal-card", text: "Release" },
      },
      { at: 7, do: "stage", what: "urgent" },
    ],
    ...over,
  });

describe("parseControl", () => {
  it("reads a shot's steps, in time order", () => {
    const c = parseControl(ok());
    expect(c?.seq).toBe(3);
    expect(c?.serverUrl).toBe("http://127.0.0.1:8788");
    expect(c?.steps.map((s) => s.do)).toEqual(["command", "highlight", "drag", "stage"]);
  });

  it("sorts steps by their time", () => {
    const c = parseControl(
      ok({
        steps: [
          { at: 3, do: "wait" },
          { at: 1, do: "point", target: { selector: "button" } },
        ],
      }),
    );
    expect(c?.steps.map((s) => s.at)).toEqual([1, 3]);
  });

  it("refuses commands outside mind's own", () => {
    expect(
      parseControl(
        ok({ steps: [{ at: 0, do: "command", command: "workbench.action.terminal.new" }] }),
      ),
    ).toBeNull();
  });

  it("refuses a server that is not on this machine", () => {
    expect(parseControl(ok({ serverUrl: "http://example.test:8788" }))).toBeNull();
    expect(parseControl(ok({ serverUrl: "file:///etc/passwd" }))).toBeNull();
  });

  it("refuses unknown steps, missing targets, and bad JSON", () => {
    expect(parseControl(ok({ steps: [{ at: 0, do: "eval", code: "x" }] }))).toBeNull();
    expect(parseControl(ok({ steps: [{ at: 0, do: "click" }] }))).toBeNull();
    expect(parseControl(ok({ steps: [{ at: -1, do: "wait" }] }))).toBeNull();
    expect(parseControl("{ nope")).toBeNull();
    expect(parseControl(JSON.stringify({ seq: "x", shot: "a", steps: [] }))).toBeNull();
  });

  it("acknowledges a played shot with its seq only", () => {
    expect(JSON.parse(ackMessage(7))).toEqual({ seq: 7 });
    expect(parseAck(ackMessage(7))).toBe(7);
    expect(parseAck("{ nope")).toBeNull();
    expect(parseAck(JSON.stringify({ seq: "7" }))).toBeNull();
  });

  it("keeps selectors short and plain", () => {
    const long = "a".repeat(300);
    expect(
      parseControl(ok({ steps: [{ at: 0, do: "point", target: { selector: long } }] })),
    ).toBeNull();
  });
});
