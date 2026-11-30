import type { CalendarSnapshot, MeetingSettings } from "@mind/core";
import { describe, expect, it } from "vitest";
import { type CalendarEventRow, calendarAgenda, type PrepSignalRow } from "./calendar-events.js";

const SETTINGS: MeetingSettings = {
  enabled: true,
  startTime: "09:00",
  endTime: "17:00",
  earlyMinutes: 60,
  imminentMinutes: 120,
};

// A fixed "now": Tuesday 2026-12-01 08:00 local-ish; tests use explicit Dates.
const NOW = new Date("2026-12-01T08:00:00.000Z");
const WINDOW = {
  from: new Date("2026-12-01T00:00:00.000Z"),
  to: new Date("2026-12-15T00:00:00.000Z"),
};

function eventRow(over: Partial<CalendarEventRow> = {}): CalendarEventRow {
  return {
    id: "sig-1",
    subject: "Vendor sync",
    body: [
      "Event: Vendor sync",
      "Account: default",
      "Calendar: primary",
      "Starts: 2026-12-02T15:00:00.000Z",
      "Ends: 2026-12-02T16:00:00.000Z",
      "Location: Room 4",
    ].join("\n"),
    sender: "boss@example.com",
    recipients: JSON.stringify(["me@example.com", "vendor@example.com"]),
    externalId: "calendar:default:primary:evt1:2026-12-02T15:00:00.000Z",
    threadId: "default:primary",
    ...over,
  };
}

function prepRow(over: Partial<PrepSignalRow> = {}): PrepSignalRow {
  return {
    id: "mail-1",
    sender: "vendor@example.com",
    receivedAt: "2026-11-28T10:00:00.000Z",
    disposition: "new",
    ...over,
  };
}

describe("calendarAgenda", () => {
  it("assembles one event per start+title with parsed fields", () => {
    const [ev] = calendarAgenda([eventRow()], [], NOW, null, SETTINGS, WINDOW);
    expect(ev).toBeDefined();
    expect(ev?.id).toBe("sig-1");
    expect(ev?.startsAt).toBe("2026-12-02T15:00:00.000Z");
    expect(ev?.endsAt).toBe("2026-12-02T16:00:00.000Z");
    expect(ev?.title).toBe("Vendor sync");
    expect(ev?.location).toBe("Room 4");
    expect(ev?.organizer).toBe("boss@example.com");
    expect(ev?.attendees).toEqual(["me@example.com", "vendor@example.com"]);
    expect(ev?.sources).toEqual(["default:primary"]);
  });

  it("merges the same meeting on two calendars into one event with both sources", () => {
    const dupe = eventRow({
      id: "sig-2",
      externalId: "calendar:default:team:evt1:2026-12-02T15:00:00.000Z",
      threadId: "default:team",
    });
    const events = calendarAgenda([eventRow(), dupe], [], NOW, null, SETTINGS, WINDOW);
    expect(events).toHaveLength(1);
    expect(events[0]?.sources).toEqual(["default:primary", "default:team"]);
    expect(events[0]?.id).toBe("sig-1");
  });

  it("keeps different meetings apart and sorts by start", () => {
    const later = eventRow({
      id: "sig-2",
      subject: "Retro",
      body: eventRow()
        .body.replace("Vendor sync", "Retro")
        .replace("2026-12-02T15:00:00.000Z", "2026-12-03T15:00:00.000Z"),
    });
    const events = calendarAgenda([later, eventRow()], [], NOW, null, SETTINGS, WINDOW);
    expect(events.map((e) => e.title)).toEqual(["Vendor sync", "Retro"]);
  });

  it("drops events whose start is outside the window or that have no times", () => {
    const outside = eventRow({
      id: "sig-out",
      body: eventRow().body.replace("2026-12-02T15:00:00.000Z", "2026-12-20T15:00:00.000Z"),
    });
    const timeless = eventRow({ id: "sig-none", body: "no times here" });
    expect(calendarAgenda([outside, timeless], [], NOW, null, SETTINGS, WINDOW)).toHaveLength(0);
  });

  it("drops an event the last poll shows moved or cancelled", () => {
    const snapshot: CalendarSnapshot = {
      at: "2026-12-01T07:00:00.000Z",
      from: "2026-11-30T00:00:00.000Z",
      to: "2026-12-03T00:00:00.000Z",
      sources: ["default:primary"],
      eventKeys: [], // the poll saw this calendar and the event is not in it
    };
    // Start is inside the snapshot window and the source answered → gone.
    const moved = eventRow();
    expect(calendarAgenda([moved], [], NOW, snapshot, SETTINGS, WINDOW)).toHaveLength(0);
    // Without a snapshot, or with the key present, it stays.
    expect(calendarAgenda([moved], [], NOW, null, SETTINGS, WINDOW)).toHaveLength(1);
    const back = { ...snapshot, eventKeys: [moved.externalId ?? ""] };
    expect(calendarAgenda([moved], [], NOW, back, SETTINGS, WINDOW)).toHaveLength(1);
  });

  it("matches prep signals by exact sender only, within 30 days and needing attention", () => {
    const candidates = [
      prepRow({ id: "hit-attendee" }),
      prepRow({ id: "hit-organizer", sender: "boss@example.com" }),
      prepRow({ id: "near-miss", sender: "Vendor@example.com" }), // case differs: no match
      prepRow({ id: "near-miss-2", sender: "vendor@example.com.evil.test" }),
      prepRow({ id: "old", receivedAt: "2026-10-01T00:00:00.000Z" }), // > 30 days
      prepRow({ id: "handled", disposition: "absorbed" }),
      prepRow({ id: "filed", disposition: "filed" }),
    ];
    const [ev] = calendarAgenda([eventRow()], candidates, NOW, null, SETTINGS, WINDOW);
    expect(ev?.prep.signals.map((s) => s.id).sort()).toEqual(["hit-attendee", "hit-organizer"]);
  });

  it("marks needsPrep when the prep window is open and the event has not ended", () => {
    // prepDueAt reads server-local time, so the fixtures are picked to hold in
    // any zone: an event starting an hour from now was prepared yesterday or
    // this morning in every zone; one three days out is prepared on its own day.
    const soon = eventRow({
      id: "sig-soon",
      body: [
        "Event: Soon",
        `Starts: ${new Date(NOW.getTime() + 3_600_000).toISOString()}`,
        `Ends: ${new Date(NOW.getTime() + 7_200_000).toISOString()}`,
      ].join("\n"),
    });
    const [open] = calendarAgenda([soon], [], NOW, null, SETTINGS, WINDOW);
    expect(open?.needsPrep).toBe(true);

    const later = eventRow({
      id: "sig-later",
      body: [
        "Event: Later",
        `Starts: ${new Date(NOW.getTime() + 3 * 86_400_000).toISOString()}`,
        `Ends: ${new Date(NOW.getTime() + 3 * 86_400_000 + 3_600_000).toISOString()}`,
      ].join("\n"),
    });
    const [notDue] = calendarAgenda([later], [], NOW, null, SETTINGS, WINDOW);
    expect(notDue?.needsPrep).toBe(false);

    // After the event ends, prep is moot.
    const after = new Date("2026-12-02T17:00:00.000Z");
    const [ended] = calendarAgenda([eventRow()], [], after, null, SETTINGS, WINDOW);
    expect(ended?.needsPrep).toBe(false);
  });

  it("needsPrep is false when meetings are disabled in settings", () => {
    const off = { ...SETTINGS, enabled: false };
    const [ev] = calendarAgenda([eventRow()], [], NOW, null, off, WINDOW);
    expect(ev?.needsPrep).toBe(false);
  });

  it("defaults endsAt to one hour after the start when Ends is missing", () => {
    const noEnd = eventRow({
      body: ["Event: X", "Starts: 2026-12-02T15:00:00.000Z"].join("\n"),
    });
    const [ev] = calendarAgenda([noEnd], [], NOW, null, SETTINGS, WINDOW);
    expect(ev?.endsAt).toBe("2026-12-02T16:00:00.000Z");
  });
});
