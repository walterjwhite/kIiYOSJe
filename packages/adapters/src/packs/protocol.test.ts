import { describe, expect, it } from "vitest";
import { LineSplitter, parseLine, toNewSignal, PackSignalSchema } from "./protocol.js";

describe("LineSplitter", () => {
  it("splits on \\n and \\r\\n, keeps a partial line for the next chunk, and skips blank lines", () => {
    const s = new LineSplitter();
    expect(s.push('{"a":1}\r\n{"b"')).toEqual({ lines: ['{"a":1}'], dropped: 0 });
    expect(s.push(':2}\n\n\n{"c":3}\n')).toEqual({ lines: ['{"b":2}', '{"c":3}'], dropped: 0 });
  });

  it("drops an oversized line, counts it once, and resynchronizes at the next newline", () => {
    const s = new LineSplitter(10);
    const first = s.push("x".repeat(30));
    expect(first).toEqual({ lines: [], dropped: 1 });
    // More of the same line arrives, then its end and a good line.
    expect(s.push("y".repeat(30))).toEqual({ lines: [], dropped: 0 });
    expect(s.push("z\nok\n")).toEqual({ lines: ["ok"], dropped: 0 });
  });

  it("drops a complete oversized line inside one chunk", () => {
    const s = new LineSplitter(10);
    expect(s.push(`${"x".repeat(20)}\nok\n`)).toEqual({ lines: ["ok"], dropped: 1 });
  });
});

describe("parseLine", () => {
  it("accepts each message type", () => {
    for (const line of [
      '{"type":"ready"}',
      '{"type":"state","state":"ok"}',
      '{"type":"sent","id":"r1","externalId":"e"}',
      '{"type":"error","reason":"x"}',
      JSON.stringify({
        type: "signal",
        signal: {
          externalId: "e",
          sender: "a",
          kind: "k",
          body: "b",
          receivedAt: "2026-02-01T00:00:00Z",
        },
      }),
    ]) {
      expect(parseLine(line).kind).toBe("message");
    }
  });

  it.each([
    ["not json", "nope"],
    ["an unknown type", '{"type":"shell","cmd":"rm -rf /"}'],
    ["a state outside the set", '{"type":"state","state":"great"}'],
    [
      "a signal with no sender",
      '{"type":"signal","signal":{"externalId":"e","kind":"k","body":"b","receivedAt":"2026-02-01T00:00:00Z"}}',
    ],
    [
      "a signal with a bad time",
      '{"type":"signal","signal":{"externalId":"e","sender":"a","kind":"k","body":"b","receivedAt":"yesterday"}}',
    ],
    [
      "an urgency out of range",
      '{"type":"signal","signal":{"externalId":"e","sender":"a","kind":"k","body":"b","receivedAt":"2026-02-01T00:00:00Z","urgencyHint":7}}',
    ],
  ])("marks %s as bad without throwing", (_why, line) => {
    expect(parseLine(line).kind).toBe("bad");
  });
});

describe("toNewSignal", () => {
  it("sets who it came from itself, and a pack cannot", () => {
    const parsed = PackSignalSchema.parse({
      externalId: "e1",
      sender: "a@example.test",
      kind: "ticket",
      body: "b",
      receivedAt: "2026-02-01T00:00:00Z",
      adapter: "gmail",
      account: "work",
    });
    const signal = toNewSignal(parsed, "acme-tickets", "default");
    expect(signal).toMatchObject({ adapter: "acme-tickets", account: "default", externalId: "e1" });
    expect(signal.receivedAt).toBeInstanceOf(Date);
    expect(signal.threadId).toBeNull();
  });
});
