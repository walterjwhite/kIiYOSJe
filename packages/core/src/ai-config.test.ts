import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  aiBaseUrl,
  aiConfigPath,
  aiConfigured,
  aiProvider,
  classifyModel,
  copilotIntegrationId,
  draftModel,
  isCliProvider,
  loadApiKey,
  modelReasoningEffort,
  modelTemperature,
  writeAiConfig,
} from "./config.js";

// Keep ai.yml out of the real home directory for this file's worker.
process.env["HOME"] = mkdtempSync(join(tmpdir(), "mind-ai-"));

const KEY_VARS = [
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "GOOGLE_GENERATIVE_AI_API_KEY",
  "GITHUB_COPILOT_TOKEN",
  "GROQ_API_KEY",
  "CEREBRAS_API_KEY",
  "DEEPSEEK_API_KEY",
  "MIND_AI_API_KEY",
  "MIND_AI_PROVIDER",
  "MIND_AI_BASE_URL",
  "MIND_AI_CONFIG",
];

beforeEach(() => {
  writeAiConfig({});
  for (const name of KEY_VARS) delete process.env[name];
});

describe("providers", () => {
  it("defaults to ollama with no key required", () => {
    expect(aiProvider()).toBe("ollama");
    expect(aiConfigured()).toBe(true);
    expect(aiBaseUrl()).toBe("http://localhost:11434/v1");
    expect(classifyModel()).toBe("qwen2.5:3b-instruct");
    expect(isCliProvider()).toBe(false);
  });

  it("treats Kiro and Copilot CLI as ACP providers", () => {
    writeAiConfig({ provider: "kiro" });
    expect(isCliProvider()).toBe(true);
    expect(aiConfigured()).toBe(true);
    expect(classifyModel()).toBe("default");
    expect(() => aiBaseUrl()).toThrow(/baseURL/);

    writeAiConfig({ provider: "copilot-cli" });
    expect(isCliProvider()).toBe(true);
    expect(draftModel()).toBe("default");
  });

  it("needs a Copilot token but not a separate base URL", () => {
    writeAiConfig({ provider: "copilot" });
    expect(aiConfigured()).toBe(false);
    expect(aiBaseUrl()).toBe("https://api.githubcopilot.com");
    process.env["GITHUB_COPILOT_TOKEN"] = "ghu-test";
    expect(aiConfigured()).toBe(true);
    expect(loadApiKey()).toBe("ghu-test");
    expect(copilotIntegrationId()).toBe("copilot-developer-cli");
    process.env["MIND_COPILOT_INTEGRATION_ID"] = "custom";
    expect(copilotIntegrationId()).toBe("custom");
    delete process.env["MIND_COPILOT_INTEGRATION_ID"];
  });

  it("requires a base URL for openai-compatible", () => {
    writeAiConfig({ provider: "openai-compatible" });
    expect(aiConfigured()).toBe(false);
    writeAiConfig({
      provider: "openai-compatible",
      baseURL: "http://127.0.0.1:9000/v1",
      apiKey: "local",
    });
    expect(aiConfigured()).toBe(true);
    expect(aiBaseUrl()).toBe("http://127.0.0.1:9000/v1");
  });

  it("reaches Groq at its OpenAI-compatible endpoint with GROQ_API_KEY", () => {
    writeAiConfig({ provider: "groq" });
    expect(aiConfigured()).toBe(false);
    expect(aiBaseUrl()).toBe("https://api.groq.com/openai/v1");
    expect(classifyModel()).toBe("openai/gpt-oss-20b");
    expect(draftModel()).toBe("openai/gpt-oss-120b");
    expect(isCliProvider()).toBe(false);
    process.env["GROQ_API_KEY"] = "gsk-test";
    expect(aiConfigured()).toBe(true);
    expect(loadApiKey()).toBe("gsk-test");
  });

  it("reaches Cerebras at its OpenAI-compatible endpoint with CEREBRAS_API_KEY", () => {
    writeAiConfig({ provider: "cerebras" });
    expect(aiConfigured()).toBe(false);
    expect(aiBaseUrl()).toBe("https://api.cerebras.ai/v1");
    expect(classifyModel()).toBe("qwen-3.8-27b");
    expect(draftModel()).toBe("qwen-3.8-27b");
    process.env["CEREBRAS_API_KEY"] = "csk-test";
    expect(aiConfigured()).toBe(true);
    expect(loadApiKey()).toBe("csk-test");
  });

  it("reaches DeepSeek at its OpenAI-compatible endpoint with DEEPSEEK_API_KEY", () => {
    writeAiConfig({ provider: "deepseek" });
    expect(aiConfigured()).toBe(false);
    expect(aiBaseUrl()).toBe("https://api.deepseek.com/v1");
    expect(classifyModel()).toBe("deepseek-chat");
    expect(draftModel()).toBe("deepseek-chat");
    process.env["DEEPSEEK_API_KEY"] = "sk-test";
    expect(aiConfigured()).toBe(true);
    expect(loadApiKey()).toBe("sk-test");
  });

  it("takes a Groq or Cerebras key from ai.yml before the environment", () => {
    process.env["GROQ_API_KEY"] = "from-env";
    writeAiConfig({ provider: "groq", apiKey: "from-file" });
    expect(loadApiKey()).toBe("from-file");
  });

  it("reads ai.yml from MIND_AI_CONFIG when set, else the config dir", () => {
    const altDir = mkdtempSync(join(tmpdir(), "mind-ai-alt-"));
    const alt = join(altDir, "ai.yml");
    writeFileSync(alt, 'provider: "cerebras"\n', { mode: 0o600 });

    process.env["MIND_AI_CONFIG"] = alt;
    expect(aiConfigPath()).toBe(alt);
    expect(aiProvider()).toBe("cerebras");

    delete process.env["MIND_AI_CONFIG"];
    writeAiConfig({ provider: "groq" });
    expect(aiProvider()).toBe("groq");
  });
});

describe("sampling", () => {
  it("pins temperature to 0 unless ai.yml sets it", () => {
    expect(modelTemperature()).toBe(0);
    writeAiConfig({ temperature: 0.3 });
    expect(modelTemperature()).toBe(0.3);
    writeAiConfig({ temperature: 5 });
    expect(modelTemperature()).toBe(0);
  });

  it("pins low reasoning effort for gpt-oss and sends none for other models", () => {
    expect(modelReasoningEffort("openai/gpt-oss-20b")).toBe("low");
    expect(modelReasoningEffort("gpt-oss-120b")).toBe("low");
    expect(modelReasoningEffort("qwen-3.8-27b")).toBeUndefined();
    expect(modelReasoningEffort("deepseek/deepseek-v3.1")).toBeUndefined();
  });

  it("uses the reasoning effort set in ai.yml for every model", () => {
    writeAiConfig({ reasoningEffort: "medium" });
    expect(modelReasoningEffort("openai/gpt-oss-20b")).toBe("medium");
    expect(modelReasoningEffort("qwen-3.8-27b")).toBe("medium");
    writeAiConfig({ reasoningEffort: "bogus" as never });
    expect(modelReasoningEffort("openai/gpt-oss-20b")).toBe("low");
  });

  it("keeps temperature and reasoning effort when the provider is changed from the editor", () => {
    writeAiConfig({ provider: "groq", temperature: 0.1, reasoningEffort: "high" });
    writeAiConfig({ provider: "cerebras" });
    expect(modelTemperature()).toBe(0.1);
    expect(modelReasoningEffort("qwen-3.8-27b")).toBe("high");
  });
});
