import type { CalendarEvent, NewSignal } from "@mind/core";
import { afterEach, describe, expect, it } from "vitest";
import { CalendarAdapter, eventKey } from "./adapter.js";
import type { GoogleCalendarClient } from "./google.js";
import { parseIcs } from "./ics.js";

const soon = (hours: number) => new Date(Date.now() + hours * 3_600_000);

const event = (over: Partial<CalendarEvent>): CalendarEvent => ({
  id: "e1",
  calendarId: "primary",
  title: "Standup",
  description: "",
  startsAt: soon(3),
  endsAt: soon(4),
  allDay: false,
  location: null,
  organizer: null,
  attendees: [],
  ...over,
});

let adapter: CalendarAdapter | undefined;
afterEach(async () => {
  await adapter?.stop();
  adapter = undefined;
});

async function polled(
  listEvents: (calendarId: string) => Promise<CalendarEvent[]>,
  calendars = ["primary"],
) {
  const google = { listEvents } as unknown as GoogleCalendarClient;
  adapter = new CalendarAdapter(
    google,
    calendars.map((calendarId) => ({ kind: "google" as const, calendarId })),
    "primary",
    3_600_000,
  );
  const signals: NewSignal[] = [];
  await adapter.start((s) => signals.push(s));
  return { snapshot: adapter.calendarSnapshot(), signals };
}

describe("the calendar adapter's snapshot of its last poll", () => {
  it("is null before the first poll", () => {
    const a = new CalendarAdapter({} as GoogleCalendarClient, []);
    expect(a.calendarSnapshot()).toBeNull();
  });

  it("lists every event's key, matching the signal it emitted, and the calendars that answered", async () => {
    const e = event({});
    const { snapshot, signals } = await polled(async () => [e]);
    expect(snapshot?.sources).toEqual(["default:primary"]);
    expect(snapshot?.eventKeys).toEqual([eventKey({ ...e, account: "default" })]);
    expect(signals.map((s) => s.externalId)).toEqual(snapshot?.eventKeys);
    expect(Date.parse(snapshot?.to ?? "") - Date.parse(snapshot?.from ?? "")).toBe(24 * 3_600_000);
  });

  it("leaves out a calendar that failed, so its missing events prove nothing", async () => {
    const { snapshot } = await polled(
      async (calendarId) => {
        if (calendarId === "broken") throw new Error("503");
        return [event({ calendarId })];
      },
      ["broken", "primary"],
    );
    expect(snapshot?.sources).toEqual(["default:primary"]);
  });

  it("does not count a calendar that returned a full page as complete", async () => {
    const page = Array.from({ length: 100 }, (_, i) =>
      event({ id: `e${i}`, startsAt: soon(1 + i / 10) }),
    );
    const { snapshot } = await polled(async () => page);
    expect(snapshot?.sources).toEqual([]);
  });

  it("gives a moved event a new key", () => {
    const before = eventKey(event({ startsAt: new Date("2026-11-25T13:00:00Z") }));
    const after = eventKey(event({ startsAt: new Date("2026-11-25T15:00:00Z") }));
    expect(before).not.toBe(after);
  });
});

describe("cancelled events are not on the calendar", () => {
  it("skips an iCal event with STATUS:CANCELLED", () => {
    const feed = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "BEGIN:VEVENT",
      "UID:kept",
      "SUMMARY:Kept",
      "DTSTART:20261125T140000Z",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:gone",
      "SUMMARY:Gone",
      "STATUS:CANCELLED",
      "DTSTART:20261125T150000Z",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");
    expect(
      parseIcs(feed, "ics", { from: new Date("2026-11-20"), to: new Date("2026-12-01") }).map(
        (e) => e.id,
      ),
    ).toEqual(["kept"]);
  });
});
