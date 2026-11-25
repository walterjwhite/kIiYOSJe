import { describe, expect, it } from "vitest";
import { promptVersionsText } from "../src/prompt-versions-text.js";

describe("promptVersionsText", () => {
  it("names each prompt and its version", () => {
    expect(promptVersionsText({ classify: 3, draft: 2 })).toBe("classify v3, draft v2");
  });

  it("reads the JSON string stored on an action", () => {
    expect(promptVersionsText('{"classify":3,"draft":2}')).toBe("classify v3, draft v2");
  });

  it("returns null when nothing usable was recorded", () => {
    expect(promptVersionsText(null)).toBeNull();
    expect(promptVersionsText(undefined)).toBeNull();
    expect(promptVersionsText("not json")).toBeNull();
    expect(promptVersionsText("[1,2]")).toBeNull();
    expect(promptVersionsText({})).toBeNull();
    expect(promptVersionsText({ classify: { nested: true } })).toBeNull();
  });
});
