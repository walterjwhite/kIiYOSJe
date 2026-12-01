/**
 * Links a signal to a GitHub pull request or issue by a fixed key, from stored
 * fields only, never from the model (pr-resolution spec, Requirement 1).
 *
 * - A GitHub adapter signal: its `threadId` is `owner/repo#number` (always a PR).
 * - A GitHub notification email: its Message-ID, kept in the dedupe key as
 *   `message-id:owner/repo/pull/42/…@github.com` or `…/issues/17/…@github.com`.
 *
 * Anything else, or anything that does not parse exactly, links to nothing.
 */

export interface GitHubKey {
  readonly kind: "pr" | "issue";
  /** `owner/repo` */
  readonly repo: string;
  readonly number: number;
  /** `pr:owner/repo#42` or `issue:owner/repo#17` */
  readonly key: string;
}

export interface KeyableSignal {
  readonly adapter: string;
  readonly threadId: string | null;
  readonly dedupeKey: string;
}

// GitHub owner and repository names: letters, digits, dash, dot, underscore; not
// starting with a dot, so a path cannot climb out of /repos/{owner}/{repo}.
// Exported for work-context.ts, which extracts the same `owner/repo` grammar
// from notification bodies (ci-failure-linking spec).
export const REPO_NAME = "[A-Za-z0-9_-][A-Za-z0-9_.-]{0,99}";
const NAME = REPO_NAME;
const ADAPTER_THREAD = new RegExp(`^(${NAME})/(${NAME})#([1-9][0-9]{0,9})$`);
const MESSAGE_ID = new RegExp(
  `^message-id:(${NAME})/(${NAME})/(pull|issues)/([1-9][0-9]{0,9})(?:/[^@\\s]*)?@github\\.com$`,
  "i",
);

function make(kind: "pr" | "issue", owner: string, name: string, num: string): GitHubKey {
  const repo = `${owner}/${name}`.toLowerCase();
  const number = Number(num);
  return { kind, repo, number, key: `${kind}:${repo}#${number}` };
}

export function githubKey(signal: KeyableSignal): GitHubKey | null {
  if (signal.adapter === "github" || signal.adapter.startsWith("github:")) {
    const m = signal.threadId ? ADAPTER_THREAD.exec(signal.threadId) : null;
    return m?.[1] && m[2] && m[3] ? make("pr", m[1], m[2], m[3]) : null;
  }
  const m = MESSAGE_ID.exec(signal.dedupeKey);
  if (!m?.[1] || !m[2] || !m[3] || !m[4]) return null;
  return make(m[3].toLowerCase() === "pull" ? "pr" : "issue", m[1], m[2], m[4]);
}
