import { describe, expect, it } from "vitest";
import { presentationMode, setPresentationMode } from "../src/presentation.js";
import { redact } from "../src/redact.js";

describe("presentation mode", () => {
  it("is off by default", () => {
    expect(presentationMode()).toBe(false);
  });

  it("forgets aliases when turned off, so the next session starts fresh", () => {
    setPresentationMode(true);
    redact({ sender: "a@corp.com" });
    const second = redact({ sender: "b@corp.com" }) as { sender: string };
    expect(second.sender).toBe("person-2@example.test");
    setPresentationMode(false);
    setPresentationMode(true);
    const fresh = redact({ sender: "b@corp.com" }) as { sender: string };
    expect(fresh.sender).toBe("person-1@example.test");
    setPresentationMode(false);
  });
});
