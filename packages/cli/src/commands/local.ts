/** Commands that touch the database file directly; no server required. */

import { existsSync, statSync } from "node:fs";
import {
  accountCredential,
  aiConfigured,
  aiProvider,
  credentialAccounts,
  credentialString,
  dbPath,
  deleteOrphanThoughts,
  exportBundle,
  findOrphanThoughts,
  getRawDb,
  insecureSecretFiles,
  isPaused,
  listSnapshots,
  loadCredentials,
  openDb,
  operatorAddresses,
  pause,
  purge,
  purgePlan,
  restore,
  resume,
  SERVER_HOST,
  SERVER_PORT,
  serverBindHost,
  snapshot,
  tokenPath,
} from "@mind/core";
import { api, print } from "../client.js";

export function pauseSends(): void {
  pause();
  console.log("sends paused — proposals stay, nothing is written");
}

export function resumeSends(): void {
  resume();
  console.log("sends resumed (direction and adapter gates still apply)");
}

export async function takeSnapshot(label?: string): Promise<void> {
  console.log(`snapshot written: ${await snapshot(label)}`);
}

export function snapshots(): void {
  print(listSnapshots());
}

export async function restoreSnapshot(label: string): Promise<void> {
  if (!label) throw new Error("usage: mind restore <label>");
  print(await restore(label));
}

/**
 * One command to answer "can I start live testing today, and what is missing".
 * Read-only: it never creates credentials and never sends anything.
 */
export async function doctor(): Promise<void> {
  const checks: Array<{ label: string; ok: boolean; detail: string }> = [];
  const check = (label: string, ok: boolean, detail: string): void => {
    checks.push({ label, ok, detail });
  };

  const token = tokenPath();
  check(
    "api token",
    existsSync(token),
    existsSync(token) ? token : "missing — run `mind start` once",
  );

  const exposed = insecureSecretFiles();
  check(
    "secret file permissions",
    exposed.length === 0,
    exposed.length === 0
      ? "token, credentials.yml, ai.yml readable by you only"
      : `readable by others, the server will not start: chmod 600 ${exposed.map((f) => f.path).join(" ")}`,
  );

  const database = dbPath();
  const dbExists = existsSync(database);
  check(
    "database",
    dbExists,
    dbExists
      ? `${database} (${(statSync(database).size / 1024).toFixed(0)} KiB)`
      : `missing — run \`mind start\` once (${database})`,
  );

  const provider = aiProvider();
  const configured = aiConfigured();
  check("model provider", configured, `${provider}${configured ? "" : " — no API key configured"}`);

  const googleAccounts = credentialAccounts("google").filter(
    (account) =>
      accountCredential(account, "refreshToken", "MIND_GOOGLE_REFRESH_TOKEN") !== undefined,
  );
  const googleCount =
    googleAccounts.length > 0
      ? googleAccounts.length
      : credentialString("google", "refreshToken", "MIND_GOOGLE_REFRESH_TOKEN")
        ? 1
        : 0;
  const google = googleCount > 0;
  check(
    "gmail",
    google,
    google
      ? `${googleCount} google account${googleCount === 1 ? "" : "s"}`
      : "no google.refreshToken or google.accounts — see LIVE.md §2",
  );

  const ics = credentialString("calendar", "icsUrl", "MIND_CALENDAR_ICS_URL");
  const listedCalendars = loadCredentials()["calendar"]?.["sources"];
  const calendarCount = Array.isArray(listedCalendars)
    ? listedCalendars.filter(
        (entry) => typeof entry === "string" || (entry !== null && typeof entry === "object"),
      ).length
    : 0;
  check(
    "calendar",
    Boolean(google || ics || calendarCount > 0),
    calendarCount > 0
      ? `${calendarCount} calendar source${calendarCount === 1 ? "" : "s"}`
      : google
        ? `${googleCount} google account${googleCount === 1 ? "" : "s"}`
        : ics
          ? "iCal feed configured"
          : "needs google.accounts or calendar.sources — LIVE.md §3",
  );

  const githubAccounts = credentialAccounts("github").filter(
    (account) => accountCredential(account, "token", "GITHUB_TOKEN") !== undefined,
  );
  const githubCount =
    githubAccounts.length > 0
      ? githubAccounts.length
      : (credentialString("github", "token", "GITHUB_TOKEN") ??
          credentialString("github", "token", "MIND_GITHUB_TOKEN"))
        ? 1
        : 0;
  check(
    "github pull requests",
    githubCount > 0,
    githubCount > 0
      ? `${githubCount} token${githubCount === 1 ? "" : "s"}`
      : "no github.token or github.accounts — see LIVE.md §4",
  );

  const smsAccounts = credentialAccounts("gmessages").filter(
    (account) =>
      accountCredential(account, "accessToken", "MIND_GMESSAGES_ACCESS_TOKEN") !== undefined,
  );
  const matrixToken =
    smsAccounts.length > 0
      ? "configured"
      : credentialString("gmessages", "accessToken", "MIND_GMESSAGES_ACCESS_TOKEN");
  const homeserver = credentialString(
    "gmessages",
    "homeserverUrl",
    "MIND_GMESSAGES_HOMESERVER_URL",
  );
  check(
    "sms (google messages bridge)",
    Boolean(matrixToken),
    matrixToken
      ? smsAccounts.length > 0
        ? `${smsAccounts.length} bridge account${smsAccounts.length === 1 ? "" : "s"}, homeserver ${homeserver ?? "http://localhost:8008"}`
        : `homeserver ${homeserver ?? "http://localhost:8008"}`
      : "no gmessages.accessToken — see LIVE.md §5",
  );

  const addresses = operatorAddresses();
  check(
    "operator addresses",
    addresses.length > 0,
    addresses.length > 0
      ? addresses.join(", ")
      : "no operator.addresses — reply tracking can't tell my messages from theirs",
  );

  check(
    "sends",
    !isPaused(),
    isPaused()
      ? "PAUSED — `mind resume` when ready"
      : "not paused; MIND_SEND_ENABLED still gates autonomous sends",
  );

  let serverDetail = "reachable";
  try {
    await api("/health");
  } catch {
    serverDetail = "unreachable — start it with `npm run dev`";
  }
  check("server", serverDetail === "reachable", serverDetail);

  for (const entry of checks) {
    console.log(`${entry.ok ? "ok  " : "MISS"}  ${entry.label.padEnd(28)} ${entry.detail}`);
  }

  const missing = checks.filter((entry) => !entry.ok).length;
  console.log(
    `\n${checks.length - missing}/${checks.length} ready.` +
      (missing > 0
        ? ` ${missing} to fix before live testing.`
        : " Nothing is sent until you approve a draft."),
  );
}

/** The commands that read the database must not create an empty one by accident. */
function openExistingDb(): ReturnType<typeof openDb> {
  const path = dbPath();
  if (!existsSync(path)) {
    throw new Error(`no database at ${path}; start the server once, or set MIND_DB_PATH`);
  }
  return openDb();
}

/**
 * `mind orphans` lists the Thoughts the retry bug left behind (orphan-thoughts.ts), by day.
 * `mind orphans --delete` takes a snapshot first, then deletes them. Stop the server first:
 * the database is written directly.
 */
export async function orphans(args: readonly string[]): Promise<void> {
  const remove = args.includes("--delete");
  const db = openExistingDb();
  const found = findOrphanThoughts(db);
  print(found);
  if (found.count === 0) {
    console.log("no orphan Thoughts");
    return;
  }
  if (!remove) {
    console.log(
      `${found.count} Thoughts that nothing refers to. Stop the server, then run \`mind orphans --delete\` to remove them (a snapshot is taken first).`,
    );
    return;
  }
  if (await serverIsRunning()) {
    throw new Error(
      "the server is running; stop it first (Ctrl-C where `mind start` runs, or mind: Stop Server in the editor)",
    );
  }
  const path = await snapshot("before-orphan-cleanup");
  console.log(`snapshot written: ${path}`);
  console.log(`removed ${deleteOrphanThoughts(db)} orphan Thoughts`);
}

/** `mind export [file]`: every table as JSON, mode 600. Default file: mind-export-<date>.json here. */
export function exportData(args: readonly string[]): void {
  const out = args[0] ?? `mind-export-${new Date().toISOString().slice(0, 10)}.json`;
  openExistingDb();
  const result = exportBundle(getRawDb(), out);
  print(result.tables);
  console.log(`written: ${result.path} (mode 600). It holds your messages: keep it private.`);
}

/**
 * True unless the server's port refuses the connection. A slow answer or a timeout counts as
 * running: a busy server is still writing the database. The address is the one the server binds.
 */
async function serverIsRunning(): Promise<boolean> {
  const bound = serverBindHost();
  const host = bound === "0.0.0.0" || bound === "::" ? SERVER_HOST : bound;
  try {
    await fetch(`http://${host.includes(":") ? `[${host}]` : host}:${SERVER_PORT}/health`, {
      signal: AbortSignal.timeout(3_000),
    });
    return true;
  } catch (err) {
    const code = (err as { cause?: { code?: unknown } }).cause?.code;
    return code !== "ECONNREFUSED";
  }
}

/**
 * `mind purge` lists what it would delete. `--yes` deletes it: the database, the status file,
 * and caches. `--all` also deletes backups, snapshots, and the config directory (credentials,
 * Directions, settings). Refused while the server is running.
 */
export async function purgeData(args: readonly string[]): Promise<void> {
  const all = args.includes("--all");
  const plan = purgePlan({ all });
  if (plan.length === 0) {
    console.log("nothing to delete");
    return;
  }
  console.log(plan.join("\n"));
  if (!args.includes("--yes")) {
    console.log(
      `\n${plan.length} paths. Run \`mind purge --yes${all ? " --all" : ""}\` to delete them.`,
    );
    if (!all)
      console.log(
        "Backups and snapshots also hold message content; add --all to delete them and your config.",
      );
    return;
  }
  if (await serverIsRunning()) {
    throw new Error(
      "the server is running; stop it first (Ctrl-C where `mind start` runs, or mind: Stop Server in the editor)",
    );
  }
  purge(plan);
  console.log(`deleted ${plan.length} paths`);
}
