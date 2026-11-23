import { describe, expect, it } from "vitest";
import { Redactor } from "../src/redact.js";

const r = () => new Redactor();

describe("Redactor", () => {
  it("replaces message content with filler of a similar length", () => {
    const out = r().value({
      subject: "Q3 board deck for Acme Holdings",
      body: "Hi Jane, the numbers for the Acme merger are attached.",
    }) as { subject: string; body: string };
    expect(out.subject).not.toContain("Acme");
    expect(out.body).not.toContain("Acme");
    expect(out.body).not.toContain("Jane");
    expect(out.body.split(" ").length).toBe(10);
    expect(out.subject.split(" ").length).toBe(6);
  });

  it("gives a person one stable alias on every screen", () => {
    const red = r();
    const a = red.value({ sender: "Jane Doe <Jane@Corp.com>" }) as { sender: string };
    const b = red.value({ sender: "jane@corp.com" }) as { sender: string };
    const c = red.value({ sender: "bob@corp.com" }) as { sender: string };
    expect(a.sender).toBe("person-1@example.test");
    expect(b.sender).toBe("person-1@example.test");
    expect(c.sender).toBe("person-2@example.test");
  });

  it("redacts lists of people", () => {
    const out = r().value({ recipients: ["a@x.com", "b@y.com"] }) as { recipients: string[] };
    expect(out.recipients).toEqual(["person-1@example.test", "person-2@example.test"]);
  });

  it("redacts addresses, phones, URLs, and tokens inside any other string", () => {
    const out = r().value({
      scopeValue: "boss@corp.com",
      note2: "call +1 (617) 555-2231 or see https://intranet.corp.com/x?id=1",
      key: "sk_live_ABCDEFGHIJKLMNOPQRSTUVWXYZ012345",
    }) as Record<string, string>;
    expect(out["scopeValue"]).toBe("person-1@example.test");
    expect(out["note2"]).not.toMatch(/617|intranet/);
    expect(out["key"]).toBe("••••••");
  });

  it("redacts inside a JSON event payload and keeps it valid JSON", () => {
    const out = r().value({
      payload: JSON.stringify({ signalId: "s1", sender: "jane@corp.com", reason: "Acme merger" }),
    }) as { payload: string };
    const inner = JSON.parse(out.payload) as Record<string, string>;
    expect(inner["signalId"]).toBe("s1");
    expect(inner["sender"]).toBe("person-1@example.test");
    expect(inner["reason"]).not.toContain("Acme");
  });

  it("keeps ids, numbers, booleans, dates, states, and keys", () => {
    const input = {
      id: "01HXYZ",
      disposition: "escalated",
      confidence: 0.9,
      enabled: true,
      receivedAt: "2026-03-02T09:00:00.000Z",
      kind: "email",
      count: 3,
      nested: [{ id: "g1", state: "goal" }],
    };
    expect(r().value(input)).toEqual(input);
  });

  it("replaces account and device labels", () => {
    const out = r().value({ account: "work@corp.com", deviceName: "Walter's Pixel" }) as Record<
      string,
      string
    >;
    expect(out["account"]).toMatch(/^account-\d+$/);
    expect(out["deviceName"]).toMatch(/^account-\d+$/);
  });

  it("is deterministic for the same text", () => {
    expect(r().filler("Quarterly plan review")).toBe(r().filler("Quarterly plan review"));
  });

  it("leaves empty strings and short numbers alone", () => {
    const out = r().value({ subject: "", label: "Room 12" }) as Record<string, string>;
    expect(out["subject"]).toBe("");
    expect(out["label"]).toBe("Room 12");
  });

  it("replaces the home directory in a path", () => {
    const out = r().value({ dir: "/home/walter/projects/mind/learnings" }) as { dir: string };
    expect(out.dir).toBe("~/projects/mind/learnings");
  });
});
