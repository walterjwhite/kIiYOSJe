import { PackManifestSchema, type PackManifest } from "@mind/core";
import { describe, expect, it } from "vitest";
import {
  isInside,
  ownProcessGroup,
  platformProblem,
  resolveProgram,
  scrubbedEnv,
  stopPlan,
} from "./platform.js";

const manifest = (over: Record<string, unknown> = {}): PackManifest =>
  PackManifestSchema.parse({
    id: "acme-tickets",
    name: "Acme tickets",
    version: "1.0.0",
    publisher: "Acme",
    protocol: 1,
    runtime: "node",
    entry: "index.mjs",
    reads: "Tickets from the Acme service.",
    license: "MIT",
    ...over,
  });

describe("manifest paths", () => {
  it.each([
    ["../escape.mjs"],
    ["a/../../escape.mjs"],
    ["/etc/passwd"],
    ["C:/Windows/system32/cmd.exe"],
    ["c:evil.exe"],
    ["bin\\tool.exe"],
    [""],
  ])("refuses an entry of %j", (entry) => {
    expect(() => manifest({ entry })).toThrow();
  });

  it("accepts a nested relative entry and a per-platform entry", () => {
    expect(manifest({ entry: "dist/index.mjs" }).entry).toBe("dist/index.mjs");
    expect(
      manifest({ runtime: "executable", entry: { linux: "bin/pack", win32: "bin/pack.exe" } })
        .runtime,
    ).toBe("executable");
  });

  it("refuses ids that could collide or escape", () => {
    for (const id of ["Gmail", "../x", "a b", "1pack", "x".repeat(41)]) {
      expect(() => manifest({ id })).toThrow();
    }
  });
});

describe("isInside", () => {
  it("handles POSIX paths", () => {
    expect(isInside("/cfg/adapters/p", "/cfg/adapters/p/dist/a.mjs", "linux")).toBe(true);
    expect(isInside("/cfg/adapters/p", "/cfg/adapters/p", "linux")).toBe(true);
    expect(isInside("/cfg/adapters/p", "/cfg/adapters/p/../q/a.mjs", "linux")).toBe(false);
    expect(isInside("/cfg/adapters/p", "/cfg/adapters/pp/a.mjs", "darwin")).toBe(false);
  });

  it("handles Windows paths, ignoring case, and refuses another drive", () => {
    const root = "C:\\Users\\Op\\.config\\kIiYOSJe\\mind\\adapters\\p";
    expect(isInside(root, `${root}\\dist\\a.mjs`, "win32")).toBe(true);
    expect(isInside(root, root.toUpperCase(), "win32")).toBe(true);
    expect(
      isInside(root, "C:\\Users\\Op\\.config\\kIiYOSJe\\mind\\adapters\\q\\a.mjs", "win32"),
    ).toBe(false);
    expect(isInside(root, "D:\\p\\a.mjs", "win32")).toBe(false);
    expect(isInside(root, "\\\\server\\share\\a.mjs", "win32")).toBe(false);
    expect(isInside(root, `${root}\\..\\q`, "win32")).toBe(false);
  });
});

describe("scrubbedEnv", () => {
  const secrets = {
    MIND_API_TOKEN: "t",
    MIND_DB_PATH: "/db",
    OPENAI_API_KEY: "k",
    GITHUB_TOKEN: "g",
    ANTHROPIC_API_KEY: "a",
    AWS_SECRET_ACCESS_KEY: "s",
    HOME: "/home/op",
  };

  it("keeps only what a program needs on Linux, and sets HOME to the pack folder", () => {
    const env = scrubbedEnv(
      "linux",
      { ...secrets, PATH: "/usr/bin", LANG: "en_US.UTF-8", TZ: "UTC" },
      "/cfg/adapters/p",
      {
        apiKey: "pack-key",
      },
    );
    expect(env).toEqual({
      PATH: "/usr/bin",
      LANG: "en_US.UTF-8",
      TZ: "UTC",
      HOME: "/cfg/adapters/p",
      MIND_PACK_APIKEY: "pack-key",
    });
  });

  it("keeps SystemRoot and the temp folders on Windows, finds names ignoring case, and drops secrets", () => {
    const env = scrubbedEnv(
      "win32",
      {
        ...secrets,
        SYSTEMROOT: "C:\\Windows",
        Temp: "C:\\Temp",
        Path: "C:\\Windows\\system32",
        USERPROFILE: "C:\\Users\\Op",
      },
      "C:\\cfg\\adapters\\p",
      {},
    );
    expect(env["SystemRoot"]).toBe("C:\\Windows");
    expect(env["TEMP"]).toBe("C:\\Temp");
    expect(env["PATH"]).toBe("C:\\Windows\\system32");
    expect(env["USERPROFILE"]).toBe("C:\\cfg\\adapters\\p");
    expect(env["HOME"]).toBe("C:\\cfg\\adapters\\p");
    for (const secret of [
      "MIND_API_TOKEN",
      "MIND_DB_PATH",
      "OPENAI_API_KEY",
      "GITHUB_TOKEN",
      "ANTHROPIC_API_KEY",
      "AWS_SECRET_ACCESS_KEY",
    ]) {
      expect(env).not.toHaveProperty(secret);
    }
  });
});

describe("resolveProgram", () => {
  it("runs a node pack with the server's own Node, never a lookup", () => {
    const run = resolveProgram(
      manifest({ args: ["--fixture"] }),
      "linux",
      "/cfg/adapters/p",
      "/opt/node/bin/node",
    );
    expect(run).toEqual({
      program: "/opt/node/bin/node",
      args: ["/cfg/adapters/p/index.mjs", "--fixture"],
    });
  });

  it("builds Windows paths for a node pack", () => {
    const run = resolveProgram(
      manifest({ entry: "dist/index.mjs" }),
      "win32",
      "C:\\cfg\\adapters\\p",
      "C:\\Program Files\\nodejs\\node.exe",
    );
    expect(run.program).toBe("C:\\Program Files\\nodejs\\node.exe");
    expect(run.args[0]).toBe("C:\\cfg\\adapters\\p\\dist\\index.mjs");
  });

  it("refuses an entry that is not a script for a node pack", () => {
    expect(() => resolveProgram(manifest({ entry: "run.sh" }), "linux", "/p", "/n")).toThrow(
      /\.js, \.mjs or \.cjs/,
    );
  });

  it("uses the per-platform program, and says so when there is none", () => {
    const m = manifest({
      runtime: "executable",
      entry: { linux: "bin/pack", win32: "bin/pack.exe" },
    });
    expect(resolveProgram(m, "linux", "/p", "/n").program).toBe("/p/bin/pack");
    expect(resolveProgram(m, "win32", "C:\\p", "C:\\n.exe").program).toBe("C:\\p\\bin\\pack.exe");
    expect(() => resolveProgram(m, "darwin", "/p", "/n")).toThrow(/no program for darwin/);
  });

  it("refuses .cmd and .bat on Windows, because they need a shell", () => {
    for (const entry of ["bin/pack.cmd", "bin/pack.bat", "bin/pack.ps1", "bin/pack"]) {
      expect(() =>
        resolveProgram(manifest({ runtime: "executable", entry }), "win32", "C:\\p", "C:\\n.exe"),
      ).toThrow(/\.exe/);
    }
    expect(() =>
      resolveProgram(
        manifest({ runtime: "executable", entry: "bin/pack.EXE" }),
        "win32",
        "C:\\p",
        "C:\\n.exe",
      ),
    ).not.toThrow();
  });

  it("works with spaces in paths, because nothing goes through a shell", () => {
    const run = resolveProgram(
      manifest(),
      "win32",
      "C:\\Users\\Pat Smith\\mind\\adapters\\p",
      "C:\\Program Files\\nodejs\\node.exe",
    );
    expect(run.args[0]).toBe("C:\\Users\\Pat Smith\\mind\\adapters\\p\\index.mjs");
  });

  it("reports a problem before install when the platform has no program", () => {
    const m = manifest({ runtime: "executable", entry: { linux: "bin/pack" } });
    expect(platformProblem(m, "linux")).toBeNull();
    expect(platformProblem(m, "win32")).toMatch(/no program for win32/);
  });
});

describe("stopping a pack", () => {
  it("signals the process group on Linux and macOS, and runs taskkill without a shell on Windows", () => {
    expect(stopPlan("linux", 42)).toEqual({ kind: "signal-group", pid: 42 });
    expect(stopPlan("darwin", 42)).toEqual({ kind: "signal-group", pid: 42 });
    expect(stopPlan("win32", 42)).toEqual({
      kind: "command",
      command: "taskkill",
      args: ["/pid", "42", "/T", "/F"],
    });
    expect(ownProcessGroup("linux")).toBe(true);
    expect(ownProcessGroup("win32")).toBe(false);
  });
});
