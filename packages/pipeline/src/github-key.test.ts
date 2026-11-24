import { describe, expect, it } from "vitest";
import { githubKey } from "./github-key.js";

describe("githubKey", () => {
  it("reads a GitHub adapter signal's thread id as a pull request", () => {
    expect(githubKey({ adapter: "github", threadId: "octo-org/app#42", dedupeKey: "x" })).toEqual({
      kind: "pr",
      repo: "octo-org/app",
      number: 42,
      key: "pr:octo-org/app#42",
    });
    expect(
      githubKey({ adapter: "github:work", threadId: "octo-org/app#7", dedupeKey: "x" })?.key,
    ).toBe("pr:octo-org/app#7");
  });

  it("reads a notification email's Message-ID as a pull request or an issue", () => {
    const mail = (id: string) => ({
      adapter: "gmail",
      threadId: "t1",
      dedupeKey: `message-id:${id}`,
    });
    expect(githubKey(mail("octo-org/app/pull/42@github.com"))?.key).toBe("pr:octo-org/app#42");
    expect(githubKey(mail("octo-org/app/pull/42/review/9001@github.com"))?.key).toBe(
      "pr:octo-org/app#42",
    );
    expect(githubKey(mail("octo-org/app/pull/42/c123456@github.com"))?.key).toBe(
      "pr:octo-org/app#42",
    );
    expect(githubKey(mail("octo-org/app/issues/17@github.com"))).toEqual({
      kind: "issue",
      repo: "octo-org/app",
      number: 17,
      key: "issue:octo-org/app#17",
    });
    expect(githubKey(mail("octo-org/app/issues/17/c55@github.com"))?.key).toBe(
      "issue:octo-org/app#17",
    );
  });

  it("links nothing it cannot read for certain", () => {
    const mail = (id: string) => ({
      adapter: "gmail",
      threadId: "t1",
      dedupeKey: `message-id:${id}`,
    });
    // Not GitHub's domain, an Actions run, a missing number, a path that tries to escape.
    expect(githubKey(mail("octo-org/app/pull/42@example.test"))).toBeNull();
    expect(githubKey(mail("octo-org/app/actions/runs/1@github.com"))).toBeNull();
    expect(githubKey(mail("octo-org/app/pull/@github.com"))).toBeNull();
    expect(githubKey(mail("../app/pull/1@github.com"))).toBeNull();
    expect(githubKey({ adapter: "gmail", threadId: "t1", dedupeKey: "gmail:abc" })).toBeNull();
    expect(githubKey({ adapter: "github", threadId: null, dedupeKey: "x" })).toBeNull();
    expect(githubKey({ adapter: "github", threadId: "not a key", dedupeKey: "x" })).toBeNull();
  });
});
