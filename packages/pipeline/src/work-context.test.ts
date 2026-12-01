import { describe, expect, it } from "vitest";
import { extractWorkContext, workContextKeys } from "./work-context.js";

const GITHUB_NOTIFICATION = {
  subject: "[acme/widgets] Build failed: Deploy",
  body: `Hi,

The build for acme/widgets has failed.

Workflow: Deploy
Branch: release-2026.11
Run: https://github.com/acme/widgets/actions/runs/123456789
Compare: https://github.com/acme/widgets/pull/42

View the full report: https://github.com/acme/widgets/actions/runs/123456789/job/987

— GitHub Actions`,
};

const CIRCLECI_NOTICE = {
  subject: "[CircleCI] Build failed for acme/widgets",
  body: `CircleCI

A build failed on acme/widgets.

Project: https://app.circleci.com/pipelines/github/acme/widgets/812
Branch: fix/login-redirect
Workflow: build-and-test
Status: failed

View build: https://circleci.com/gh/acme/widgets/812`,
};

const GITHUB_ACTIONS_TEXT = {
  subject: "acme/widgets: CI workflow run failed on main",
  body: `The "CI" workflow run has failed.

Repository: https://github.com/acme/widgets
Workflow run: https://github.com/acme/widgets/actions/runs/555
Branch: main
Workflow file: .github/workflows/ci.yml`,
};

describe("extractWorkContext", () => {
  it("extracts repo, branch, workflow, and PR from a GitHub notification", () => {
    const ctx = extractWorkContext(GITHUB_NOTIFICATION.subject, GITHUB_NOTIFICATION.body);
    expect(ctx).toEqual({
      repo: "acme/widgets",
      branch: "release-2026.11",
      pr: 42,
      issue: null,
      workflow: "Deploy",
    });
    expect(workContextKeys(ctx!)).toEqual(["pr:acme/widgets#42"]);
  });

  it("extracts repo and branch from a CircleCI notice", () => {
    const ctx = extractWorkContext(CIRCLECI_NOTICE.subject, CIRCLECI_NOTICE.body);
    expect(ctx).toEqual({
      repo: "acme/widgets",
      branch: "fix/login-redirect",
      pr: null,
      issue: null,
      workflow: "build-and-test",
    });
    expect(workContextKeys(ctx!)).toEqual([]);
  });

  it("extracts repo, workflow, and branch from GitHub Actions-flavoured text", () => {
    const ctx = extractWorkContext(GITHUB_ACTIONS_TEXT.subject, GITHUB_ACTIONS_TEXT.body);
    expect(ctx?.repo).toBe("acme/widgets");
    expect(ctx?.workflow).toBe("CI");
    expect(ctx?.branch).toBe("main");
  });

  it("reads an issue number as an issue key, not a PR", () => {
    const ctx = extractWorkContext(
      "[acme/widgets] Re: login bug",
      "https://github.com/acme/widgets/issues/17 — still broken on https://github.com/acme/widgets/pull/9",
    );
    expect(ctx?.issue).toBe(17);
    expect(ctx?.pr).toBe(9);
    expect(workContextKeys(ctx!)).toEqual(["pr:acme/widgets#9", "issue:acme/widgets#17"]);
  });

  it("returns null for a newsletter with no repo", () => {
    expect(
      extractWorkContext(
        "This week in tech",
        "Top stories: AI funding rounds, chip launches, and analysis of the latest releases.",
      ),
    ).toBeNull();
  });

  it("returns null for personal mail even when it mentions github.com socially", () => {
    const ctx = extractWorkContext(
      "Lunch on Friday?",
      "Hey, are you free Friday? Also check out my photos at flickr.com/me/shots if you're bored.",
    );
    expect(ctx).toBeNull();
  });

  it("drops repo-like strings that fail the owner/repo grammar", () => {
    // ".hidden/repo" cannot start a path segment; "a//b" is not a slug.
    expect(
      extractWorkContext("Build failed", "see https://github.com/.hidden/widgets for details"),
    ).toBeNull();
    expect(
      extractWorkContext("Build failed", "logs at https://ci.example.com/acme//widgets run 4"),
    ).toBeNull();
  });

  it("does not treat a bare owner/repo in non-CI mail as work context", () => {
    expect(
      extractWorkContext("Recipe swap", "I used the acme/widgets recipe from grandma's book."),
    ).toBeNull();
  });

  it("accepts a bare owner/repo token when the message is CI traffic", () => {
    const ctx = extractWorkContext(
      "CI failure",
      "workflow run failed for acme/widgets on branch hotfix-1 — see run 77",
    );
    expect(ctx?.repo).toBe("acme/widgets");
    expect(ctx?.branch).toBe("hotfix-1");
  });

  it("is total: never throws on empty or odd input", () => {
    expect(extractWorkContext(null, null)).toBeNull();
    expect(extractWorkContext("", "")).toBeNull();
    expect(extractWorkContext("[", "/")).toBeNull();
  });
});
