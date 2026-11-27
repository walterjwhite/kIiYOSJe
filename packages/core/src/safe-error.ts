/**
 * An error described without its text, for events and logs (`security.md` rule 7,
 * `privacy-data.md` rule 3). A provider's error message can quote the recipient, the subject,
 * or the URL with a token in it; the class name, an HTTP status, and a short code cannot.
 */

export interface SafeError {
  readonly errorType: string;
  readonly status?: number;
  readonly code?: string;
}

export function describeError(err: unknown): SafeError {
  if (!(err instanceof Error)) return { errorType: typeof err };
  const e = err as Error & { status?: unknown; statusCode?: unknown; code?: unknown };
  const status =
    typeof e.status === "number"
      ? e.status
      : typeof e.statusCode === "number"
        ? e.statusCode
        : undefined;
  // Only short, identifier-like codes (ECONNRESET, SQLITE_BUSY); anything else could be text.
  const code =
    typeof e.code === "string" && /^[A-Za-z0-9_.-]{1,40}$/.test(e.code) ? e.code : undefined;
  return {
    errorType: err.name || "Error",
    ...(status !== undefined ? { status } : {}),
    ...(code !== undefined ? { code } : {}),
  };
}
