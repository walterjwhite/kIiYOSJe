#!/usr/bin/env node

//
// build-pages-site — assemble the GitHub Pages site that hosts the built .vsix.
//
// Run after `scripts/build-extension.sh --no-install`. Reads the newest
// extension/*.vsix and writes _site/ (override with PAGES_DIR):
//
//   index.html                        install instructions, version, checksum
//   mind-vscode-<version>.vsix        this build
//   mind-vscode-latest.vsix           the same file under a stable name
//   SHA256SUMS                        checksums, `sha256sum -c` format
//   .nojekyll                         serve files as they are
//
// A .vsix is a zip. Before anything is written, its entries are checked
// against a list of files that must never be published (credentials, tokens,
// databases, keys); one match fails the build.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const EXT_DIR = join(ROOT, "extension");
const OUT = resolve(process.env.PAGES_DIR ?? join(ROOT, "_site"));

/** Entries that must never be in a published package. */
export const FORBIDDEN = [
  /(^|\/)\.env(\..*)?$/,
  /(^|\/)credentials\.ya?ml$/,
  /(^|\/)sensitive\.ya?ml$/,
  /(^|\/)token$/,
  /\.(db|sqlite|sqlite3)(-wal|-shm)?$/,
  /\.(pem|key|p12|jks|keystore)$/,
  /(^|\/)id_(rsa|ed25519)$/,
];

export function forbiddenEntries(entries) {
  return entries.filter((e) => FORBIDDEN.some((re) => re.test(e)));
}

const escapeHtml = (s) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function renderIndex({ version, file, sha256, bytes, builtAt }) {
  const kb = Math.round(bytes / 1024);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>mind — VS Code extension</title>
<style>
  :root { color-scheme: light dark; --fg: #1b1f24; --bg: #ffffff; --muted: #59636e; --line: #d1d9e0; --code: #f3f4f6; }
  @media (prefers-color-scheme: dark) { :root { --fg: #e6edf3; --bg: #0d1117; --muted: #9198a1; --line: #30363d; --code: #161b22; } }
  body { font: 16px/1.55 system-ui, sans-serif; color: var(--fg); background: var(--bg); max-width: 42rem; margin: 3rem auto; padding: 0 1rem; }
  h1 { font-size: 1.6rem; margin-bottom: .25rem; }
  .sub { color: var(--muted); margin-top: 0; }
  pre, code { background: var(--code); border: 1px solid var(--line); border-radius: 6px; }
  code { padding: .1rem .3rem; }
  pre { padding: .75rem 1rem; overflow-x: auto; }
  pre code { border: 0; padding: 0; }
  dl { display: grid; grid-template-columns: max-content 1fr; gap: .25rem 1rem; }
  dt { color: var(--muted); }
  dd { margin: 0; overflow-wrap: anywhere; }
</style>
</head>
<body>
<h1>mind — VS Code extension</h1>
<p class="sub">A local attention manager. The extension is a client of a server that runs on your own machine.</p>

<p><a href="${escapeHtml(file)}"><strong>Download ${escapeHtml(file)}</strong></a> (${kb} KB)</p>

<dl>
  <dt>Version</dt><dd>${escapeHtml(version)}</dd>
  <dt>Built</dt><dd>${escapeHtml(builtAt)}</dd>
  <dt>SHA-256</dt><dd><code>${escapeHtml(sha256)}</code></dd>
</dl>

<h2>Install</h2>
<pre><code>code --install-extension ${escapeHtml(file)} --force</code></pre>
<p>Then run <em>Developer: Reload Window</em>. Or in VS Code: Extensions → … → <em>Install from VSIX…</em>.
To check the download first: <code>sha256sum -c SHA256SUMS</code> (<a href="SHA256SUMS">SHA256SUMS</a>).</p>

<h2>What you also need</h2>
<p>The extension does nothing without a mind server on <code>127.0.0.1</code>. To look around without
connecting any account, clone the repository and run <code>npm install &amp;&amp; npm run demo:serve</code>
(the README, "Demo data"). This is not a Marketplace release and is not signed.</p>
</body>
</html>
`;
}

function main() {
  const vsixes = readdirSync(EXT_DIR)
    .filter((f) => f.endsWith(".vsix"))
    .map((f) => ({ f, t: statSync(join(EXT_DIR, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  if (vsixes.length === 0) {
    console.error(`no .vsix in ${EXT_DIR}; run scripts/build-extension.sh --no-install first`);
    process.exit(1);
  }
  const source = join(EXT_DIR, vsixes[0].f);

  const entries = execFileSync("unzip", ["-Z1", source], { encoding: "utf8" })
    .split("\n")
    .filter(Boolean);
  const bad = forbiddenEntries(entries);
  if (bad.length > 0) {
    console.error(`refusing to publish ${vsixes[0].f}: it contains\n  ${bad.join("\n  ")}`);
    process.exit(1);
  }

  const bytes = readFileSync(source);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const pkg = JSON.parse(readFileSync(join(EXT_DIR, "package.json"), "utf8"));
  const version = String(pkg.version);
  const file = `mind-vscode-${version}.vsix`;

  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  copyFileSync(source, join(OUT, file));
  copyFileSync(source, join(OUT, "mind-vscode-latest.vsix"));
  writeFileSync(
    join(OUT, "SHA256SUMS"),
    `${sha256}  ${file}\n${sha256}  mind-vscode-latest.vsix\n`,
  );
  writeFileSync(join(OUT, ".nojekyll"), "");
  writeFileSync(
    join(OUT, "index.html"),
    renderIndex({ version, file, sha256, bytes: bytes.length, builtAt: new Date().toISOString() }),
  );
  console.log(`site in ${OUT}: ${file} (${bytes.length} bytes, sha256 ${sha256.slice(0, 12)}…, ${entries.length} entries)`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
