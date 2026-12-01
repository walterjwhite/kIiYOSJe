/**
 * Work-context extraction — pull `{ repo, branch?, pr?, issue?, workflow? }`
 * out of a signal's stored subject and body so a CI or build-failure
 * notification can be tied back to the work that produced it
 * (ci-failure-linking spec, Requirement 1).
 *
 * Pure, deterministic, and total: no model, no network, no I/O, and it never
 * throws — an unparseable body returns null and the signal behaves exactly as
 * it did before this existed. Only fields that parse exactly are reported;
 * repo slugs must match the same `owner/repo` grammar github-key.ts enforces.
 *
 * The record is recomputed on demand and never stored on the signal row, so a
 * parser fix improves every old signal without a migration.
 */

import { REPO_NAME } from "./github-key.js";

export interface WorkContext {
  /** `owner/repo`, lowercased — the same shape githubKey() reports. */
  readonly repo: string;
  readonly branch: string | null;
  /** Pull request number, when the text names one (`/pull/N`, `PR #N`). */
  readonly pr: number | null;
  /** Issue number, when the text names one (`/issues/N`, `issue #N`). */
  readonly issue: number | null;
  readonly workflow: string | null;
}

/** Enough of a body to hold every link a notification carries; bounds the scan. */
const MAX_CHARS = 50_000;

const num = (s: string | undefined): number | null => {
  if (!s) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

// ── repo ─────────────────────────────────────────────────────────────────────
// Ordered: an explicit host or bracketed subject beats a bare `owner/repo`
// token, which is only trusted when the text looks like CI/build mail at all.

const REPO_RES: readonly RegExp[] = [
  // github.com/owner/repo (also inside /pull/N, /issues/N, /actions/runs/ URLs)
  new RegExp(`github\\.com/(${REPO_NAME})/(${REPO_NAME})`, "i"),
  // circleci.com/gh/owner/repo and circleci.com/github/owner/repo
  new RegExp(`circleci\\.com/(?:gh|github)/(${REPO_NAME})/(${REPO_NAME})`, "i"),
  // app.circleci.com/pipelines/github/owner/repo/...
  new RegExp(`app\\.circleci\\.com/pipelines/github/(${REPO_NAME})/(${REPO_NAME})`, "i"),
  // "[owner/repo] ..." — the GitHub notification email subject shape
  new RegExp(`^\\[\\s*(${REPO_NAME})/(${REPO_NAME})\\s*\\]`, "im"),
];

// A bare token must not be a path segment of a longer URL or dotted name:
// "example.com/acme" and ".hidden/widgets" are not repo slugs.
const BARE_REPO = new RegExp(
  `(?<![A-Za-z0-9_./-])(${REPO_NAME})/(${REPO_NAME})(?![A-Za-z0-9_/~-])`,
);

// A bare `owner/repo` token is weak evidence on its own ("yes/no", "and/or"
// parse under the grammar). It only counts when the message otherwise looks
// like build/CI traffic.
const CI_HINT =
  /workflow|circleci|github\s+actions|actions\/runs|\bci\b|build\s+(?:failed|failure|passing|failing)|pipeline|pull\s+request/i;

function extractRepo(text: string): string | null {
  for (const re of REPO_RES) {
    const m = re.exec(text);
    if (m?.[1] && m[2]) return `${m[1]}/${m[2]}`.toLowerCase();
  }
  if (CI_HINT.test(text)) {
    const m = BARE_REPO.exec(text);
    // A sentence-final full stop is punctuation, not part of the repo name.
    if (m?.[1] && m[2]) return `${m[1]}/${m[2]}`.toLowerCase().replace(/\.+$/, "");
  }
  return null;
}

// ── pr / issue ───────────────────────────────────────────────────────────────

const PR_RES = [
  /\/pulls?\/([1-9][0-9]{0,9})(?![0-9])/i,
  /\b(?:pull\s+request|pr)\s*#\s*([1-9][0-9]{0,9})\b/i,
];
const ISSUE_RES = [/\/issues?\/([1-9][0-9]{0,9})(?![0-9])/i, /\bissue\s*#\s*([1-9][0-9]{0,9})\b/i];

function firstNumber(res: readonly RegExp[], text: string): number | null {
  for (const re of res) {
    const n = num(re.exec(text)?.[1]);
    if (n !== null) return n;
  }
  return null;
}

// ── branch ───────────────────────────────────────────────────────────────────

const BRANCH_RES = [
  /\bon branch\s+([A-Za-z0-9][A-Za-z0-9_./-]{0,99})/i, // GitHub Actions phrasing
  /\bbranch\s*[:=]\s*([A-Za-z0-9][A-Za-z0-9_./-]{0,99})/i, // CircleCI notices
];
const BRANCH_TRAILING = /[.,;:!?)\]}'"`]+$/;

function extractBranch(text: string): string | null {
  for (const re of BRANCH_RES) {
    const raw = re.exec(text)?.[1];
    const branch = raw?.replace(BRANCH_TRAILING, "");
    if (branch) return branch;
  }
  return null;
}

// ── workflow ─────────────────────────────────────────────────────────────────

const WORKFLOW_RES = [
  // "<name> workflow run ..." — GitHub Actions notification phrasing
  /([A-Za-z0-9][A-Za-z0-9 _()./-]{0,60}?)\s+workflow\s+run/i,
  // "workflow: <name>" / "workflow=<name>"
  /\bworkflow\s*[:=]\s*([^\n<>|]{1,80})/i,
  // /actions/workflows/<file> URLs name the workflow file
  /\/actions\/workflows\/([A-Za-z0-9_.-]+)/i,
];

function extractWorkflow(text: string): string | null {
  for (const re of WORKFLOW_RES) {
    const raw = re.exec(text)?.[1];
    const workflow = raw
      ?.replace(/\s+/g, " ")
      .trim()
      .replace(/[.,;]+$/, "");
    if (workflow) return workflow.slice(0, 80);
  }
  return null;
}

/**
 * Extract the work context of a signal from its subject and body. Returns
 * null when no repo slug parses — there is nothing to link to. Never throws.
 */
export function extractWorkContext(
  subject: string | null | undefined,
  body: string | null | undefined,
): WorkContext | null {
  try {
    const text = `${subject ?? ""}\n${body ?? ""}`.slice(0, MAX_CHARS);
    const repo = extractRepo(text);
    if (!repo) return null;
    return {
      repo,
      branch: extractBranch(text),
      pr: firstNumber(PR_RES, text),
      issue: firstNumber(ISSUE_RES, text),
      workflow: extractWorkflow(text),
    };
  } catch {
    return null;
  }
}

/**
 * The `pr:`/`issue:` keys this context asserts, in preference order — the same
 * grammar githubKey() produces, so a Goal that owns signals carrying the key
 * can be found by equality. Empty when the text names no pull request or
 * issue.
 */
export function workContextKeys(context: WorkContext): string[] {
  const keys: string[] = [];
  if (context.pr !== null) keys.push(`pr:${context.repo}#${context.pr}`);
  if (context.issue !== null) keys.push(`issue:${context.repo}#${context.issue}`);
  return keys;
}
