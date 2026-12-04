import { mkdtempSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ClassifierOutputSchema, writeAiConfig } from "@mind/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateStructured } from "./model.js";

process.env["MIND_CONFIG_DIR"] = mkdtempSync(join(tmpdir(), "mind-groq-"));
process.env["MIND_DATA_DIR"] = mkdtempSync(join(tmpdir(), "mind-groq-data-"));

const CLASSIFICATION = {
  confidence: 0.83,
  intent: "status request",
  signalKind: "task",
  urgency: "high",
  commitment: null,
  commitmentDueDate: null,
  escalateBy: "2026-12-01T17:00:00.000Z",
  sensitiveTopics: [],
  answerable: true,
  answerBlocker: null,
  category: "action",
  injectionSuspected: false,
};

interface JsonSchemaNode {
  type?: string;
  properties?: Record<string, JsonSchemaNode>;
  required?: string[];
  items?: JsonSchemaNode;
  anyOf?: JsonSchemaNode[];
  oneOf?: JsonSchemaNode[];
  [key: string]: unknown;
}

let capturedSchema: JsonSchemaNode | undefined;
let server: Server;

/** Every object node's `required` must list all of its `properties` keys. */
function allPropertiesRequired(node: JsonSchemaNode): string[] {
  const problems: string[] = [];
  const visit = (n: JsonSchemaNode) => {
    if (n.properties) {
      const required = new Set(n.required ?? []);
      for (const key of Object.keys(n.properties)) {
        if (!required.has(key)) problems.push(key);
      }
      for (const child of Object.values(n.properties)) visit(child);
    }
    for (const child of n.anyOf ?? []) visit(child);
    for (const child of n.oneOf ?? []) visit(child);
    if (n.items) visit(n.items);
  };
  visit(node);
  return problems;
}

beforeAll(async () => {
  server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as {
        response_format?: {
          json_schema?: { strict?: boolean; schema?: JsonSchemaNode };
        };
      };
      capturedSchema = body.response_format?.json_schema?.schema;
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(
        JSON.stringify({
          id: "chatcmpl-stub",
          object: "chat.completion",
          created: 0,
          model: "stub",
          choices: [
            {
              index: 0,
              message: { role: "assistant", content: JSON.stringify(CLASSIFICATION) },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

  const port = (server.address() as AddressInfo).port;
  // baseURL in ai.yml overrides the provider default, so Groq's transport can
  // be pointed at the stub like any OpenAI-compatible endpoint.
  writeAiConfig({
    provider: "groq",
    baseURL: `http://127.0.0.1:${port}/v1`,
    apiKey: "gsk-test",
    classifyModel: "openai/gpt-oss-20b",
    draftModel: "openai/gpt-oss-120b",
  });
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("groq structured output", () => {
  it("sends a schema whose required lists every property, recursively", async () => {
    const object = await generateStructured(ClassifierOutputSchema, {
      system: "sys",
      prompt: "prompt",
    });
    expect(object.confidence).toBe(0.83);
    expect(capturedSchema).toBeDefined();
    // Groq strict mode 400s on optional properties; the request schema must
    // require every key it declares.
    expect(allPropertiesRequired(capturedSchema!)).toEqual([]);
  });
});
