/**
 * GitHub adapter — pull requests that are actually waiting on me.
 *
 * Read-only: GitHub is where the work happens, so `canSend` is false on
 * purpose and replies to reviewers stay in the browser. What this source adds
 * is the thing a mail-only tool cannot see — a review request is a decision
 * with a deadline, and a stalled PR is an attention cost nobody bills you for.
 *
 * One instance per configured token/account: a work and a personal GitHub
 * login can both be in the ledger without one hiding the other.
 *
 * Polls three searches per tick. Search needs a literal login, so the adapter
 * resolves `/user` once and substitutes it for @me.
 */

import {
  accountCredential,
  adapterIdForAccount,
  credentialAccounts,
  credentialString,
} from "@mind/core";
import { logger } from "@mind/core";
import type { Adapter, GitHubItemState, NewSignal } from "@mind/core";
import { isNotConfigured } from "../errors.js";
import { GitHubClient } from "./client.js";
import type { PullRequestReason } from "./mapper.js";
import { externalIdFor, repoFromApiUrl, toSignal } from "./mapper.js";

const DEFAULT_POLL_MS = 5 * 60 * 1000;

export function githubQueries(login: string): Array<{ query: string; reason: PullRequestReason }> {
  return [
    { query: `is:pr is:open review-requested:${login}`, reason: "review_requested" },
    { query: `is:pr is:open assignee:${login}`, reason: "assigned" },
    {
      query: `is:pr is:open author:${login} review:changes_requested`,
      reason: "changes_requested",
    },
  ];
}

function configuredToken(): string | undefined {
  return (
    credentialString("github", "token", "GITHUB_TOKEN") ??
    credentialString("github", "token", "MIND_GITHUB_TOKEN")
  );
}

export class GitHubAdapter implements Adapter {
  readonly id: string;
  readonly account: string;
  readonly capabilities = { canSend: false, canStream: false };
  private readonly token: string | undefined;
  private readonly pollMs: number;
  private timer: NodeJS.Timeout | undefined;
  private readonly emitted = new Set<string>();
  private login: string | null = null;

  private readonly baseUrl: string | undefined;

  constructor(
    token: string | undefined = configuredToken(),
    pollMs = pollInterval(),
    account = "default",
    baseUrl?: string,
  ) {
    this.account = account;
    this.id = adapterIdForAccount("github", account);
    this.token = token;
    this.pollMs = pollMs;
    this.baseUrl = baseUrl;
  }

  /**
   * States of pull requests and issues by key (`pr:owner/repo#1`,
   * `issue:owner/repo#2`), for the pr-resolution rule. Reads only. A key that
   * does not parse, or that this token cannot read, is `unknown`. After a rate
   * limit the rest of the keys are `unknown` for this pass.
   */
  async githubStates(keys: readonly string[]): Promise<Map<string, GitHubItemState>> {
    const out = new Map<string, GitHubItemState>(keys.map((k) => [k, "unknown"]));
    if (!this.token) return out;
    const client = new GitHubClient(this.token, this.baseUrl);
    for (const key of keys) {
      const m =
        /^(pr|issue):([A-Za-z0-9_-][A-Za-z0-9_.-]*\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)#([1-9][0-9]*)$/.exec(
          key,
        );
      if (!m?.[1] || !m[2] || !m[3]) continue;
      try {
        out.set(key, await client.itemState(m[1] as "pr" | "issue", m[2], Number(m[3])));
      } catch (err) {
        logger.warn(
          { adapter: this.id, account: this.account, err: String(err) },
          "github: state check stopped",
        );
        break;
      }
    }
    return out;
  }

  /** One adapter per configured GitHub account; one idle adapter if none. */
  static allFromConfig(): GitHubAdapter[] {
    const accounts = credentialAccounts("github")
      .map((account) => ({
        label: account.label,
        token: accountCredential(account, "token", "GITHUB_TOKEN"),
      }))
      .filter((account): account is { label: string; token: string } => Boolean(account.token));

    if (accounts.length === 0) return [new GitHubAdapter()];
    return accounts.map(
      (account) => new GitHubAdapter(account.token, pollInterval(), account.label),
    );
  }

  async start(sink: (signal: NewSignal) => void): Promise<void> {
    if (!this.token) {
      logger.info(
        { adapter: this.id, account: this.account },
        "github: no token, adapter idle (set github.token in credentials.yml)",
      );
      return;
    }

    const client = new GitHubClient(this.token);

    const poll = async (): Promise<void> => {
      try {
        this.login ??= (await client.whoami()).login;
        for (const { query, reason } of githubQueries(this.login)) {
          for (const pr of await client.searchPullRequests(query)) {
            const externalId = externalIdFor(pr, repoFromApiUrl(pr.repository_url), reason);
            if (this.emitted.has(externalId)) continue;
            this.emitted.add(externalId);
            sink(toSignal(pr, reason, this.login, this.account));
          }
        }
      } catch (err) {
        if (isNotConfigured(err)) return;
        logger.warn(
          { adapter: this.id, account: this.account, err: String(err) },
          "github: poll failed",
        );
      }
    };

    await poll();
    this.timer = setInterval(() => void poll(), this.pollMs);
    logger.info(
      { adapter: this.id, account: this.account, login: this.login },
      "github adapter started",
    );
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }
}

function pollInterval(): number {
  const raw = Number(process.env["MIND_GITHUB_POLL_MS"]);
  return Number.isFinite(raw) && raw >= 60_000 ? raw : DEFAULT_POLL_MS;
}
