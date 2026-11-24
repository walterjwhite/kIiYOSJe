#!/usr/bin/env node
/**
 * Bundles the Monaco editor for the goal panel's inline Description editor.
 *
 * Output: extension/dist/monaco/{editor.js, editor.css, editor.worker.js, *.ttf,
 * LICENSE.monaco.txt}. Nothing is fetched at run time; the webview loads these
 * files from the extension folder and its CSP allows no remote resource.
 *
 * Only the core editor, its editing features, and the Markdown language are
 * included (no JSON/CSS/HTML/TypeScript language services), which keeps the
 * bundle small. `build-extension.sh` runs this after `tsc`, which wipes `dist/`.
 *
 * Usage:  node scripts/build-monaco.mjs
 */

import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "extension", "dist", "monaco");
const monacoDir = join(ROOT, "node_modules", "monaco-editor");

const entry = `
import * as monaco from "monaco-editor/editor/editor.api.js";
import "monaco-editor/features/register.all.js";
import "monaco-editor/languages/definitions/markdown/register.js";
globalThis.mindMonaco = monaco;
`;

const scratch = mkdtempSync(join(tmpdir(), "mind-monaco-"));
try {
  const entryFile = join(scratch, "editor-entry.js");
  writeFileSync(entryFile, entry);
  mkdirSync(OUT, { recursive: true });
  await build({
    entryPoints: {
      editor: entryFile,
      "editor.worker": join(monacoDir, "esm/vs/editor/editor.worker.js"),
    },
    outdir: OUT,
    bundle: true,
    minify: true,
    format: "iife",
    target: "es2022",
    nodePaths: [join(ROOT, "node_modules")],
    loader: { ".ttf": "file" },
    assetNames: "[name]",
    logLevel: "warning",
  });
  copyFileSync(join(monacoDir, "LICENSE"), join(OUT, "LICENSE.monaco.txt"));
  copyFileSync(join(monacoDir, "ThirdPartyNotices.txt"), join(OUT, "ThirdPartyNotices.monaco.txt"));
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
console.log(`monaco: bundled into ${OUT}`);
