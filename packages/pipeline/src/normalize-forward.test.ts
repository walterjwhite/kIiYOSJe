import { describe, expect, it } from "vitest";
import { normalize } from "./normalize.js";

const DISCLAIMER = [
  "CONFIDENTIALITY NOTICE: This email and any attachments are confidential and may be",
  "privileged. If you are not the intended recipient, please notify the sender and delete",
  "this message. Unauthorized use or disclosure is prohibited.",
].join("\n");

describe("normalize: legal disclaimers", () => {
  it("removes a trailing disclaimer and flags it", () => {
    const out = normalize(`Can you send the invoice by Friday?\n\nThanks,\nSam\n\n${DISCLAIMER}`);
    expect(out.body).toContain("send the invoice by Friday");
    expect(out.body).not.toMatch(/confidential|intended recipient|unauthorized/i);
    expect(out.disclaimer).toBe(true);
    expect(out.forwarded).toBe(false);
  });

  it("does not flag or change a message that has no disclaimer", () => {
    const out = normalize("Lunch on Thursday?");
    expect(out).toMatchObject({ body: "Lunch on Thursday?", disclaimer: false, forwarded: false });
  });

  it("keeps the text when the whole message looks like a disclaimer", () => {
    const out = normalize(DISCLAIMER);
    expect(out.body).toContain("CONFIDENTIALITY NOTICE");
    expect(out.disclaimer).toBe(false);
  });

  it("keeps a sentence that only mentions the word confidential", () => {
    const out = normalize("Please keep the pricing confidential until we announce.");
    expect(out.body).toBe("Please keep the pricing confidential until we announce.");
    expect(out.disclaimer).toBe(false);
  });
});

describe("normalize: forwarded messages", () => {
  const gmailForward = [
    "Can you handle this one? They need an answer by Monday.",
    "",
    "---------- Forwarded message ---------",
    "From: Pat Example <pat@example.com>",
    "Date: Tue, Nov 3, 2026 at 9:14 AM",
    "Subject: Contract renewal",
    "To: Sam <sam@example.com>",
    "",
    "Hi Sam, please confirm the renewal terms by Monday.",
  ].join("\n");

  it("keeps the note above and the forwarded content, and flags it", () => {
    const out = normalize(gmailForward);
    expect(out.forwarded).toBe(true);
    expect(out.body.startsWith("Can you handle this one?")).toBe(true);
    expect(out.body).toContain("[Forwarded message]");
    expect(out.body).toContain("Subject: Contract renewal");
    expect(out.body).toContain("confirm the renewal terms by Monday");
    expect(out.body).not.toContain("sam@example.com");
  });

  it("understands the Apple Mail form, whose forwarded lines are quoted", () => {
    const out = normalize(
      [
        "FYI",
        "",
        "Begin forwarded message:",
        "",
        "> From: Pat Example <pat@example.com>",
        "> Subject: Parking permit",
        "> Date: 3 November 2026",
        ">",
        "> Your permit expires at the end of the month.",
      ].join("\n"),
    );
    expect(out.forwarded).toBe(true);
    expect(out.body).toContain("FYI");
    expect(out.body).toContain("Subject: Parking permit");
    expect(out.body).toContain("permit expires at the end of the month");
  });

  it("classifies a bare forward by its content", () => {
    const out = normalize(
      [
        "---------- Forwarded message ---------",
        "From: Pat <pat@example.com>",
        "Subject: Dinner",
        "",
        "Are you free on Saturday?",
      ].join("\n"),
    );
    expect(out.forwarded).toBe(true);
    expect(out.body).toContain("Are you free on Saturday?");
  });

  it("strips a disclaimer inside the forwarded part and cuts a very long forward", () => {
    const long = "x".repeat(5000);
    const out = normalize(
      `See below.\n\n---------- Forwarded message ---------\nFrom: a@example.com\nSubject: s\n\nReal question here.\n\n${long}\n\n${DISCLAIMER}`,
    );
    expect(out.forwarded).toBe(true);
    expect(out.disclaimer).toBe(true);
    expect(out.body).toContain("Real question here.");
    expect(out.body).not.toMatch(/intended recipient/i);
    expect(out.body.length).toBeLessThan(2000);
  });

  it("does not treat a quoted forward inside a reply as a forward of this message", () => {
    const out = normalize(
      [
        "Sounds good.",
        "",
        "On Tue, Nov 3, 2026, Pat wrote:",
        "> ---------- Forwarded message ---------",
        "> From: Lee <lee@example.com>",
        "> Old content",
      ].join("\n"),
    );
    expect(out.forwarded).toBe(false);
    expect(out.body).toBe("Sounds good.");
  });
});
