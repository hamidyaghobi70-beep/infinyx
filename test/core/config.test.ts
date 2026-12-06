import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../../src/core/config.js";

const auditPath = join(tmpdir(), "infinyx-audit.sqlite");
const testKey = Buffer.alloc(32, 7).toString("base64");

function privateRuntimeEnvironment() {
  return {
    NODE_ENV: "development",
    HOST: "127.0.0.1",
    AUDIT_DB_PATH: auditPath,
    RINOVYX_AUTHENTICATED_API_ENABLED: "true",
    DATABASE_URL: "postgres://rinovyx_test:test-only@127.0.0.1:5432/rinovyx_test",
    DATABASE_SSL: "disable",
    OIDC_ISSUER: "https://127.0.0.1:8443/realms/rinovyx",
    OIDC_CLIENT_ID: "rinovyx-private-test",
    OIDC_CLIENT_SECRET: "ephemeral-test-secret",
    OIDC_REDIRECT_URI: "https://127.0.0.1:3000/auth/callback",
    PUBLIC_ORIGIN: "https://127.0.0.1:3000",
    API_AUDIENCE: "https://rinovyx-api.private",
    SESSION_ENCRYPTION_KEY_BASE64: testKey,
    TRANSACTION_ENCRYPTION_KEY_BASE64: Buffer.alloc(32, 8).toString("base64"),
    RATE_LIMIT_HASH_KEY_BASE64: Buffer.alloc(32, 9).toString("base64")
  };
}

describe("Private Alpha runtime configuration", () => {
  it("requires an explicitly configured absolute Audit database path", () => {
    expect(() => loadConfig({})).toThrow();
    expect(() => loadConfig({ AUDIT_DB_PATH: "relative/audit.sqlite" })).toThrow();
    expect(loadConfig({ AUDIT_DB_PATH: auditPath }))
      .toMatchObject({ AUDIT_DB_PATH: auditPath, RINOVYX_AUTHENTICATED_API_ENABLED: false });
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

  it("does not apply the production-only bind restriction to development when auth is disabled", () => {
    expect(loadConfig({
      NODE_ENV: "development",
      HOST: "0.0.0.0",
      AUDIT_DB_PATH: auditPath
    })).toMatchObject({ HOST: "0.0.0.0" });
  });

  it("accepts a complete loopback-only private authenticated runtime configuration", () => {
    expect(loadConfig(privateRuntimeEnvironment()))
      .toMatchObject({ RINOVYX_AUTHENTICATED_API_ENABLED: true, HOST: "127.0.0.1" });
  });

  it("rejects authenticated runtime activation without all required configuration", () => {
    expect(() => loadConfig({
      NODE_ENV: "development",
      HOST: "127.0.0.1",
      AUDIT_DB_PATH: auditPath,
      RINOVYX_AUTHENTICATED_API_ENABLED: "true"
    })).toThrow();
  });

  it("rejects authenticated runtime activation outside loopback/private environments", () => {
    expect(() => loadConfig({
      ...privateRuntimeEnvironment(),
      HOST: "0.0.0.0"
    })).toThrow();
    expect(() => loadConfig({
      ...privateRuntimeEnvironment(),
      NODE_ENV: "production"
    })).toThrow();
  });

  it("rejects malformed or incorrectly sized runtime encryption keys", () => {
    expect(() => loadConfig({
      ...privateRuntimeEnvironment(),
      SESSION_ENCRYPTION_KEY_BASE64: "not-a-key"
    })).toThrow();
    expect(() => loadConfig({
      ...privateRuntimeEnvironment(),
      RATE_LIMIT_HASH_KEY_BASE64: Buffer.alloc(16, 1).toString("base64")
    })).toThrow();
  });

  it("requires independent session, transaction and rate-limit keys", () => {
    expect(() => loadConfig({
      ...privateRuntimeEnvironment(),
      TRANSACTION_ENCRYPTION_KEY_BASE64: testKey
    })).toThrow();
  });

  it("rejects an OIDC callback outside the configured HTTPS origin", () => {
    expect(() => loadConfig({
      ...privateRuntimeEnvironment(),
      OIDC_REDIRECT_URI: "https://attacker.invalid/auth/callback"
    })).toThrow();
  });
});
