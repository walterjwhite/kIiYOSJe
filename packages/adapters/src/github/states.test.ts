import { afterEach, describe, expect, it, vi } from "vitest";
import { GitHubAdapter } from "./adapter.js";
import { GitHubClient } from "./client.js";

afterEach(() => vi.unstubAllGlobals());

function stubFetch(
  routes: Record<string, { status: number; body?: unknown; headers?: Record<string, string> }>,
) {
  const seen: string[] = [];
  vi.stubGlobal("fetch", async (input: string | URL) => {
    const url = new URL(String(input));
    seen.push(url.pathname);
    const r = routes[url.pathname] ?? { status: 404 };
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), {
      status: r.status,
      headers: { "Content-Type": "application/json", ...(r.headers ?? {}) },
    });
  });
  return seen;
}

describe("GitHubClient.itemState", () => {
  const client = new GitHubClient("ghp_fake_token_for_tests", "https://api.github.test");

  it("reads a pull request as merged, closed, or open", async () => {
    stubFetch({
      "/repos/octo/app/pulls/1": {
        status: 200,
        body: { state: "closed", merged_at: "2026-11-20T00:00:00Z" },
      },
      "/repos/octo/app/pulls/2": { status: 200, body: { state: "closed", merged_at: null } },
      "/repos/octo/app/pulls/3": { status: 200, body: { state: "open", merged_at: null } },
    });
    expect(await client.itemState("pr", "octo/app", 1)).toBe("merged");
    expect(await client.itemState("pr", "octo/app", 2)).toBe("closed");
    expect(await client.itemState("pr", "octo/app", 3)).toBe("open");
  });

  it("reads an issue as closed or open", async () => {
    stubFetch({
      "/repos/octo/app/issues/9": { status: 200, body: { state: "closed" } },
      "/repos/octo/app/issues/10": { status: 200, body: { state: "open" } },
    });
    expect(await client.itemState("issue", "octo/app", 9)).toBe("closed");
    expect(await client.itemState("issue", "octo/app", 10)).toBe("open");
  });

  it("is unknown when the token cannot read it", async () => {
    stubFetch({ "/repos/octo/secret/pulls/1": { status: 404 } });
    expect(await client.itemState("pr", "octo/secret", 1)).toBe("unknown");
  });

  it("throws a rate limit with its wait, so the caller stops the pass", async () => {
    stubFetch({ "/repos/octo/app/pulls/1": { status: 429, headers: { "Retry-After": "30" } } });
    await expect(client.itemState("pr", "octo/app", 1)).rejects.toMatchObject({
      statusCode: 429,
      retryAfterSeconds: 30,
    });
  });
});

describe("GitHubAdapter.githubStates", () => {
  it("returns a state for every key, unknown for any it could not read or parse", async () => {
    const seen = stubFetch({
      "/repos/octo/app/pulls/1": { status: 200, body: { state: "closed", merged_at: "x" } },
      "/repos/octo/app/issues/2": { status: 200, body: { state: "closed" } },
    });
    const adapter = new GitHubAdapter(
      "ghp_fake_token_for_tests",
      60_000,
      "default",
      "https://api.github.test",
    );
    const states = await adapter.githubStates([
      "pr:octo/app#1",
      "issue:octo/app#2",
      "pr:octo/gone#3",
      "nonsense",
    ]);
    expect(Object.fromEntries(states)).toEqual({
      "pr:octo/app#1": "merged",
      "issue:octo/app#2": "closed",
      "pr:octo/gone#3": "unknown",
      nonsense: "unknown",
    });
    expect(seen).not.toContain("nonsense");
  });

  it("stops asking after a rate limit and leaves the rest unknown", async () => {
    const seen = stubFetch({
      "/repos/octo/app/pulls/1": { status: 403, headers: { "x-ratelimit-remaining": "0" } },
      "/repos/octo/app/pulls/2": { status: 200, body: { state: "closed", merged_at: "x" } },
    });
    const adapter = new GitHubAdapter(
      "ghp_fake_token_for_tests",
      60_000,
      "default",
      "https://api.github.test",
    );
    const states = await adapter.githubStates(["pr:octo/app#1", "pr:octo/app#2"]);
    expect(states.get("pr:octo/app#2")).toBe("unknown");
    expect(seen).toEqual(["/repos/octo/app/pulls/1"]);
  });

  it("knows nothing without a token", async () => {
    const adapter = new GitHubAdapter(undefined);
    expect(Object.fromEntries(await adapter.githubStates(["pr:octo/app#1"]))).toEqual({
      "pr:octo/app#1": "unknown",
    });
  });
});
