import { describe, expect, it } from "vitest";
import {
  pendingMoves,
  RESTORE_OFFER_MS,
  type Resolution,
  recentMoves,
  resolutionWhat,
} from "../src/resolutions.js";

const NOW = Date.parse("2026-11-24T20:00:00.000Z");
const make = (over: Partial<Resolution>): Resolution => ({
  id: "r",
  signalId: "s",
  status: "trashed",
  key: "pr:octo/app#1",
  state: "merged",
  sender: "notifications@github.test",
  subject: "Subject",
  movedAt: new Date(NOW - 3_600_000).toISOString(),
  ...over,
});

describe("pendingMoves", () => {
  it("is only what is waiting for your approval", () => {
    const list = [make({ id: "a", status: "trash_pending", movedAt: null }), make({ id: "b" })];
    expect(pendingMoves(list).map((r) => r.id)).toEqual(["a"]);
  });
});

describe("recentMoves", () => {
  it("is the mail moved to Trash within the restore window, newest listing order kept", () => {
    const list = [
      make({ id: "fresh" }),
      make({ id: "edge", movedAt: new Date(NOW - RESTORE_OFFER_MS + 1000).toISOString() }),
      make({ id: "old", movedAt: new Date(NOW - RESTORE_OFFER_MS - 1000).toISOString() }),
      make({ id: "never", movedAt: null }),
      make({ id: "waiting", status: "trash_pending", movedAt: null }),
    ];
    expect(recentMoves(list, NOW).map((r) => r.id)).toEqual(["fresh", "edge"]);
  });
});

describe("resolutionWhat", () => {
  it("says which kind of thing closed and how", () => {
    expect(resolutionWhat(make({ key: "pr:o/r#1", state: "merged" }))).toBe("Pull request merged");
    expect(resolutionWhat(make({ key: "pr:o/r#1", state: "closed" }))).toBe("Pull request closed");
    expect(resolutionWhat(make({ key: "issue:o/r#2", state: "closed" }))).toBe("Issue closed");
  });
});
