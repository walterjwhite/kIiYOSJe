/**
 * GET/PUT /policies and GET/PUT /effectors — the YAML stores behind the
 * Policy and Effectors panels (spec: policies-effectors, Req 7.4).
 *
 * The files under configDir() are the source of truth: a PUT validates the
 * document against its schema and writes the file verbatim (comments and
 * formatting survive); the store reloads so the change is live immediately.
 * Reads are open to any `read`-scoped device; writes need `settings`, same
 * as Directions (see deviceAccess in @mind/core).
 */

import { statSync } from "node:fs";
import type { Effector, Policy } from "@mind/core";
import { EffectorSchema, PolicySchema } from "@mind/core";
import {
  effectorsDir,
  existingStoreFile,
  getPolicyStore,
  policiesDir,
  readStoreYaml,
  reloadPolicyStore,
  writeStoreDocument,
} from "@mind/pipeline";
import { Hono } from "hono";
import { stringify as stringifyYaml } from "yaml";
import { z } from "zod";

type StoreKind = "policy" | "effector";

const PutBodySchema = z.union([
  z.object({ yaml: z.string().min(1) }),
  z.record(z.string(), z.unknown()),
]);

function dirFor(kind: StoreKind): string {
  return kind === "policy" ? policiesDir() : effectorsDir();
}

function schemaFor(kind: StoreKind) {
  return kind === "policy" ? PolicySchema : EffectorSchema;
}

function docsFor(kind: StoreKind): ReadonlyMap<string, Policy | Effector> {
  const store = getPolicyStore();
  return kind === "policy"
    ? (store.policies as ReadonlyMap<string, Policy | Effector>)
    : (store.effectors as ReadonlyMap<string, Effector>);
}

function listItem(kind: StoreKind, id: string, doc: Policy | Effector) {
  if (kind === "policy") {
    const p = doc as Policy;
    return {
      id,
      name: p.name,
      governs: p.governs,
      enabled: p.enabled,
      limits: p.limits.length,
      tiers: p.tiers?.length ?? 0,
    };
  }
  const e = doc as Effector;
  return {
    id,
    name: e.name,
    description: e.description ?? null,
    steps: e.steps.length,
  };
}

function storeRouter(kind: StoreKind) {
  const app = new Hono();
  const key = kind === "policy" ? "policies" : "effectors";

  app.get("/", (c) => {
    const store = getPolicyStore();
    const docs = docsFor(kind);
    return c.json({
      dir: dirFor(kind),
      [key]: [...docs.entries()].map(([id, doc]) => listItem(kind, id, doc)),
      problems: store.problems.filter((p) => p.kind === kind),
    });
  });

  app.get("/:id", (c) => {
    const id = c.req.param("id");
    const yaml = readStoreYaml(kind, id);
    if (yaml === null) return c.json({ error: `${kind} not found: ${id}` }, 404);
    const file = existingStoreFile(kind, id);
    return c.json({
      id,
      doc: docsFor(kind).get(id) ?? null,
      yaml,
      path: file,
      updatedAt: file ? statSync(file).mtime.toISOString() : null,
    });
  });

  app.put("/:id", async (c) => {
    const id = c.req.param("id");
    const body = PutBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: "expected { yaml } or a document object" }, 400);
    }
    const raw = body.data;
    // { yaml } writes the operator's text verbatim; a document object is
    // validated then serialized, so schema defaults (e.g. enabled: false)
    // are made explicit in the file.
    let text: string;
    if ("yaml" in raw && typeof raw.yaml === "string") {
      text = raw.yaml;
    } else {
      const parsed = schemaFor(kind).safeParse(raw);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        return c.json(
          { error: issue ? `${issue.path.join(".")}: ${issue.message}` : "invalid document" },
          400,
        );
      }
      text = stringifyYaml(parsed.data);
    }
    const result = writeStoreDocument(kind, id, text);
    if (!result.ok) return c.json({ error: result.reason }, result.status);
    reloadPolicyStore();
    return c.json({ id, doc: result.doc });
  });

  return app;
}

export function policiesRouter() {
  return storeRouter("policy");
}

export function effectorsRouter() {
  return storeRouter("effector");
}
