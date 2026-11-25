/**
 * Jira issue and comment to Signal mapping. Pure.
 *
 * A ticket reaches attention in three shapes, each its own signal because each
 * needs a different decision: it was assigned to you, someone commented on it,
 * or one you reported moved on. External ids are stable per (issue, reason,
 * trigger), so polling the same ticket twice never signals it twice.
 *
 * Ticket text is untrusted data. It is turned to plain text by `adfToText`, cut
 * to an excerpt, and carried in the body like any other message.
 */

import type { NewSignal } from "@mind/core";
import { adapterIdForAccount } from "@mind/core";
import { adfToText } from "./adf.js";

export type JiraReason = "assigned" | "commented" | "reporter_update";

export const REASON_LABEL: Record<JiraReason, string> = {
  assigned: "assigned to you",
  commented: "new comment",
  reporter_update: "your ticket was updated",
};

export interface JiraUser {
  accountId?: string | undefined;
  displayName?: string | undefined;
}

export interface JiraIssue {
  key: string;
  fields: {
    summary?: string | undefined;
    description?: unknown;
    status?: { name?: string | undefined } | undefined;
    assignee?: JiraUser | null | undefined;
    reporter?: JiraUser | null | undefined;
    created?: string | undefined;
    updated?: string | undefined;
  };
}

export interface JiraComment {
  id: string;
  author?: JiraUser | undefined;
  body?: unknown;
  created?: string | undefined;
}

const EXCERPT = 1200;

/** The site's host, which names the site in ids and threads. */
export function siteHost(siteUrl: string): string {
  try {
    return new URL(siteUrl).host;
  } catch {
    return siteUrl;
  }
}

const who = (u: JiraUser | null | undefined): string => u?.displayName?.trim() || "jira";

function base(
  issue: JiraIssue,
  site: string,
  account: string,
  externalId: string,
  reason: JiraReason,
  sender: string,
  text: string,
  at: string | undefined,
  self: string,
): NewSignal {
  const host = siteHost(site);
  const status = issue.fields.status?.name;
  const summary = issue.fields.summary ?? issue.key;
  return {
    adapter: adapterIdForAccount("jira", account),
    account,
    externalId,
    threadId: `${host}:${issue.key}`,
    sender,
    recipients: self ? [self] : [],
    kind: "ticket",
    subject: `${issue.key}: ${summary}`,
    body: [
      `Ticket: ${issue.key} ${summary}`,
      `URL: ${site.replace(/\/+$/, "")}/browse/${issue.key}`,
      `Reason: ${REASON_LABEL[reason]}`,
      ...(status ? [`Status: ${status}`] : []),
      `Reporter: ${who(issue.fields.reporter)}`,
      "",
      text.slice(0, EXCERPT),
    ].join("\n"),
    receivedAt: at && !Number.isNaN(Date.parse(at)) ? new Date(at) : new Date(0),
    urgencyHint: null,
  };
}

/** Assigned to the operator. One signal per issue, however often it is edited. */
export function assignedSignal(
  issue: JiraIssue,
  site: string,
  self: string,
  account = "default",
): NewSignal {
  return base(
    issue,
    site,
    account,
    `jira:${siteHost(site)}:${issue.key}:assigned`,
    "assigned",
    who(issue.fields.reporter),
    adfToText(issue.fields.description),
    issue.fields.updated ?? issue.fields.created,
    self,
  );
}

/** A comment by someone else. One signal per comment. */
export function commentSignal(
  issue: JiraIssue,
  comment: JiraComment,
  site: string,
  self: string,
  account = "default",
): NewSignal {
  return base(
    issue,
    site,
    account,
    `jira:${siteHost(site)}:${issue.key}:comment:${comment.id}`,
    "commented",
    who(comment.author),
    adfToText(comment.body),
    comment.created,
    self,
  );
}

/** A ticket the operator reported moved to a status. One signal per (ticket, status). */
export function reporterUpdateSignal(
  issue: JiraIssue,
  site: string,
  self: string,
  account = "default",
): NewSignal {
  const status = issue.fields.status?.name ?? "unknown";
  return base(
    issue,
    site,
    account,
    `jira:${siteHost(site)}:${issue.key}:status:${status}`,
    "reporter_update",
    "jira",
    adfToText(issue.fields.description),
    issue.fields.updated,
    self,
  );
}
