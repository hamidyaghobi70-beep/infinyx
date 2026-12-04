import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../../src/core/config.js";

describe("Private Alpha runtime configuration", () => {
  it("requires an explicitly configured absolute Audit database path", () => {
    expect(() => loadConfig({})).toThrow();
    expect(() => loadConfig({ AUDIT_DB_PATH: "relative/audit.sqlite" })).toThrow();
    expect(loadConfig({ AUDIT_DB_PATH: join(tmpdir(), "infinyx-audit.sqlite") }))
      .toMatchObject({ AUDIT_DB_PATH: join(tmpdir(), "infinyx-audit.sqlite") });
  });
});
