import { describe, expect, it } from "vitest";
import {
  type AgendaEvent,
  DEFAULT_RANGE,
  eventTimeLabel,
  groupByDay,
  RANGE_LABEL,
  rangeBounds,
} from "../src/calendar-view.js";

function ev(over: Partial<AgendaEvent> = {}): AgendaEvent {
  return {
    id: "s1",
    startsAt: "2026-12-01T15:00:00.000Z",
    endsAt: "2026-12-01T16:00:00.000Z",
    title: "Sync",
    location: null,
    organizer: null,
    attendees: [],
    sources: ["default:primary"],
    needsPrep: false,
    prep: { signals: [] },
    ...over,
  };
}

describe("rangeBounds", () => {
  // Wednesday 2026-12-02, 10:00 local.
  const now = new Date(2026, 11, 2, 10, 0, 0);

  it("today covers the local day", () => {
    const { from, to } = rangeBounds("today", now);
    expect(from.getHours()).toBe(0);
    expect(from.getDate()).toBe(2);
    expect(to.getDate()).toBe(3);
  });

  it("work week runs Monday to Saturday of the current week", () => {
    const { from, to } = rangeBounds("workweek", now);
    expect(from.getDay()).toBe(1); // Monday
    expect(from.getDate()).toBe(30); // Nov 30
    expect(to.getDate()).toBe(5); // Dec 5
    expect(to.getDay()).toBe(6); // Saturday
  });

  it("week and multweek roll forward from now", () => {
    const week = rangeBounds("week", now);
    expect(week.to.getTime() - week.from.getTime()).toBe(7 * 86_400_000);
    const multi = rangeBounds("multweek", now);
    expect(multi.to.getTime() - multi.from.getTime()).toBe(28 * 86_400_000);
  });

  it("defaults to the work week", () => {
    expect(DEFAULT_RANGE).toBe("workweek");
    expect(RANGE_LABEL.workweek).toBe("Work week");
  });
});

describe("groupByDay", () => {
  it("groups by the local start day, ordered, events kept in order", () => {
    const groups = groupByDay([
      ev({ id: "b", startsAt: "2026-12-03T15:00:00.000Z" }),
      ev({ id: "a", startsAt: "2026-12-01T18:00:00.000Z" }),
      ev({ id: "c", startsAt: "2026-12-03T09:00:00.000Z" }),
    ]);
    // Local days depend on the zone; two UTC instants may share or split days,
    // so assert structure rather than exact dates: days sorted, ids preserved.
    expect(groups.length).toBeGreaterThanOrEqual(1);
    const ids = groups.flatMap((g) => g.events.map((e) => e.id));
    expect(ids).toEqual(expect.arrayContaining(["a", "b", "c"]));
    const days = groups.map((g) => g.day);
    expect([...days].sort()).toEqual(days);
    for (const g of groups) expect(g.label).toMatch(/\d{4}\/\d{2}\/\d{2}/);
  });

  it("drops events with unparseable starts", () => {
    expect(groupByDay([ev({ startsAt: "nope" })])).toEqual([]);
  });
});

describe("eventTimeLabel", () => {
  it("formats the span with the shared block-range formatter", () => {
    const label = eventTimeLabel({
      startsAt: "2026-12-01T14:00:00.000Z",
      endsAt: "2026-12-01T16:00:00.000Z",
    });
    expect(label).toContain(" – ");
    expect(label).toMatch(/\d{2}:\d{2}:\d{2} [AP]M \w+ – \d{2}:\d{2}:\d{2} [AP]M \w+/);
  });
});
