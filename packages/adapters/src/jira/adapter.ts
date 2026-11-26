/**
 * Jira adapter: tickets that are waiting on me. Spec: .kiro/specs/jira-adapter.
 *
 * Read-only: `canSend` is false on purpose. Phase 1 only brings tickets in, so a
 * vague ticket becomes a signal that can be linked to a goal. Posting a comment is
 * a later phase behind its own switch and the send gates.
 *
 * One instance per configured site and token. Each poll looks back over a short
 * relative window (JQL reads absolute dates in the user's time zone, so a relative
 * window avoids guessing it); the first poll looks back seven days. A repeat is
 * harmless: ids are stable and the pipeline dedupes.
 *
 * A rejected credential makes the adapter idle for good ("not configured"); a rate
 * limit waits as long as Jira asks. Neither affects other adapters.
 */

import type { Adapter, AdapterStatus, NewSignal } from "@mind/core";
import {
  accountCredential,
  adapterIdForAccount,
  credentialAccounts,
  credentialString,
  logger,
} from "@mind/core";
import { isNotConfigured } from "../errors.js";
import { Poller } from "../poller.js";
import type { JiraReader } from "./client.js";
import { JiraClient, JiraRateLimitError, normalizeSiteUrl } from "./client.js";
import { assignedSignal, commentSignal, type JiraIssue, reporterUpdateSignal } from "./mapper.js";

const DEFAULT_POLL_MS = 5 * 60 * 1000;
const FIRST_WINDOW = "-7d";
/** Most tickets whose comments are read in one poll. */
const MAX_COMMENT_TICKETS = 20;

export interface JiraConfig {
  site: string | undefined;
  email: string | undefined;
  token: string | undefined;
}

function pollInterval(): number {
  const raw = Number(process.env["MIND_JIRA_POLL_MS"]);
  return Number.isFinite(raw) && raw >= 60_000 ? raw : DEFAULT_POLL_MS;
}

function envConfig(): JiraConfig {
  return {
    site: credentialString("jira", "site", "JIRA_SITE_URL"),
    email: credentialString("jira", "email", "JIRA_EMAIL"),
    token: credentialString("jira", "token", "JIRA_API_TOKEN"),
  };
}

export class JiraAdapter implements Adapter {
  readonly id: string;
  readonly account: string;
  readonly capabilities = { canSend: false, canStream: false };
  private readonly poller: Poller;
  private readonly emitted = new Set<string>();
  private self: { accountId: string; displayName: string } | null = null;
  private first = true;
  private pausedUntil = 0;
  private idle = false;

  constructor(
    private readonly config: JiraConfig = envConfig(),
    private readonly pollMs = pollInterval(),
    account = "default",
    private readonly makeReader: (site: string, email: string, token: string) => JiraReader = (
      site,
      email,
      token,
    ) => new JiraClient(site, email, token),
  ) {
    this.account = account;
    this.id = adapterIdForAccount("jira", account);
    this.poller = new Poller({ adapter: this.id, account, pollMs });
  }

  /** One adapter per configured account; one idle adapter if none. */
  static allFromConfig(): JiraAdapter[] {
    const accounts = credentialAccounts("jira")
      .map((account) => ({
        label: account.label,
        config: {
          site: accountCredential(account, "site", "JIRA_SITE_URL"),
          email: accountCredential(account, "email", "JIRA_EMAIL"),
          token: accountCredential(account, "token", "JIRA_API_TOKEN"),
        },
      }))
      .filter((a) => a.config.token !== undefined);
    if (accounts.length === 0) return [new JiraAdapter()];
    return accounts.map((a) => new JiraAdapter(a.config, pollInterval(), a.label));
  }

  /** One pass over the three queries. Exported through `start`; separate so a test can drive it. */
  async poll(sink: (signal: NewSignal) => void, reader: JiraReader, site: string): Promise<void> {
    if (Date.now() < this.pausedUntil) {
      this.poller.skipped();
      return;
    }
    const window = this.first
      ? FIRST_WINDOW
      : `-${Math.max(10, Math.ceil((this.pollMs * 2) / 60_000))}m`;
    try {
      this.self ??= await reader.myself();
      const self = this.self.displayName;
      const emit = (signal: NewSignal): void => {
        if (this.emitted.has(signal.externalId)) return;
        this.emitted.add(signal.externalId);
        sink(signal);
      };

      const assigned = await reader.search(
        `assignee = currentUser() AND resolution = Unresolved AND updated >= ${window} ORDER BY updated DESC`,
      );
      for (const issue of assigned) emit(assignedSignal(issue, site, self, this.account));

      const involved: JiraIssue[] = await reader.search(
        `(reporter = currentUser() OR assignee = currentUser()) AND updated >= ${window} ORDER BY updated DESC`,
      );
      for (const issue of involved.slice(0, MAX_COMMENT_TICKETS)) {
        for (const comment of await reader.comments(issue.key)) {
          if (comment.author?.accountId === this.self.accountId) continue;
          if (comment.created && Date.parse(comment.created) < this.since(window)) continue;
          emit(commentSignal(issue, comment, site, self, this.account));
        }
      }

      const reported = await reader.search(
        `reporter = currentUser() AND updated >= ${window} ORDER BY updated DESC`,
      );
      for (const issue of reported) emit(reporterUpdateSignal(issue, site, self, this.account));
      this.first = false;
      this.poller.ok();
    } catch (err) {
      this.poller.fail(err);
      if (isNotConfigured(err)) {
        logger.warn(
          { adapter: this.id, account: this.account },
          "jira: credentials rejected, adapter idle",
        );
        this.idle = true;
        await this.stop();
        return;
      }
      if (err instanceof JiraRateLimitError) {
        this.pausedUntil = Date.now() + err.retryAfterSeconds * 1000;
        logger.warn(
          { adapter: this.id, account: this.account, retryAfterSeconds: err.retryAfterSeconds },
          "jira: rate limited, waiting",
        );
        return;
      }
      // The poller logs one line per backoff window; the error text is not kept.
    }
  }

  /** Epoch milliseconds a relative window like `-7d` or `-20m` reaches back to. */
  private since(window: string): number {
    const m = /^-(\d+)([dm])$/.exec(window);
    const n = Number(m?.[1] ?? 0);
    return Date.now() - n * (m?.[2] === "d" ? 86_400_000 : 60_000);
  }

  get isIdle(): boolean {
    return this.idle;
  }

  async start(sink: (signal: NewSignal) => void): Promise<void> {
    const { site: rawSite, email, token } = this.config;
    if (!rawSite || !email || !token) {
      logger.info(
        { adapter: this.id, account: this.account },
        "jira: not configured, adapter idle (set jira.site, jira.email and jira.token in credentials.yml)",
      );
      this.poller.idle("site, email or token is missing");
      return;
    }
    const site = normalizeSiteUrl(rawSite);
    if (!site) {
      logger.warn(
        { adapter: this.id, account: this.account },
        "jira: the site must be an https address, adapter idle",
      );
      this.poller.idle("the site is not an https address");
      return;
    }
    const reader = this.makeReader(site, email, token);
    this.idle = false;
    await this.poller.start(() => this.poll(sink, reader, site));
    logger.info({ adapter: this.id, account: this.account }, "jira adapter started");
  }

  async stop(): Promise<void> {
    this.poller.stop();
  }

  describe(): AdapterStatus {
    return this.poller.describe();
  }
}
