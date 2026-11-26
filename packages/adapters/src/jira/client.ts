/**
 * Jira Cloud REST client: just the reads this adapter needs.
 *
 * Auth is the operator's own Atlassian API token with their account email (HTTP
 * Basic). Credentials come from the `jira:` section of credentials.yml or the
 * environment. The client only ever calls the one https site it was built with.
 * Nothing here posts, edits, or transitions anything.
 *
 * Endpoint shapes are from Atlassian's REST API v3 documentation as remembered at
 * the time of writing and are marked "verify" in .kiro/specs/jira-adapter: they
 * must be confirmed against a live site.
 */

import { AdapterNotConfiguredError } from "../errors.js";
import type { JiraComment, JiraIssue } from "./mapper.js";

export interface JiraMyself {
  accountId: string;
  displayName: string;
}

/** Thrown on 429 so the adapter can wait as long as Jira asks. */
export class JiraRateLimitError extends Error {
  readonly statusCode = 429;
  constructor(readonly retryAfterSeconds: number) {
    super(`jira: rate limited, retry after ${retryAfterSeconds}s`);
    this.name = "JiraRateLimitError";
  }
}

/** The site URL as `https://host`, or null when it is not a plain https site address. */
export function normalizeSiteUrl(raw: string): string | null {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return `https://${url.host}`;
  } catch {
    return null;
  }
}

export interface JiraReader {
  myself(): Promise<JiraMyself>;
  search(jql: string, max?: number): Promise<JiraIssue[]>;
  comments(key: string, max?: number): Promise<JiraComment[]>;
}

const FIELDS = "summary,description,status,assignee,reporter,created,updated";

export class JiraClient implements JiraReader {
  private readonly auth: string;

  constructor(
    private readonly site: string,
    email: string,
    token: string,
  ) {
    this.auth = `Basic ${Buffer.from(`${email}:${token}`).toString("base64")}`;
  }

  private async get<T>(path: string): Promise<T> {
    const response = await fetch(`${this.site}${path}`, {
      headers: { Authorization: this.auth, Accept: "application/json" },
      signal: AbortSignal.timeout(20_000),
    });
    if (response.status === 401 || response.status === 403) {
      throw new AdapterNotConfiguredError("jira", "the site rejected the credentials");
    }
    if (response.status === 429) {
      const wait = Number(response.headers.get("retry-after"));
      throw new JiraRateLimitError(Number.isFinite(wait) && wait > 0 ? wait : 60);
    }
    if (!response.ok) {
      throw Object.assign(new Error(`jira: ${path.split("?")[0]} returned ${response.status}`), {
        statusCode: response.status,
      });
    }
    return (await response.json()) as T;
  }

  myself(): Promise<JiraMyself> {
    return this.get<JiraMyself>("/rest/api/3/myself");
  }

  /** Issues matching `jql`, newest first (verify: the JQL search endpoint). */
  async search(jql: string, max = 50): Promise<JiraIssue[]> {
    const query = new URLSearchParams({ jql, fields: FIELDS, maxResults: String(max) });
    const body = await this.get<{ issues?: JiraIssue[] }>(`/rest/api/3/search/jql?${query}`);
    return body.issues ?? [];
  }

  async comments(key: string, max = 20): Promise<JiraComment[]> {
    const query = new URLSearchParams({ orderBy: "-created", maxResults: String(max) });
    const body = await this.get<{ comments?: JiraComment[] }>(
      `/rest/api/3/issue/${encodeURIComponent(key)}/comment?${query}`,
    );
    return body.comments ?? [];
  }
}
