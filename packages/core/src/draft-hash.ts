/**
 * A short fingerprint of a draft's text. An approval names the draft it was given for, by this
 * fingerprint, so text edited after the operator looked at it cannot ride on that approval
 * (`safety-send-gating`, requirement 3.3). The fingerprint is not secret and not a credential.
 *
 * The extension computes the same value from the text it shows, and a test in each package pins
 * the same known answer so the two cannot drift apart.
 */

import { createHash } from "node:crypto";

/** First 16 hex characters of the SHA-256 of the exact text. */
export function draftHash(body: string): string {
  return createHash("sha256").update(body, "utf8").digest("hex").slice(0, 16);
}
