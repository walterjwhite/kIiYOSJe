import type { CalendarSnapshot } from "@mind/core";
import { DEFAULT_MEETING_SETTINGS } from "@mind/core";
import { describe, expect, it } from "vitest";
import {
  dueThoughtItems,
  eventTimes,
  expiredConversationItems,
  meetingItems,
  prepDueAt,
  sortTimeSensitive,
  stillOnCalendar,
} from "./time-sensitive.js";

// Local times, so the tests do not depend on the machine's time zone.
// 2026-11-25 is a Wednesday; 2026-11-30 is the following Monday.
const at = (day: number, hour: number, minute = 0) => new Date(2026, 10, day, hour, minute);
const settings = DEFAULT_MEETING_SETTINGS; // 09:00 to 17:00, early 60 min, imminent 120 min

const event = (id: string, start: Date, end?: Date, subject = "Planning") => ({
  id,
  subject,
  body: [
    `Event: ${subject}`,
    `Starts: ${start.toISOString()}`,
    ...(end ? [`Ends: ${end.toISOString()}`] : []),
  ].join("\n"),
});

describe("eventTimes", () => {
  it("reads the start and end the calendar adapter writes", () => {
    const start = at(25, 8);
    const end = at(25, 9);
    expect(eventTimes(event("e", start, end).body)).toEqual({ start, end });
  });
  it("has no end when the event gives none, and nothing when there is no start", () => {
    expect(eventTimes(event("e", at(25, 8)).body)?.end).toBeNull();
    expect(eventTimes("Event: x")).toBeNull();
    expect(eventTimes("Starts: not a date")).toBeNull();
  });
});

describe("prepDueAt", () => {
  it("prepares an 8 AM meeting at the end of the day before", () => {
    expect(prepDueAt(at(25, 8), settings)).toEqual(at(24, 17));
  });
  it("treats a meeting within the first hour of the day as early", () => {
    expect(prepDueAt(at(25, 9, 30), settings)).toEqual(at(24, 17));
  });
  it("prepares a later meeting when the day begins", () => {
    expect(prepDueAt(at(25, 10, 30), settings)).toEqual(at(25, 9));
    expect(prepDueAt(at(25, 18), settings)).toEqual(at(25, 9));
  });
  it("skips the weekend: a Monday 8 AM meeting is prepared on Friday", () => {
    expect(prepDueAt(at(30, 8), settings)).toEqual(at(27, 17));
  });
  it("follows the working hours that were set", () => {
    const late = { ...settings, startTime: "10:00", endTime: "18:00", earlyMinutes: 0 };
    expect(prepDueAt(at(25, 9, 30), late)).toEqual(at(24, 18));
    expect(prepDueAt(at(25, 10), late)).toEqual(at(25, 10));
  });
});

describe("meetingItems", () => {
  const eight = event("m1", at(25, 8), at(25, 9));

  it("shows an early meeting the evening before, as soon", () => {
    const [item] = meetingItems([eight], at(24, 17, 30), settings);
    expect(item).toMatchObject({
      id: "meeting:m1",
      kind: "meeting",
      level: "soon",
      title: "Planning",
    });
    expect(item?.detail).toContain("Preparation was due");
  });

  it("does not show it before preparation is due", () => {
    expect(meetingItems([eight], at(24, 16, 59), settings)).toEqual([]);
  });

  it("marks a meeting starting within two hours as now", () => {
    const [item] = meetingItems([eight], at(25, 6, 30), settings);
    expect(item?.level).toBe("now");
    expect(item?.detail).toContain("Starts in");
  });

  it("keeps a meeting in progress until it ends, then drops it", () => {
    const [item] = meetingItems([eight], at(25, 8, 30), settings);
    expect(item?.level).toBe("now");
    expect(item?.detail).toContain("In progress");
    expect(meetingItems([eight], at(25, 9), settings)).toEqual([]);
  });

  it("assumes an hour when the event has no end", () => {
    const open = event("m2", at(25, 10, 30));
    expect(meetingItems([open], at(25, 11, 29), settings)).toHaveLength(1);
    expect(meetingItems([open], at(25, 11, 30), settings)).toHaveLength(0);
  });

  it("shows nothing when meetings are switched off, and skips events with no start", () => {
    expect(meetingItems([eight], at(24, 18), { ...settings, enabled: false })).toEqual([]);
    expect(
      meetingItems([{ id: "x", subject: null, body: "no times" }], at(24, 18), settings),
    ).toEqual([]);
  });

  it("falls back to a plain title", () => {
    const [item] = meetingItems([{ ...eight, subject: "  " }], at(24, 18), settings);
    expect(item?.title).toBe("Meeting");
  });
});

describe("expiredConversationItems", () => {
  it("says who did not answer and about which goal", () => {
    const [item] = expiredConversationItems(
      [
        {
          id: "c1",
          thoughtId: "t1",
          goalTitle: "Book the venue",
          counterpart: "pat@example.com",
          lastMessageAt: at(20, 12).toISOString(),
          expiredAt: at(23, 12).toISOString(),
        },
      ],
      at(24, 12),
    );
    expect(item).toMatchObject({
      id: "conversation:c1",
      kind: "conversation",
      thoughtId: "t1",
      goalTitle: "Book the venue",
    });
    expect(item?.title).toContain("pat@example.com");
    expect(item?.detail).toContain("Book the venue");
    expect(item?.detail).toContain("4 d");
  });
});

describe("dueThoughtItems", () => {
  const now = at(25, 12);
  it("marks a passed deadline overdue and one within four hours as now", () => {
    const items = dueThoughtItems(
      [
        { id: "a", title: "Past", escalateBy: at(25, 10).toISOString() },
        { id: "b", title: "Soon", escalateBy: at(25, 14).toISOString() },
        { id: "c", title: "Later", escalateBy: at(26, 12).toISOString() },
      ],
      now,
    );
    expect(items.map((i) => [i.id, i.level])).toEqual([
      ["thought:a", "overdue"],
      ["thought:b", "now"],
    ]);
  });
  it("ignores an unreadable deadline", () => {
    expect(dueThoughtItems([{ id: "a", title: "x", escalateBy: "soon" }], now)).toEqual([]);
  });
});

describe("sortTimeSensitive", () => {
  it("puts overdue first, then now, then soon, and the earliest first within a level", () => {
    const mk = (id: string, level: "overdue" | "now" | "soon", at: string) => ({
      id,
      kind: "thought" as const,
      level,
      title: id,
      detail: "",
      spoken: "",
      at,
      signalId: null,
      thoughtId: null,
      goalTitle: null,
    });
    const sorted = sortTimeSensitive([
      mk("soon-1", "soon", "2026-11-25T08:00:00Z"),
      mk("now-late", "now", "2026-11-25T12:00:00Z"),
      mk("overdue", "overdue", "2026-11-26T08:00:00Z"),
      mk("now-early", "now", "2026-11-25T09:00:00Z"),
    ]);
    expect(sorted.map((i) => i.id)).toEqual(["overdue", "now-early", "now-late", "soon-1"]);
  });
});

describe("time-sensitive items: duplicates and spoken text", () => {
  it("shows the same meeting from two calendars once", () => {
    const one = event("m1", at(25, 8), at(25, 9), "Standup");
    const two = { ...event("m2", at(25, 8), at(25, 9), "standup ") };
    expect(meetingItems([one, two], at(24, 18), settings)).toHaveLength(1);
  });

  it("speaks absolute times, so the summary text does not change from minute to minute", () => {
    const meeting = event("m1", at(25, 8), at(25, 9));
    const early = meetingItems([meeting], at(25, 6, 0), settings)[0];
    const later = meetingItems([meeting], at(25, 7, 10), settings)[0];
    expect(early?.detail).not.toBe(later?.detail);
    expect(early?.spoken).toBe(later?.spoken);
    expect(early?.spoken).toMatch(/^Starts /);
    const [due] = dueThoughtItems(
      [{ id: "t", title: "x", escalateBy: at(25, 14).toISOString() }],
      at(25, 12),
    );
    const [dueLater] = dueThoughtItems(
      [{ id: "t", title: "x", escalateBy: at(25, 14).toISOString() }],
      at(25, 13),
    );
    expect(due?.spoken).toBe(dueLater?.spoken);
  });
});

describe("meetings that were moved or cancelled", () => {
  const start = at(25, 8);
  const meeting = {
    ...event("m1", start, at(25, 9)),
    externalId: `calendar:default:primary:e1:${start.toISOString()}`,
    threadId: "default:primary",
  };
  const snapshot = (over: Partial<CalendarSnapshot> = {}): CalendarSnapshot => ({
    at: at(24, 18).toISOString(),
    from: at(24, 18).toISOString(),
    to: at(25, 18).toISOString(),
    sources: ["default:primary"],
    eventKeys: [meeting.externalId],
    ...over,
  });
  const now = at(24, 18);

  it("keeps a meeting the last poll still returned", () => {
    expect(meetingItems([meeting], now, settings, snapshot())).toHaveLength(1);
  });

  it("drops a meeting the last poll no longer returned: cancelled, or moved to a new time", () => {
    expect(meetingItems([meeting], now, settings, snapshot({ eventKeys: [] }))).toEqual([]);
    const moved = at(25, 8, 30);
    const newSlot = {
      ...event("m2", moved, at(25, 9, 30)),
      externalId: `calendar:default:primary:e1:${moved.toISOString()}`,
      threadId: "default:primary",
    };
    const items = meetingItems(
      [meeting, newSlot],
      now,
      settings,
      snapshot({ eventKeys: [newSlot.externalId] }),
    );
    expect(items.map((i) => i.id)).toEqual(["meeting:m2"]);
  });

  it("keeps it when nothing can be concluded", () => {
    // No poll yet.
    expect(meetingItems([meeting], now, settings, null)).toHaveLength(1);
    // Its calendar failed on the last poll.
    expect(
      meetingItems([meeting], now, settings, snapshot({ eventKeys: [], sources: [] })),
    ).toHaveLength(1);
    // It starts outside the window the poll looked at.
    expect(
      meetingItems(
        [meeting],
        now,
        settings,
        snapshot({ eventKeys: [], to: at(25, 7).toISOString() }),
      ),
    ).toHaveLength(1);
    // A signal stored without its calendar key.
    expect(stillOnCalendar(event("x", start), start, snapshot({ eventKeys: [] }))).toBe(true);
  });
});
