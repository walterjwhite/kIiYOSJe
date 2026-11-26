/**
 * GitHub REST client — just the calls this adapter needs.
 *
 * Auth is a fine-grained PAT with read access to metadata and pull requests.
 * Token comes from the `github:` section of credentials.yml, or GITHUB_TOKEN.
 */

export interface GitHubPullRequest {
  number: number;
  title: string;
  body: string | null;
  html_url: string;
  state: string;
  draft?: boolean | undefined;
  created_at: string;
  updated_at: string;
  /** https://api.github.com/repos/<owner>/<name> */
  repository_url: string;
  user: { login: string } | null;
  labels: Array<{ name: string }>;
}

interface SearchResponse {
  total_count: number;
  items: GitHubPullRequest[];
}

export class GitHubClient {
  constructor(
    private readonly token: string,
    private readonly baseUrl = "https://api.github.com",
  ) {}

  private async request<T>(path: string): Promise<T> {
    const response = await fetch(`${this.baseUrl}${path}`, {
      headers: {
        Authorization: `Bearer ${this.token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "mind-attention-manager",
      },
      signal: AbortSignal.timeout(20_000),
    });

    if (!response.ok) {
      // The status and any Retry-After travel with the error so the adapter can back off.
      const limited =
        response.status === 429 ||
        (response.status === 403 && response.headers?.get("x-ratelimit-remaining") === "0");
      const wait = Number(response.headers?.get("retry-after"));
      throw Object.assign(new Error(`github: ${path} returned ${response.status}`), {
        statusCode: limited ? 429 : response.status,
        ...(Number.isFinite(wait) && wait > 0 ? { retryAfterSeconds: wait } : {}),
      });
    }
    return (await response.json()) as T;
  }

  /**
   * A pull request's or issue's state: `merged`, `closed`, `open`, or `unknown`
   * when the token cannot read it (404, 401, or a non-rate-limit 403). A rate
   * limit (429, or 403 with no requests left) throws with `statusCode` and
   * `retryAfterSeconds`, so the caller stops instead of hammering. Reads only.
   */
  async itemState(
    kind: "pr" | "issue",
    repo: string,
    number: number,
  ): Promise<"open" | "closed" | "merged" | "unknown"> {
    const path = `/repos/${repo}/${kind === "pr" ? "pulls" : "issues"}/${number}`;
    const response = await fetch(`${this.baseUrl}${path}`, {
      headers: {
        Authorization: `Bearer ${this.token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "mind-attention-manager",
      },
      signal: AbortSignal.timeout(20_000),
    });
    const limited =
      response.status === 429 ||
      (response.status === 403 && response.headers.get("x-ratelimit-remaining") === "0");
    if (limited) {
      const wait = Number(response.headers.get("retry-after"));
      throw Object.assign(new Error(`github: rate limited on ${kind} state`), {
        statusCode: response.status,
        retryAfterSeconds: Number.isFinite(wait) && wait > 0 ? wait : 60,
      });
    }
    if (!response.ok) return "unknown";
    const body = (await response.json()) as { state?: unknown; merged_at?: unknown };
    if (kind === "pr" && typeof body.merged_at === "string" && body.merged_at !== "")
      return "merged";
    if (body.state === "closed") return "closed";
    if (body.state === "open") return "open";
    return "unknown";
  }

  /** Search needs a literal login — unlike some REST endpoints, `@me` is not accepted. */
  whoami(): Promise<{ login: string }> {
    return this.request<{ login: string }>("/user");
  }

  searchPullRequests(query: string, perPage = 30): Promise<GitHubPullRequest[]> {
    const q = encodeURIComponent(query);
    return this.request<SearchResponse>(
      `/search/issues?q=${q}&per_page=${perPage}&sort=updated&order=desc`,
    ).then((response) => response.items ?? []);
  }
}
