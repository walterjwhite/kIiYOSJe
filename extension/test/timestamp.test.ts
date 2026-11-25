import { describe, expect, it } from "vitest";
import { formatDate, formatTimestamp } from "../src/format.js";
import { TIMESTAMP_SCRIPT } from "../src/timestamp-script.js";

const INSTANT = "2026-11-24T21:31:03.000Z";

describe("formatTimestamp: yyyy/mm/dd HH:MM:SS AM|PM zone", () => {
  it("renders the afternoon in the given zone", () => {
    expect(formatTimestamp(INSTANT, "UTC")).toBe("2026/11/24 09:31:03 PM UTC");
    expect(formatTimestamp(INSTANT, "America/New_York")).toBe("2026/11/24 04:31:03 PM EST");
    expect(formatTimestamp(INSTANT, "America/Los_Angeles")).toBe("2026/11/24 01:31:03 PM PST");
  });

  it("pads every field and treats midnight and noon as 12", () => {
    expect(formatTimestamp("2026-01-05T00:00:00Z", "UTC")).toBe("2026/01/05 12:00:00 AM UTC");
    expect(formatTimestamp("2026-01-05T12:00:00Z", "UTC")).toBe("2026/01/05 12:00:00 PM UTC");
    expect(formatTimestamp("2026-07-04T01:02:03Z", "UTC")).toBe("2026/07/04 01:02:03 AM UTC");
  });

  it("moves the date with the zone", () => {
    expect(formatTimestamp("2026-11-24T02:00:00Z", "America/New_York")).toBe(
      "2026/11/23 09:00:00 PM EST",
    );
  });

  it("uses daylight-saving names in summer", () => {
    expect(formatTimestamp("2026-07-04T16:00:00Z", "America/New_York")).toBe(
      "2026/07/04 12:00:00 PM EDT",
    );
  });

  it("accepts a Date and epoch milliseconds", () => {
    expect(formatTimestamp(new Date(INSTANT), "UTC")).toBe("2026/11/24 09:31:03 PM UTC");
    expect(formatTimestamp(Date.parse(INSTANT), "UTC")).toBe("2026/11/24 09:31:03 PM UTC");
  });

  it("shows a dash for nothing, and the original text for something it cannot read", () => {
    expect(formatTimestamp(null)).toBe("—");
    expect(formatTimestamp(undefined)).toBe("—");
    expect(formatTimestamp("")).toBe("—");
    expect(formatTimestamp("next Tuesday")).toBe("next Tuesday");
  });

  it("uses this computer's zone when none is given", () => {
    const text = formatTimestamp(INSTANT);
    expect(text).toMatch(/^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}:\d{2} (AM|PM) \S+$/);
  });
});

describe("formatDate", () => {
  it("writes a calendar date as yyyy/mm/dd without moving it across zones", () => {
    expect(formatDate("2026-11-24")).toBe("2026/11/24");
    expect(formatDate("2026-01-05")).toBe("2026/01/05");
  });

  it("writes the local date of a timestamp", () => {
    expect(formatDate(INSTANT, "Asia/Tokyo")).toBe("2026/11/25");
  });

  it("formatTimestamp keeps a date-only value a date, with no invented time", () => {
    expect(formatTimestamp("2026-11-24", "America/Los_Angeles")).toBe("2026/11/24");
  });
});

describe("the browser-side copy used by the Model Trace page", () => {
  const browser = new Function(`${TIMESTAMP_SCRIPT}; return mindTimestamp;`)() as (
    value: unknown,
    timeZone?: string,
  ) => string;

  it("gives the same text as formatTimestamp", () => {
    const inputs = [
      INSTANT,
      "2026-01-05T00:00:00Z",
      "2026-01-05T12:00:00Z",
      "2026-07-04T16:00:00Z",
    ];
    for (const zone of ["UTC", "America/New_York", "Asia/Tokyo"]) {
      for (const input of inputs) {
        expect(browser(input, zone)).toBe(formatTimestamp(input, zone));
      }
    }
    expect(browser("2026-11-24")).toBe("2026/11/24");
    expect(browser("")).toBe("—");
    expect(browser(null)).toBe("—");
    expect(browser("next Tuesday")).toBe("next Tuesday");
  });
});
