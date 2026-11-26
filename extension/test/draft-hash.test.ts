import { describe, expect, it } from "vitest";
import { draftHash } from "../src/draft-hash.js";

describe("draftHash", () => {
  // The same vectors are pinned in packages/core/src/draft-hash.test.ts.
  it("matches the server's fingerprint", () => {
    expect(draftHash("")).toBe("e3b0c44298fc1c14");
    expect(draftHash("abc")).toBe("ba7816bf8f01cfea");
  });

  it("changes with any edit", () => {
    expect(draftHash("Thanks.")).not.toBe(draftHash("Thanks. "));
  });
});
