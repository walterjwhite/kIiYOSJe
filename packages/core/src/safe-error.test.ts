import { describe, expect, it } from "vitest";
import { HttpError } from "./http.js";
import { describeError } from "./safe-error.js";

describe("describeError", () => {
  it("keeps the class and status of a provider error, never its text or URL", () => {
    const err = new HttpError(
      400,
      "https://api.example.test/send?token=fake",
      "bad recipient pat@example.test",
    );
    const safe = describeError(err);
    expect(safe).toEqual({ errorType: "HttpError", status: 400 });
    expect(JSON.stringify(safe)).not.toMatch(/pat@example|token=fake|recipient/);
  });

  it("keeps a short identifier code and drops a code that looks like text", () => {
    expect(describeError(Object.assign(new Error("x"), { code: "ECONNRESET" }))).toEqual({
      errorType: "Error",
      code: "ECONNRESET",
    });
    expect(
      describeError(Object.assign(new Error("x"), { code: "to pat@example.test failed" })),
    ).toEqual({
      errorType: "Error",
    });
  });

  it("handles a thrown non-Error", () => {
    expect(describeError("boom")).toEqual({ errorType: "string" });
  });
});
