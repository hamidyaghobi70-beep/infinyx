import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const cli = resolve(root, "scripts/lab.mjs");

describe("RINOVYX lab CLI", () => {
  it("lists registered scenarios and filters by group", () => {
    const all = spawnSync(process.execPath, [cli, "list"], { cwd: root, encoding: "utf8" });
    expect(all.status).toBe(0);
    expect(all.stdout).toContain("full-system-lifecycle");
    const full = spawnSync(process.execPath, [cli, "list", "full-system"], { cwd: root, encoding: "utf8" });
    expect(full.status).toBe(0);
    expect(full.stdout).toContain("full-system-lifecycle");
    expect(full.stdout).not.toContain("commerce-lifecycle");
  });

  it("rejects unknown IDs without running arbitrary paths", () => {
    const result = spawnSync(process.execPath, [cli, "run", "../outside"], { cwd: root, encoding: "utf8" });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("Usage");
  });
});
