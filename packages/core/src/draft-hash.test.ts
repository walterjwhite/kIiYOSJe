import { describe, expect, it } from "vitest";
import { draftHash } from "./draft-hash.js";

describe("draftHash", () => {
  // Pinned. The extension has the same vector in its own test, so the two cannot drift apart.
  it("is the first 16 hex characters of the SHA-256 of the exact text", () => {
    expect(draftHash("")).toBe("e3b0c44298fc1c14");
    expect(draftHash("abc")).toBe("ba7816bf8f01cfea");
  });

  it("changes with any edit, including whitespace and case", () => {
    const base = draftHash("Thanks, see you Friday.");
    for (const edited of [
      "Thanks, see you Friday",
      "thanks, see you Friday.",
      "Thanks,  see you Friday.",
      "Thanks, see you Friday. ",
    ]) {
      expect(draftHash(edited)).not.toBe(base);
    }
  });

  it("is stable and 16 lowercase hex characters", () => {
    expect(draftHash("same")).toBe(draftHash("same"));
    expect(draftHash("same")).toMatch(/^[0-9a-f]{16}$/);
  });
});
