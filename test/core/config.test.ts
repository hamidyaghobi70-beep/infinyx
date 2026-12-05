import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../../src/core/config.js";

const auditPath = join(tmpdir(), "infinyx-audit.sqlite");

describe("Private Alpha runtime configuration", () => {
  it("requires an explicitly configured absolute Audit database path", () => {
    expect(() => loadConfig({})).toThrow();
    expect(() => loadConfig({ AUDIT_DB_PATH: "relative/audit.sqlite" })).toThrow();
    expect(loadConfig({ AUDIT_DB_PATH: auditPath }))
      .toMatchObject({ AUDIT_DB_PATH: auditPath });
  });

  it("keeps production Core/API binds on loopback until authenticated routes are integrated", () => {
    for (const host of ["127.0.0.1", "::1", "localhost"]) {
      expect(loadConfig({
        NODE_ENV: "production",
        HOST: host,
        AUDIT_DB_PATH: auditPath
      })).toMatchObject({ NODE_ENV: "production", HOST: host });
    }
    for (const host of ["0.0.0.0", "::", "192.0.2.10", "api.example.com"]) {
      expect(() => loadConfig({
        NODE_ENV: "production",
        HOST: host,
        AUDIT_DB_PATH: auditPath
      })).toThrow();
    }
  });

  it("does not apply the production-only bind restriction to development", () => {
    expect(loadConfig({
      NODE_ENV: "development",
      HOST: "0.0.0.0",
      AUDIT_DB_PATH: auditPath
    })).toMatchObject({ HOST: "0.0.0.0" });
  });
});
