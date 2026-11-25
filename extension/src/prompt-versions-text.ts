/**
 * Plain-language text for the prompt versions recorded with a decision, so a
 * signal's trace says which prompts produced it. Pure, so it is tested without
 * VS Code. Returns null when nothing usable was recorded.
 *
 * `value` is the `promptVersions` object from a `signal.processed` event, or the
 * JSON string stored in `actions.prompt_versions`.
 */
export function promptVersionsText(value: unknown): string | null {
  let parsed: unknown = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;

  const parts: string[] = [];
  for (const [name, version] of Object.entries(parsed)) {
    if (typeof version === "number" || typeof version === "string") {
      parts.push(`${name} v${version}`);
    }
  }
  return parts.length > 0 ? parts.join(", ") : null;
}
