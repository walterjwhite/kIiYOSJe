/**
 * Flatten whitespace and cut to `max` characters with an ellipsis. For the
 * short excerpts that go into prompts and learning notes.
 */
export function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}
