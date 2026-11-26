/**
 * Runs the shared adapter contract (contract.ts) over every built-in adapter and an
 * adapter pack. Credentials are synthetic; every request goes to the stubbed fetch.
 */

import { PackManifestSchema } from "@mind/core";
import { CalendarAdapter } from "../calendar/adapter.js";
import { GoogleCalendarClient } from "../calendar/google.js";
import { GitHubAdapter } from "../github/adapter.js";
import { GmailAdapter } from "../gmail/adapter.js";
import { GmailClient } from "../gmail/client.js";
import { GmessagesAdapter } from "../gmessages/adapter.js";
import { MatrixClient } from "../gmessages/protocol.js";
import { googleAccessToken } from "../google/auth.js";
import { JiraAdapter } from "../jira/adapter.js";
import { OutlookAdapter } from "../outlook/adapter.js";
import { outlookToken } from "../outlook/auth.js";
import { OutlookClient } from "../outlook/client.js";
import { GraphMailSource } from "../outlook/graph.js";
import { PackAdapter } from "../packs/adapter.js";
import { adapterContract, CONTRACT_POLL_MS, FAKE_TOKEN, respond } from "./contract.js";

const POLL = CONTRACT_POLL_MS;

const fakeGoogle = {
  clientId: "client-id.test",
  clientSecret: "client-secret-for-tests",
  refreshToken: FAKE_TOKEN,
};
const googleToken = (): Promise<string> => googleAccessToken(fakeGoogle);
const GOOGLE_TOKEN_URL = /^https:\/\/oauth2\.googleapis\.com\/token/;

adapterContract({
  name: "gmail",
  describes: true,
  tokenUrl: GOOGLE_TOKEN_URL,
  revoked: respond.invalidGrant,
  unconfigured: () => new GmailAdapter(undefined, POLL, "default", "me@mind.test"),
  configured: () =>
    new GmailAdapter(
      new GmailClient(googleToken, "https://gmail.test", "me@mind.test"),
      POLL,
      "default",
      "me@mind.test",
    ),
});

adapterContract({
  name: "calendar",
  describes: true,
  tokenUrl: GOOGLE_TOKEN_URL,
  revoked: respond.invalidGrant,
  unconfigured: () =>
    new CalendarAdapter(undefined, [{ kind: "google", calendarId: "primary" }], "primary", POLL),
  configured: () =>
    new CalendarAdapter(
      new GoogleCalendarClient(googleToken, "https://calendar.test"),
      [{ kind: "google", calendarId: "primary" }],
      "primary",
      POLL,
    ),
});

adapterContract({
  name: "outlook",
  describes: true,
  tokenUrl: /^https:\/\/login\.microsoftonline\.com\//,
  revoked: respond.invalidGrant,
  unconfigured: () => new OutlookAdapter(undefined, POLL),
  configured: () =>
    new OutlookAdapter(
      new GraphMailSource(
        new OutlookClient(
          () =>
            outlookToken({
              tenantId: "tenant.test",
              clientId: "client-id.test",
              clientSecret: "client-secret-for-tests",
              refreshToken: FAKE_TOKEN,
            }),
          undefined,
          "https://graph.test",
        ),
      ),
      POLL,
    ),
});

adapterContract({
  name: "gmessages",
  describes: true,
  // A homeserver answers a revoked access token with 401 M_UNKNOWN_TOKEN.
  revoked: () =>
    new Response(JSON.stringify({ errcode: "M_UNKNOWN_TOKEN", soft_logout: false }), {
      status: 401,
    }),
  unconfigured: () => new GmessagesAdapter(undefined, POLL),
  configured: () =>
    new GmessagesAdapter(MatrixClient.fromCredentials("https://matrix.test", FAKE_TOKEN), POLL),
});

adapterContract({
  name: "github",
  describes: true,
  revoked: () => new Response(JSON.stringify({ message: "Bad credentials" }), { status: 401 }),
  unconfigured: () => new GitHubAdapter(undefined, POLL),
  configured: () => new GitHubAdapter(FAKE_TOKEN, POLL, "default", "https://github.test"),
});

adapterContract({
  name: "jira",
  describes: true,
  unconfigured: () =>
    new JiraAdapter({ site: undefined, email: undefined, token: undefined }, POLL),
  configured: () =>
    new JiraAdapter({ site: "https://jira.test", email: "me@mind.test", token: FAKE_TOKEN }, POLL),
});

// An adapter pack talks to its own process, not HTTP, so only the cases that do not
// need a provider apply: missing credentials, stop(), and send() with canSend.
const packManifest = PackManifestSchema.parse({
  id: "contract-pack",
  name: "Contract pack",
  version: "1.0.0",
  publisher: "mind tests",
  protocol: 1,
  runtime: "node",
  entry: "index.mjs",
  credentials: { section: "contract-pack", keys: ["apiKey"] },
  reads: "Nothing: the contract never starts its process.",
  canSend: true,
  license: "BSD-3-Clause",
});

adapterContract({
  name: "adapter pack",
  describes: true,
  unconfigured: () =>
    new PackAdapter(packManifest, "/nonexistent/contract-pack", {
      credentials: () => null,
      settings: () => ({}),
      record: () => {},
    }),
});
