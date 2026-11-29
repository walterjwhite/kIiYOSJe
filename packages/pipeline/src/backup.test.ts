import { describe, it, expect, vi, beforeEach } from "vitest";
import { mkdtempSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "mind-backup-"));
let mockDbPath = "/tmp/mind-test/mind.db";

vi.mock("@mind/core", async (orig) => {
  const actual = await orig<typeof import("@mind/core")>();
  return {
    ...actual,
    backupDir: () => dir,
    dbPath: () => mockDbPath,
    getRawDb: () => ({
      backup: async (dest: string) => {
        writeFileSync(dest, "db");
      },
    }),
  };
});

import { runBackup } from "./backup.js";

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

describe("runBackup", () => {
  beforeEach(() => {
    mockDbPath = "/tmp/mind-test/mind.db";
  });

  it("writes today's backup file named after the database", async () => {
    await runBackup();
    expect(readdirSync(dir)).toContain(`mind-${today()}.db`);
  });

  it("names the backup after a non-default database (demo.db → demo-<date>.db)", async () => {
    mockDbPath = "/tmp/mind-test/demo.db";
    await runBackup();
    const files = readdirSync(dir);
    // Both namespaces coexist; the demo backup does not overwrite the real one.
    expect(files).toContain(`demo-${today()}.db`);
    expect(files).toContain(`mind-${today()}.db`);
  });

  it("rotation only counts backups of the same database", async () => {
    // Twenty stale mind-* backups would normally rotate down to 14.
    for (let d = 1; d <= 20; d++) {
      writeFileSync(join(dir, `mind-2020-02-${String(d).padStart(2, "0")}.db`), "x");
    }
    mockDbPath = "/tmp/mind-test/demo.db";
    await runBackup();
    const mindFiles = readdirSync(dir).filter((f) => f.startsWith("mind-"));
    // Untouched: they belong to a different database.
    expect(mindFiles.length).toBeGreaterThan(14);
    expect(readdirSync(dir)).toContain(`demo-${today()}.db`);
  });

  it("keeps only the 14 most recent backups of the same database", async () => {
    mockDbPath = "/tmp/mind-test/mind.db";
    for (let d = 1; d <= 20; d++) {
      writeFileSync(join(dir, `mind-2020-03-${String(d).padStart(2, "0")}.db`), "x");
    }
    await runBackup();
    const files = readdirSync(dir).filter((f) => f.startsWith("mind-"));
    // 20 stale + today's + leftovers from earlier tests sharing this dir —
    // rotation caps at 14 total.
    expect(files.length).toBeLessThanOrEqual(14);
    expect(files).not.toContain("mind-2020-03-01.db");
    expect(files).toContain(`mind-${today()}.db`);
  });
});
