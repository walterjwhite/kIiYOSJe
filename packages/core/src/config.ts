/**
 * Runtime configuration: file paths, env reads, defaults.
 * No side effects on import — call functions when needed.
 */

import { existsSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { readYamlFile, writeYamlFile } from "./yaml-file.js";

/** Repo name, so each tree's data stays apart in ~/.data/<repo>/mind. */
const REPO_NAME = "kIiYOSJe";

export function dataDir(): string {
  return process.env["MIND_DATA_DIR"] ?? join(homedir(), ".data", REPO_NAME, "mind");
}

export function configDir(): string {
  return process.env["MIND_CONFIG_DIR"] ?? join(homedir(), ".config", REPO_NAME, "mind");
}

/**
 * Where the operator's learnings (`*.md`) are read from. Like directions/, this
 * is a plain directory in the repo so it can be edited and committed.
 */
export function learningsDir(): string {
  return (
    process.env["MIND_LEARNINGS_DIR"] ?? join(import.meta.dirname, "..", "..", "..", "learnings")
  );
}

export function dbPath(): string {
  return process.env["MIND_DB_PATH"] ?? join(dataDir(), "mind.db");
}

export function tokenPath(): string {
  return join(configDir(), "token");
}

export function logPath(): string {
  return join(dataDir(), "mind.log");
}

export function backupDir(): string {
  return join(dataDir(), "backups");
}

/** Named development snapshots, kept until deleted (unlike the backups). */
export function snapshotDir(): string {
  return join(dataDir(), "snapshots");
}

/**
 * The ai.yml the model config is read from and written to. `MIND_AI_CONFIG`
 * names a different file — the same kind of override as MIND_DB_PATH or
 * MIND_DIRECTIONS_DIR — which is how the demo points at its own ai.yml
 * without touching the operator's. Unset, it is <config dir>/ai.yml.
 */
export function aiConfigPath(): string {
  return process.env["MIND_AI_CONFIG"] ?? join(configDir(), "ai.yml");
}

export function statusPath(): string {
  return join(dataDir(), "status.json");
}

export function pausedFlagPath(): string {
  return join(configDir(), "paused");
}

/**
 * Where the nightly Activity files live: `<dir>/<yyyy>/<mm>.<Month>/<monday-day>`.
 * These are notes the operator reads and edits, not database state, so they sit
 * outside dataDir() — `~/.data/mind/activity` by default.
 */
export function activityDir(): string {
  return process.env["MIND_ACTIVITY_DIR"] ?? join(homedir(), ".data", "mind", "activity");
}

/** Create data and config directories if they do not exist. */
export function ensureDirs(): void {
  mkdirSync(dataDir(), { recursive: true, mode: 0o700 });
  mkdirSync(configDir(), { recursive: true, mode: 0o700 });
  mkdirSync(backupDir(), { recursive: true, mode: 0o700 });
  mkdirSync(snapshotDir(), { recursive: true, mode: 0o700 });
}

/** Retention window in days (default 30). */
export function retentionDays(): number {
  const v = process.env["MIND_RETENTION_DAYS"];
  return v ? parseInt(v, 10) : 30;
}

/** True when the operator has engaged the kill switch (`mind pause`). */
export function isPaused(): boolean {
  return existsSync(pausedFlagPath());
}

export function sendingSettingsPath(): string {
  return join(configDir(), "sending.yml");
}

/** An environment switch: true or false when set to "true" or "false", else null (not set). */
export function envSwitch(name: string): boolean | null {
  const v = process.env[name];
  return v === "true" ? true : v === "false" ? false : null;
}

/**
 * One switch from `sending.yml` (sending-settings.ts). Read directly here so
 * the gates do not import the settings module. Missing, unreadable, or not a
 * boolean is off.
 */
function storedSwitch(field: "sendEnabled" | "mailboxWriteEnabled" | "acknowledgeTrash"): boolean {
  const raw = readYamlFile(sendingSettingsPath());
  return (
    typeof raw === "object" && raw !== null && (raw as Record<string, unknown>)[field] === true
  );
}

/**
 * Global send switch for automatic sends (`autonomy: send`). Default off.
 * `MIND_SEND_ENABLED` decides when it is "true" or "false"; otherwise the
 * Settings switch does. The pause flag always stops it.
 */
export function globalSendEnabled(): boolean {
  if (isPaused()) return false;
  return sendSwitchOn();
}

/** The Sending switch alone, without the pause flag: `MIND_SEND_ENABLED` when set, else Settings. */
export function sendSwitchOn(): boolean {
  return envSwitch("MIND_SEND_ENABLED") ?? storedSwitch("sendEnabled");
}

/**
 * Whether mind may move mail to Trash. Default off. `MIND_MAILBOX_WRITE_ENABLED`
 * decides when set; otherwise the Settings switch. The pause flag always stops it.
 */
export function mailboxWriteEnabled(): boolean {
  if (isPaused()) return false;
  return envSwitch("MIND_MAILBOX_WRITE_ENABLED") ?? storedSwitch("mailboxWriteEnabled");
}

/**
 * Whether the operator's Acknowledge on a mail signal also moves the email to
 * Trash (ux-improvements spec). Default off. `MIND_ACK_TRASH_ENABLED`
 * decides when set; otherwise the Settings switch. The pause flag always stops it.
 */
export function acknowledgeTrashEnabled(): boolean {
  if (isPaused()) return false;
  return envSwitch("MIND_ACK_TRASH_ENABLED") ?? storedSwitch("acknowledgeTrash");
}

/** Create the paused flag file. Sends are blocked while this file exists. */
export function pause(): void {
  ensureDirs();
  writeFileSync(pausedFlagPath(), "", { mode: 0o600 });
}

/** Remove the paused flag file. Ignores ENOENT. */
export function resume(): void {
  try {
    unlinkSync(pausedFlagPath());
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
}

// ── Model provider config ────────────────────────────────────────────────────

/**
 * Which provider to use for classification and drafting.
 *
 * Config lives at ~/.config/kIiYOSJe/mind/ai.yml (mode 600), read fresh on every
 * call — no server restart needed to switch providers or models. `MIND_AI_CONFIG`
 * points at a different file instead (the demo uses its own). This file
 * is what the VS Code extension's "mind: Configure AI Provider" command
 * writes to, so toggling providers from the editor takes effect immediately
 * on the next signal.
 *
 *   {
 *     "provider": "ollama" | "openai" | "anthropic" | "google"
 *               | "openai-compatible" | "copilot" | "groq" | "cerebras"
 *               | "deepseek" | "kiro" | "copilot-cli",
 *     "classifyModel": "qwen2.5:3b-instruct",
 *     "draftModel": "qwen2.5:3b-instruct",
 *     "baseURL": "http://localhost:11434/v1",   // only meaningful for ollama
 *     "apiKey": "sk-..."                         // only meaningful for cloud providers
 *   }
 *
 * Every field is optional and falls back, in order, to the matching
 * MIND_AI_PROVIDER / MIND_CLASSIFY_MODEL / MIND_DRAFT_MODEL / MIND_AI_BASE_URL
 * environment variable, then to a built-in default. ollama requires no API
 * key — it runs entirely on your machine against a local Ollama server, so
 * the default configuration costs nothing and sends nothing off the device.
 *
 * Cloud provider API keys resolve the same way they always have:
 *   openai     →  OPENAI_API_KEY
 *   anthropic  →  ANTHROPIC_API_KEY
 *   google     →  GOOGLE_GENERATIVE_AI_API_KEY
 *   copilot    →  GITHUB_COPILOT_TOKEN
 *   groq       →  GROQ_API_KEY
 *   cerebras   →  CEREBRAS_API_KEY
 *   deepseek   →  DEEPSEEK_API_KEY
 *
 * Groq, Cerebras, and DeepSeek are OpenAI-compatible endpoints with a fixed
 * base URL, so they use the same transport as `openai-compatible`.
 *
 * `kiro` and `copilot-cli` are not HTTP providers: the model transport drives
 * them over ACP (`kiro-cli acp`, `copilot --acp`).
 */
export type AiProvider =
  | "ollama"
  | "openai"
  | "anthropic"
  | "google"
  | "openai-compatible"
  | "copilot"
  | "groq"
  | "cerebras"
  | "deepseek"
  | "kiro"
  | "copilot-cli";

const AI_PROVIDERS: readonly AiProvider[] = [
  "ollama",
  "openai",
  "anthropic",
  "google",
  "openai-compatible",
  "copilot",
  "groq",
  "cerebras",
  "deepseek",
  "kiro",
  "copilot-cli",
];

/** Providers reached over ACP (`kiro-cli acp`, `copilot --acp`), not HTTP. */
const CLI_PROVIDERS: readonly AiProvider[] = ["kiro", "copilot-cli"];

const DEFAULT_BASE_URLS: Record<AiProvider, string> = {
  ollama: "http://localhost:11434/v1",
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com/v1",
  google: "https://generativelanguage.googleapis.com/v1beta/openai",
  "openai-compatible": "",
  copilot: "https://api.githubcopilot.com",
  groq: "https://api.groq.com/openai/v1",
  cerebras: "https://api.cerebras.ai/v1",
  deepseek: "https://api.deepseek.com/v1",
  kiro: "",
  "copilot-cli": "",
};

const API_KEY_ENV: Record<AiProvider, string | null> = {
  ollama: null,
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  google: "GOOGLE_GENERATIVE_AI_API_KEY",
  "openai-compatible": null,
  copilot: "GITHUB_COPILOT_TOKEN",
  groq: "GROQ_API_KEY",
  cerebras: "CEREBRAS_API_KEY",
  deepseek: "DEEPSEEK_API_KEY",
  kiro: null,
  "copilot-cli": null,
};

export interface AiConfigFile {
  provider?: AiProvider | undefined;
  classifyModel?: string | undefined;
  draftModel?: string | undefined;
  baseURL?: string | undefined;
  apiKey?: string | undefined;
  /** The model's context window in tokens; message text is cut to fit it. Default 4096 for ollama, else 32000. */
  contextTokens?: number | undefined;
  /** Sampling temperature for every call, 0 to 2. Default 0, so the same message gets the same answer as far as the provider allows. */
  temperature?: number | undefined;
  /** Reasoning effort for models that reason (gpt-oss). Default "low" for gpt-oss, and not sent to other models. */
  reasoningEffort?: ReasoningEffort | undefined;
}

export type ReasoningEffort = "none" | "low" | "medium" | "high";
const REASONING_EFFORTS: readonly ReasoningEffort[] = ["none", "low", "medium", "high"];

function readAiConfigFile(): AiConfigFile {
  const raw = readYamlFile(aiConfigPath());
  return typeof raw === "object" && raw !== null ? (raw as AiConfigFile) : {};
}

/** The keys a provider change writes, and removes when they are not given. Anything else in the file is the operator's. */
const AI_MANAGED_FIELDS = ["provider", "classifyModel", "draftModel", "baseURL", "apiKey"] as const;

/**
 * Writes the AI config file atomically, mode 600, keeping its comments. A provider
 * change from the editor does not know about the tuning knobs (contextTokens,
 * temperature, reasoningEffort), and the operator may have notes of their own in
 * the file: neither is touched.
 */
export function writeAiConfig(config: AiConfigFile): void {
  ensureDirs();
  writeYamlFile(aiConfigPath(), { ...config }, AI_MANAGED_FIELDS);
}

/**
 * How many tokens the model can take in one call, prompt and answer together.
 * ai.yml `contextTokens`, then MIND_CONTEXT_TOKENS, then the provider default:
 * 4096 for Ollama (its own default window) and 32000 otherwise. Raise it only
 * after raising the window on the model side (see README, "Long messages").
 */
export function contextTokens(): number {
  const fromEnv = Number(process.env["MIND_CONTEXT_TOKENS"]);
  const configured =
    readAiConfigFile().contextTokens ??
    (Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : undefined);
  if (configured !== undefined && configured >= 1024) return Math.floor(configured);
  return aiProvider() === "ollama" ? 4096 : 32000;
}

/**
 * Temperature for every model call: ai.yml `temperature`, else 0. Pinned so a
 * provider's own default does not decide how much answers vary, and so two
 * providers serving the same model can be compared.
 */
export function modelTemperature(): number {
  const t = readAiConfigFile().temperature;
  return typeof t === "number" && Number.isFinite(t) && t >= 0 && t <= 2 ? t : 0;
}

/**
 * Reasoning effort to send with a call to `modelId`: ai.yml `reasoningEffort`
 * when valid, else "low" for gpt-oss models (classify and draft are short tasks,
 * and reasoning tokens count against a free tier's tokens-per-minute limit), else
 * none: other models may reject the field.
 */
export function modelReasoningEffort(modelId: string): ReasoningEffort | undefined {
  const configured = readAiConfigFile().reasoningEffort;
  if (configured !== undefined && REASONING_EFFORTS.includes(configured)) return configured;
  return /gpt-oss/i.test(modelId) ? "low" : undefined;
}

export function aiProvider(): AiProvider {
  const fromFile = readAiConfigFile().provider;
  const v = fromFile ?? process.env["MIND_AI_PROVIDER"] ?? "ollama";
  if (!AI_PROVIDERS.includes(v as AiProvider)) {
    throw new Error(`AI provider must be ${AI_PROVIDERS.join(" | ")}, got: ${v}`);
  }
  return v as AiProvider;
}

/** True for providers reached over ACP rather than HTTP. */
export function isCliProvider(provider: AiProvider = aiProvider()): boolean {
  return CLI_PROVIDERS.includes(provider);
}

/** Copilot requires this header on every request (PAT-friendly default). */
export function copilotIntegrationId(): string {
  return process.env["MIND_COPILOT_INTEGRATION_ID"] ?? "copilot-developer-cli";
}

export function classifyModel(): string {
  const fromFile = readAiConfigFile().classifyModel;
  return fromFile ?? process.env["MIND_CLASSIFY_MODEL"] ?? defaultClassifyModel(aiProvider());
}

export function draftModel(): string {
  const fromFile = readAiConfigFile().draftModel;
  return fromFile ?? process.env["MIND_DRAFT_MODEL"] ?? defaultDraftModel(aiProvider());
}

/** Base URL for the provider; `openai-compatible` has no default. */
export function aiBaseUrl(): string {
  const fromFile = readAiConfigFile().baseURL;
  const provider = aiProvider();
  const value = fromFile ?? process.env["MIND_AI_BASE_URL"] ?? DEFAULT_BASE_URLS[provider];
  if (!value) {
    throw new Error(`provider '${provider}' needs a baseURL in ai.yml or MIND_AI_BASE_URL`);
  }
  return value.replace(/\/$/, "");
}

function defaultClassifyModel(p: AiProvider): string {
  switch (p) {
    case "ollama":
      return "qwen2.5:3b-instruct";
    case "openai":
      return "gpt-4o-mini";
    case "anthropic":
      return "claude-haiku-4-5";
    case "google":
      return "gemini-3.5-flash-lite";
    case "openai-compatible":
      return "gpt-4o-mini";
    case "copilot":
      return "gpt-4o-mini";
    // gpt-oss-20b over-absorbs on the eval fixtures (31.7% false-absorb); the
    // Qwen3 classifier is the best Groq chat model measured (89.7% recall).
    // Groq and Cerebras support strict JSON-schema output, which classify relies on.
    case "groq":
      return "qwen/qwen3.8-27b";
    case "cerebras":
      return "qwen-3.8-27b";
    case "deepseek":
      return "deepseek-chat";
    case "kiro":
    case "copilot-cli":
      return "default";
  }
}

function defaultDraftModel(p: AiProvider): string {
  switch (p) {
    case "ollama":
      return "qwen2.5:3b-instruct";
    case "openai":
      return "gpt-4o";
    case "anthropic":
      return "claude-sonnet-4-5";
    case "google":
      return "gemini-3.5-flash-lite";
    case "openai-compatible":
      return "gpt-4o";
    case "copilot":
      return "gpt-4o";
    case "groq":
      return "openai/gpt-oss-120b";
    // gpt-oss-120b is 5 requests a minute on the Cerebras free trial; Qwen is 300.
    case "cerebras":
      return "qwen-3.8-27b";
    case "deepseek":
      return "deepseek-chat";
    case "kiro":
    case "copilot-cli":
      return "default";
  }
}

/**
 * Loads the API key for the configured provider.
 * Reads ~/.config/kIiYOSJe/mind/ai.yml first; falls back to the provider env var.
 * ollama needs no key and always returns undefined for it — callers must
 * treat "no key" as valid for ollama, unlike the cloud providers.
 */
export function loadApiKey(): string | undefined {
  const fromFile = readAiConfigFile().apiKey;
  if (fromFile) return fromFile;

  const envVar = API_KEY_ENV[aiProvider()];
  if (!envVar) return process.env["MIND_AI_API_KEY"];
  return process.env[envVar] ?? process.env["MIND_AI_API_KEY"];
}

/**
 * Whether the pipeline should attempt a real model call at all. True for
 * ollama (no key needed) and for any cloud provider with a key configured.
 */
export function aiConfigured(): boolean {
  const provider = aiProvider();
  if (provider === "ollama" || isCliProvider(provider)) return true;
  if (provider === "openai-compatible") return hasBaseUrl();
  return loadApiKey() !== undefined;
}

function hasBaseUrl(): boolean {
  try {
    aiBaseUrl();
    return true;
  } catch {
    return false;
  }
}

// ── Notification quiet period ───────────────────────────────────────────────

/**
 * Gates when mind may proactively notify the person (e.g. "your brief is
 * ready", a future escalation alert) — separate from asking for something
 * right now, which is always an explicit, one-off act the person initiated
 * and is never held back by this window. Ingestion, matching, and drafting
 * are never gated by this; only the act of telling the person about it.
 *
 * Config lives at ~/.config/kIiYOSJe/mind/notifications.yml (mode 600), read fresh
 * on every call, same pattern as ai.yml. Defaults to Mon–Fri 08:00–15:00
 * in the server's local time zone if no file exists.
 */
export interface QuietPeriodConfig {
  /** When false, notifications are never held back by time of day. */
  enabled: boolean;
  /** 0=Sunday .. 6=Saturday. Days notifications are allowed to go out. */
  days: number[];
  /** 0-23, local time. */
  startHour: number;
  startMinute: number;
  /** 0-23, local time. */
  endHour: number;
  endMinute: number;
}

export const DEFAULT_QUIET_PERIOD: QuietPeriodConfig = {
  enabled: true,
  days: [1, 2, 3, 4, 5], // Mon–Fri
  startHour: 8,
  startMinute: 0,
  endHour: 15,
  endMinute: 0,
};

export function notificationsConfigPath(): string {
  return join(configDir(), "notifications.yml");
}

function readNotificationsConfigFile(): Partial<QuietPeriodConfig> {
  try {
    const raw = readYamlFile(notificationsConfigPath());
    return (typeof raw === "object" && raw !== null ? raw : {}) as Partial<QuietPeriodConfig>;
  } catch {
    return {};
  }
}

/** Current effective quiet-period config: file overrides, defaults fill gaps. */
export function quietPeriodConfig(): QuietPeriodConfig {
  return { ...DEFAULT_QUIET_PERIOD, ...readNotificationsConfigFile() };
}

/** Writes the quiet-period config file atomically, mode 600, keeping its comments. */
export function writeQuietPeriodConfig(config: QuietPeriodConfig): void {
  ensureDirs();
  writeYamlFile(notificationsConfigPath(), { ...config });
}

/**
 * True when `at` (default now) falls inside the configured notification
 * window. When `enabled` is false, always true — the window is off, not
 * just wide open. A notification outside this window should be queued or
 * dropped by the caller, never forced through; this function only answers
 * "is it allowed right now."
 */
export function isWithinNotificationWindow(
  at: Date = new Date(),
  config: QuietPeriodConfig = quietPeriodConfig(),
): boolean {
  if (!config.enabled) return true;

  const day = at.getDay();
  if (!config.days.includes(day)) return false;

  const minutesNow = at.getHours() * 60 + at.getMinutes();
  const startMinutes = config.startHour * 60 + config.startMinute;
  const endMinutes = config.endHour * 60 + config.endMinute;

  if (startMinutes <= endMinutes) {
    return minutesNow >= startMinutes && minutesNow < endMinutes;
  }
  // Window crosses midnight (e.g. 22:00–06:00) — not the default, but supported.
  return minutesNow >= startMinutes || minutesNow < endMinutes;
}

// ── Display settings ─────────────────────────────────────────────────────────

/**
 * Which signal fields/attributes the extension shows by default. A signal
 * can carry more than what's shown at a glance — subject, Cc, Bcc, an HTML
 * body alongside the plain-text one — so this is a real on/off choice per
 * field, not just a display nicety. The Signal Detail panel always has the
 * data; this controls what's rendered without asking for it explicitly.
 */
export interface DisplaySettings {
  showSubject: boolean;
  showCc: boolean;
  showBcc: boolean;
  /** Render the HTML body natively when present, instead of only the plain-text extract. */
  preferHtmlBody: boolean;
}

export const DEFAULT_DISPLAY_SETTINGS: DisplaySettings = {
  showSubject: true,
  showCc: true,
  showBcc: true,
  preferHtmlBody: true,
};

export function displaySettingsPath(): string {
  return join(configDir(), "display.yml");
}

function readDisplaySettingsFile(): Partial<DisplaySettings> {
  try {
    const raw = readYamlFile(displaySettingsPath());
    return (typeof raw === "object" && raw !== null ? raw : {}) as Partial<DisplaySettings>;
  } catch {
    return {};
  }
}

/** Current effective display settings: file overrides, defaults fill gaps. */
export function displaySettings(): DisplaySettings {
  return { ...DEFAULT_DISPLAY_SETTINGS, ...readDisplaySettingsFile() };
}

/** Writes the display settings file atomically, mode 600, keeping its comments. */
export function writeDisplaySettings(settings: DisplaySettings): void {
  ensureDirs();
  writeYamlFile(displaySettingsPath(), { ...settings });
}

/**
 * The port from MIND_PORT, when it is a whole number from 1024 to 65535; else
 * 8787. A second server (the demo recording's sample database) runs on another
 * port so the operator's own server keeps running.
 */
export function serverPortFrom(value: string | undefined): number {
  if (!value || !/^[0-9]+$/.test(value)) return 8787;
  const port = Number(value);
  return port >= 1024 && port <= 65535 ? port : 8787;
}

export const SERVER_PORT = serverPortFrom(process.env["MIND_PORT"]);
export const SERVER_HOST = "127.0.0.1";

/**
 * Interface the HTTP server binds to. Loopback by default.
 *
 * A phone on the same network can only reach the API if the operator opts in
 * with MIND_BIND_HOST (for example `0.0.0.0` or the machine's LAN address).
 * That widens who can attempt a request, not who can succeed: every route still
 * requires a bearer token or a one-time pairing code, and only the pairing
 * route is unauthenticated. Prefer a private network or an SSH/VPN tunnel over
 * exposing this port; see the Android README.
 */
export function serverBindHost(): string {
  const configured = process.env["MIND_BIND_HOST"]?.trim();
  return configured && configured.length > 0 ? configured : SERVER_HOST;
}
