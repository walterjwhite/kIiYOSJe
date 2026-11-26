/**
 * The files that hold a secret must be readable by the operator only (`security.md`, assets
 * table; `operations` requirement 2.4). At startup the server refuses to run when one of them
 * can be read or written by the group or by others, and says how to fix it.
 *
 * POSIX only: on Windows the mode bits do not describe who can read a file, so nothing is
 * checked there. A file that does not exist is fine; it is created with mode 600 when needed.
 */

import { statSync } from "node:fs";
import { aiConfigPath, tokenPath } from "./config.js";
import { credentialsPath } from "./credentials.js";

export interface InsecureFile {
  readonly path: string;
  /** Permission bits, as octal text, e.g. "644". */
  readonly mode: string;
}

/** The files mind reads secrets from: the API token, provider credentials, and the model config (it may hold an API key). */
export function secretFilePaths(): string[] {
  return [tokenPath(), credentialsPath(), aiConfigPath()];
}

/** Each existing file in `paths` that the group or others can access. */
export function insecureSecretFiles(
  paths: readonly string[] = secretFilePaths(),
  platform: NodeJS.Platform = process.platform,
): InsecureFile[] {
  if (platform === "win32") return [];
  const found: InsecureFile[] = [];
  for (const path of paths) {
    let mode: number;
    try {
      mode = statSync(path).mode & 0o777;
    } catch {
      continue;
    }
    if ((mode & 0o077) !== 0) found.push({ path, mode: mode.toString(8).padStart(3, "0") });
  }
  return found;
}

export class InsecureSecretFilesError extends Error {
  readonly code = "insecure_secret_files";
  constructor(readonly files: readonly InsecureFile[]) {
    super(
      `These files hold secrets and can be read by other users on this machine:\n${files
        .map((f) => `  ${f.path} (mode ${f.mode})`)
        .join("\n")}\nFix: chmod 600 ${files.map((f) => `'${f.path}'`).join(" ")}\n` +
        "If someone else could have read them, rotate the token (delete it; a new one is made at start) " +
        "and the provider credentials first.",
    );
    this.name = "InsecureSecretFilesError";
  }
}

/** Throws InsecureSecretFilesError when any secret file is readable by others. */
export function assertSecretFilesPrivate(
  paths: readonly string[] = secretFilePaths(),
  platform: NodeJS.Platform = process.platform,
): void {
  const files = insecureSecretFiles(paths, platform);
  if (files.length > 0) throw new InsecureSecretFilesError(files);
}
