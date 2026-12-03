/**
 * Model transport.
 *
 * HTTP providers go through the Vercel AI SDK (openai/anthropic/google plus
 * any OpenAI-compatible endpoint: GitHub Copilot, Groq, Cerebras, a gateway). `kiro` and
 * `copilot-cli` have no HTTP model API and are driven over ACP.
 */

import { randomUUID } from "node:crypto";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import {
  aiBaseUrl,
  aiProvider,
  classifyModel,
  copilotIntegrationId,
  draftModel,
  isCliProvider,
  loadApiKey,
  modelReasoningEffort,
  modelTemperature,
} from "@mind/core";
import { generateText, jsonSchema, type LanguageModel, Output, type Schema } from "ai";
import { z } from "zod";
import { acpAgent, acpPrompt } from "./acp.js";
import { type CallPriority, currentPriority, currentSignalId } from "./call-queue.js";
import {
  currentRateLimitKey,
  observeRateLimitHeaders,
  providerExpectsRateLimitHeaders,
  rateLimitKeyFor,
  rateLimitSnapshot,
} from "./rate-limits.js";
import { describeModelError, withResilience } from "./resilience.js";

export interface ModelRequest {
  system: string;
  /** The full user prompt, already built by the caller. */
  prompt: string;
  /** Which pipeline step is calling, recorded in the trace. */
  operation?: ModelOperation;
  /** Characters of the message cut to fit the context window; recorded in the trace. */
  omittedChars?: number;
  /** Receives one trace per call, success or failure. Never carries prompt or response text. */
  onTrace?: (trace: ModelTrace) => void;
}

export type ModelOperation =
  | "classify"
  | "draft"
  | "transform"
  | "link"
  | "charter"
  | "digest"
  | "learning"
  | "clarify";

/**
 * What happened on one model call: enough to show that the call went to the
 * configured provider and how long it took. Deliberately excludes prompt and
 * response text, which are message content and do not belong in the audit log.
 */
export interface ModelTrace {
  operation: ModelOperation | "other";
  provider: string;
  model: string;
  transport: "http" | "acp";
  /** Base URL for HTTP providers (e.g. http://localhost:11434/v1); null for ACP agents. */
  endpoint: string | null;
  durationMs: number;
  ok: boolean;
  error?: string;
  promptChars: number;
  responseChars: number;
  /** Characters of the message left out so the prompt fit the model's context window. */
  omittedChars?: number;
  /** Whether the operator was waiting on this call or it came from a background signal. */
  priority?: CallPriority;
  /** The signal being processed when the call was made, when there is one. An id, never content. */
  signalId?: string;
  /** Sampling settings sent with an HTTP call, so runs can be compared. */
  temperature?: number;
  reasoningEffort?: string;
  /** Latest provider rate-limit headers seen on this provider's responses, when it sends them. */
  rateLimit?: { limit?: number; remaining?: number; resetAt?: number };
  inputTokens?: number;
  outputTokens?: number;
}

interface TracedResult<T> {
  value: T;
  responseChars: number;
  inputTokens?: number | undefined;
  outputTokens?: number | undefined;
}

/**
 * One model call, announced when it is asked for (it may then wait in the call
 * queue) and when it ends. For live views; never carries prompt, response, or
 * error text: an error is its type and status only.
 */
export interface ModelCallEvent {
  phase: "started" | "finished";
  callId: string;
  operation: ModelOperation | "other";
  provider: string;
  model: string;
  transport: "http" | "acp";
  priority: CallPriority;
  /** The signal being processed, when the call came from one. An id, never content. */
  signalId?: string;
  durationMs?: number;
  ok?: boolean;
  errorType?: string;
  statusCode?: number;
}

const callListeners = new Set<(event: ModelCallEvent) => void>();

/** Hear about every model call. Returns a function that stops listening. */
export function onModelCall(listener: (event: ModelCallEvent) => void): () => void {
  callListeners.add(listener);
  return () => callListeners.delete(listener);
}

function announce(event: ModelCallEvent): void {
  for (const listener of callListeners) {
    try {
      listener(event);
    } catch {
      /* a listener must not break a model call */
    }
  }
}

/** Runs one model call and reports a ModelTrace, then returns or rethrows unchanged. */
async function traced<T>(
  request: ModelRequest,
  model: string,
  call: () => Promise<TracedResult<T>>,
): Promise<T> {
  const cli = isCliProvider();
  const started = performance.now();
  const signalId = currentSignalId();
  const base = {
    operation: request.operation ?? ("other" as const),
    provider: aiProvider(),
    model,
    transport: cli ? ("acp" as const) : ("http" as const),
    endpoint: cli ? null : safeBaseUrl(),
    promptChars: request.system.length + request.prompt.length,
    priority: currentPriority(),
    ...(signalId ? { signalId } : {}),
    ...(cli ? {} : sampling(model)),
    ...(request.omittedChars ? { omittedChars: request.omittedChars } : {}),
  };
  const callId = randomUUID();
  const announced = {
    callId,
    operation: base.operation,
    provider: base.provider,
    model,
    transport: base.transport,
    priority: base.priority,
    ...(base.signalId ? { signalId: base.signalId } : {}),
  };
  announce({ phase: "started", ...announced });
  try {
    const r = await call();
    announce({
      phase: "finished",
      ...announced,
      durationMs: Math.round(performance.now() - started),
      ok: true,
    });
    request.onTrace?.({
      ...base,
      durationMs: Math.round(performance.now() - started),
      ok: true,
      responseChars: r.responseChars,
      ...(r.inputTokens !== undefined ? { inputTokens: r.inputTokens } : {}),
      ...(r.outputTokens !== undefined ? { outputTokens: r.outputTokens } : {}),
      ...rateLimitTraceField(cli),
    });
    return r.value;
  } catch (err) {
    const why = describeModelError(err);
    announce({
      phase: "finished",
      ...announced,
      durationMs: Math.round(performance.now() - started),
      ok: false,
      errorType: why.type,
      ...(why.statusCode !== undefined ? { statusCode: why.statusCode } : {}),
    });
    request.onTrace?.({
      ...base,
      durationMs: Math.round(performance.now() - started),
      ok: false,
      error: String(err instanceof Error ? err.message : err).slice(0, 300),
      responseChars: 0,
      ...rateLimitTraceField(cli),
    });
    throw err;
  }
}

function safeBaseUrl(): string | null {
  try {
    return aiBaseUrl();
  } catch {
    return null;
  }
}

/** The provider's latest rate-limit headers as a trace field, or nothing. Never throws. */
function rateLimitTraceField(cli: boolean): { rateLimit?: NonNullable<ModelTrace["rateLimit"]> } {
  if (cli) return {};
  try {
    const snapshot = rateLimitSnapshot(currentRateLimitKey());
    return snapshot ? { rateLimit: snapshot } : {};
  } catch {
    return {};
  }
}

/** Classify: schema-validated object, generated by the fast model. */
export async function generateStructured<T>(
  schema: z.ZodType<T>,
  request: ModelRequest,
): Promise<T> {
  const model = classifyModel();
  return traced(request, model, () =>
    withResilience(async (signal) => {
      if (isCliProvider()) {
        const text = await cliComplete(request, model, jsonHint(schema));
        return { value: schema.parse(parseJson(text)), responseChars: text.length };
      }
      // maxRetries 0: retrying is the resilience policy's job, not the SDK's, so
      // the count, the backoff, and the circuit breaker are the operator's settings.
      const { output, usage } = await generateText({
        model: await httpModel(model),
        system: request.system,
        prompt: request.prompt,
        output: Output.object({ schema: outputSchema(schema) }),
        ...samplingOptions(model),
        abortSignal: signal,
        maxRetries: 0,
      });
      return {
        value: output as T,
        responseChars: JSON.stringify(output).length,
        inputTokens: usage?.inputTokens,
        outputTokens: usage?.outputTokens,
      };
    }),
  );
}

/** Draft: plain reply text, generated by the larger model. */
export async function generateReply(request: ModelRequest): Promise<string> {
  const model = draftModel();
  return traced(request, model, () =>
    withResilience(async (signal) => {
      if (isCliProvider()) {
        const text = await cliComplete(request, model);
        return { value: text, responseChars: text.length };
      }
      const { text, usage } = await generateText({
        model: await httpModel(model),
        system: request.system,
        prompt: request.prompt,
        ...samplingOptions(model),
        abortSignal: signal,
        maxRetries: 0,
      });
      return {
        value: text.trim(),
        responseChars: text.length,
        inputTokens: usage?.inputTokens,
        outputTokens: usage?.outputTokens,
      };
    }),
  );
}

/**
 * Providers whose strict `json_schema` mode rejects optional properties.
 * Groq 400s with "every key in properties must be listed in required" — its
 * structured-output validation is stricter than OpenAI's or Cerebras'. For
 * these, the request schema lists every property as required (recursively);
 * the zod schema still governs parsing, so optional fields stay optional in
 * the contract — the model simply always emits them.
 */
function providerRequiresAllRequiredSchema(provider: string): boolean {
  return provider === "groq";
}

/** Set `required` to every key of `properties`, recursively, in a JSON schema. */
function requireAllProperties(node: unknown): void {
  if (Array.isArray(node)) {
    for (const child of node) requireAllProperties(child);
    return;
  }
  if (typeof node !== "object" || node === null) return;
  const obj = node as Record<string, unknown>;
  if (obj.type === "object" && typeof obj.properties === "object" && obj.properties !== null) {
    obj.required = Object.keys(obj.properties as Record<string, unknown>);
  }
  for (const value of Object.values(obj)) requireAllProperties(value);
}

/**
 * The schema `Output.object` sends to the provider: the zod schema itself for
 * most providers, a fully-required JSON schema for strict ones (see above).
 */
function outputSchema<T>(schema: z.ZodType<T>): z.ZodType<T> | Schema<unknown> {
  if (!providerRequiresAllRequiredSchema(aiProvider())) return schema;
  const json = z.toJSONSchema(schema) as Record<string, unknown>;
  requireAllProperties(json);
  return jsonSchema(json);
}

/** The pinned temperature and reasoning effort for `model` (config.ts). */
function sampling(model: string): { temperature: number; reasoningEffort?: string } {
  const effort = modelReasoningEffort(model);
  return { temperature: modelTemperature(), ...(effort ? { reasoningEffort: effort } : {}) };
}

/**
 * The same settings as AI SDK call options. Reasoning effort is an OpenAI
 * chat-completions field (`reasoning_effort`), which Groq, Cerebras, and other
 * OpenAI-compatible servers accept; Anthropic and Google ignore it.
 */
function samplingOptions(model: string) {
  const { temperature, reasoningEffort } = sampling(model);
  return {
    temperature,
    ...(reasoningEffort ? { providerOptions: { openai: { reasoningEffort } } } : {}),
  };
}

async function cliComplete(request: ModelRequest, model: string, hint = ""): Promise<string> {
  return acpPrompt({
    agent: acpAgent(aiProvider()),
    cwd: process.cwd(),
    system: request.system,
    prompt: `${request.prompt}${hint}`,
    ...(model === "default" ? {} : { model }),
  });
}

async function httpModel(modelId: string): Promise<LanguageModel> {
  const provider = aiProvider();
  const key = loadApiKey();

  if (provider === "anthropic") {
    return createAnthropic({ apiKey: key ?? "" })(modelId);
  }
  if (provider === "google") {
    return createGoogleGenerativeAI({ apiKey: key ?? "" })(modelId);
  }

  const headers =
    provider === "copilot"
      ? {
          "Copilot-Integration-Id": copilotIntegrationId(),
          "Editor-Version": "mind/1.0.0",
        }
      : undefined;
  // Providers that report their live quota on x-ratelimit-* headers (OpenRouter,
  // Groq, Cerebras, DeepSeek, custom gateways) get a fetch wrapper that records
  // them for the adaptive gate. Observation must never break the call.
  const fetchImpl: typeof fetch | undefined = providerExpectsRateLimitHeaders(provider)
    ? async (input, init) => {
        const res = await fetch(input, init);
        try {
          observeRateLimitHeaders(
            rateLimitKeyFor(provider, safeBaseUrl() ?? undefined),
            res.headers,
          );
        } catch {
          // A header we cannot parse is not a reason to fail the model call.
        }
        return res;
      }
    : undefined;
  // `.chat()` pins the chat-completions endpoint; OpenAI-compatible servers
  // (Ollama, Copilot, custom gateways) do not implement the Responses API.
  return createOpenAI({
    apiKey: key ?? "local",
    baseURL: aiBaseUrl(),
    ...(headers ? { headers } : {}),
    ...(fetchImpl ? { fetch: fetchImpl } : {}),
  }).chat(modelId);
}

/** ACP agents return prose; ask for one JSON object and validate it here. */
function jsonHint(schema: z.ZodType<unknown>): string {
  return `\n\nReturn only one JSON object, no prose or code fences, matching this JSON schema:\n${JSON.stringify(z.toJSONSchema(schema))}`;
}

/** Models sometimes wrap JSON in a fenced block; take the outermost object. */
function parseJson(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  const candidate = start >= 0 && end > start ? text.slice(start, end + 1) : text;
  return JSON.parse(candidate);
}
