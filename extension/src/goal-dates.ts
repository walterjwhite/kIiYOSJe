/** Goal dates from a chosen day, with no editor API, so they are unit-tested. */

/**
 * A goal date from a chosen day: a review is the start of the working day
 * (09:00 local), a deadline its end (17:00 local). Null clears it.
 */
export function goalDateIso(field: "reviewAt" | "escalateBy", day: string | null): string | null {
  if (day === null) return null;
  const [y, m, d] = day.split("-").map(Number);
  return new Date(
    y as number,
    (m as number) - 1,
    d as number,
    field === "reviewAt" ? 9 : 17,
    0,
    0,
  ).toISOString();
}
