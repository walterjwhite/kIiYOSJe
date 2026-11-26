import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  assertSecretFilesPrivate,
  InsecureSecretFilesError,
  insecureSecretFiles,
  secretFilePaths,
} from "./secret-files.js";

let dir: string;
let saved: string | undefined;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mind-secrets-"));
  saved = process.env["MIND_CONFIG_DIR"];
  process.env["MIND_CONFIG_DIR"] = dir;
});
afterEach(() => {
  if (saved === undefined) delete process.env["MIND_CONFIG_DIR"];
  else process.env["MIND_CONFIG_DIR"] = saved;
  rmSync(dir, { recursive: true, force: true });
});

const file = (name: string, mode: number) => {
  const path = join(dir, name);
  writeFileSync(path, "fake-secret-for-tests");
  chmodSync(path, mode);
  return path;
};

describe("secret files", () => {
  it("covers the token, credentials.yml, and ai.yml in the config directory", () => {
    expect(secretFilePaths()).toEqual([
      join(dir, "token"),
      join(dir, "credentials.yml"),
      join(dir, "ai.yml"),
    ]);
  });

  it("accepts files readable by the operator only, and files that do not exist", () => {
    file("token", 0o600);
    file("credentials.yml", 0o400);
    expect(insecureSecretFiles(undefined, "linux")).toEqual([]);
    expect(() => assertSecretFilesPrivate(undefined, "linux")).not.toThrow();
  });

  it("reports a file the group or others can read or write, with its mode", () => {
    file("token", 0o644);
    file("credentials.yml", 0o620);
    file("ai.yml", 0o600);
    expect(insecureSecretFiles(undefined, "linux")).toEqual([
      { path: join(dir, "token"), mode: "644" },
      { path: join(dir, "credentials.yml"), mode: "620" },
    ]);
  });

  it("refuses with the fix in the message, and never the file's contents", () => {
    const path = file("credentials.yml", 0o604);
    let error: unknown;
    try {
      assertSecretFilesPrivate(undefined, "linux");
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(InsecureSecretFilesError);
    const message = (error as Error).message;
    expect(message).toContain(`chmod 600 '${path}'`);
    expect(message).toContain("mode 604");
    expect(message).not.toContain("fake-secret-for-tests");
  });

  it("checks nothing on Windows, where mode bits do not say who can read a file", () => {
    file("token", 0o666);
    expect(insecureSecretFiles(undefined, "win32")).toEqual([]);
  });
});
