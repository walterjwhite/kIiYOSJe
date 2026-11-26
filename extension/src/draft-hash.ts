import { createHash } from "node:crypto";

/**
 * A short fingerprint of a draft's text, sent with an approval so the server can tell whether the
 * text was edited after it was shown (`safety-send-gating` requirement 3.3). It must equal the
 * server's `draftHash` in `@mind/core`; both packages test the same known values.
 */
export function draftHash(body: string): string {
  return createHash("sha256").update(body, "utf8").digest("hex").slice(0, 16);
}
