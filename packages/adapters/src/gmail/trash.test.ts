import { afterEach, describe, expect, it, vi } from "vitest";
import { GmailAdapter } from "./adapter.js";
import { GmailClient } from "./client.js";

afterEach(() => vi.unstubAllGlobals());

function stubFetch(status = 200) {
  const calls: Array<{ method: string; path: string }> = [];
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ method: String(init?.method ?? "GET"), path: url.pathname });
    return new Response(
      status === 200 ? JSON.stringify({ id: "m1", labelIds: ["TRASH"] }) : "nope",
      {
        status,
      },
    );
  });
  return calls;
}

const client = () =>
  new GmailClient(async () => "ya29.fake-token-for-tests", "https://gmail.test/gmail/v1");

describe("GmailClient trash and untrash", () => {
  it("moves a message to Trash and back with the documented endpoints", async () => {
    const calls = stubFetch();
    await client().trash("m1");
    await client().untrash("m1");
    expect(calls).toEqual([
      { method: "POST", path: "/gmail/v1/users/me/messages/m1/trash" },
      { method: "POST", path: "/gmail/v1/users/me/messages/m1/untrash" },
    ]);
  });

  it("escapes the message id and throws on a provider error", async () => {
    const calls = stubFetch(500);
    await expect(client().trash("a/b")).rejects.toThrow();
    expect(calls[0]?.path).toBe("/gmail/v1/users/me/messages/a%2Fb/trash");
  });
});

describe("GmailAdapter", () => {
  it("says it can move mail to Trash and passes the call through", async () => {
    const calls = stubFetch();
    const adapter = new GmailAdapter(client(), 60_000, "default", "me@example.test");
    expect(adapter.capabilities.canTrash).toBe(true);
    await adapter.trash("m9");
    await adapter.untrash("m9");
    expect(calls.map((c) => c.path)).toEqual([
      "/gmail/v1/users/me/messages/m9/trash",
      "/gmail/v1/users/me/messages/m9/untrash",
    ]);
  });
});
