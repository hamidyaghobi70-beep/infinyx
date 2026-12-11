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
    OIDC_MFA_REQUIRED_ACR: "urn:rinovyx:loa:2",
    OIDC_MFA_REQUIRED_AMR: "otp",
    API_AUDIENCE: "https://rinovyx-api.private",
    SESSION_ENCRYPTION_KEY_BASE64: testKey,
    TRANSACTION_ENCRYPTION_KEY_BASE64: Buffer.alloc(32, 8).toString("base64"),
    RATE_LIMIT_HASH_KEY_BASE64: Buffer.alloc(32, 9).toString("base64")
  };
}

function privateStagingEnvironment() {
  return {
    ...privateRuntimeEnvironment(),
    NODE_ENV: "staging",
    RINOVYX_DEPLOYMENT_ENV: "private-staging",
    HOST: "0.0.0.0",
    AUDIT_DB_PATH: "/data/audit.sqlite",
    DATABASE_URL: "postgresql://rinovyx_stage:stage-only@db.staging.example.test:5432/rinovyx_stage",
    DATABASE_SSL: "require",
    DATABASE_SSL_CA: "-----BEGIN CERTIFICATE-----\\nSTAGING-CA\\n-----END CERTIFICATE-----",
    DATABASE_SSL_SERVERNAME: "db.staging.example.test",
    OIDC_ISSUER: "https://identity.staging.example.test/realms/rinovyx",
    OIDC_REDIRECT_URI: "https://staging.example.test/auth/callback",
    PUBLIC_ORIGIN: "https://staging.example.test"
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

  it("accepts only the explicit, fully configured private staging deployment mode", () => {
    expect(loadConfig(privateStagingEnvironment())).toMatchObject({
      NODE_ENV: "staging",
      RINOVYX_DEPLOYMENT_ENV: "private-staging",
      RINOVYX_AUTHENTICATED_API_ENABLED: true,
      HOST: "0.0.0.0",
      AUDIT_DB_PATH: "/data/audit.sqlite"
    });
  });

  it("rejects staging unless authenticated API is explicitly enabled", () => {
    expect(() => loadConfig({
      ...privateStagingEnvironment(),
      RINOVYX_AUTHENTICATED_API_ENABLED: "false"
    })).toThrow();
  });

  it("rejects private staging outside NODE_ENV=staging", () => {
    for (const nodeEnvironment of ["development", "test", "production"]) {
      expect(() => loadConfig({
        ...privateStagingEnvironment(),
        NODE_ENV: nodeEnvironment
      })).toThrow();
    }
  });

  it("rejects staging bind addresses other than 0.0.0.0", () => {
    expect(() => loadConfig({
      ...privateStagingEnvironment(),
      HOST: "127.0.0.1"
    })).toThrow();
    expect(() => loadConfig({
      ...privateStagingEnvironment(),
      HOST: "::"
    })).toThrow();
  });

  it("requires the Audit SQLite file to live inside the persistent /data mount", () => {
    for (const path of ["/tmp/audit.sqlite", "/data/../tmp/audit.sqlite", "/audit.sqlite"]) {
      expect(() => loadConfig({
        ...privateStagingEnvironment(),
        AUDIT_DB_PATH: path
      })).toThrow();
    }
  });

  it("requires PostgreSQL TLS and explicit trust material in staging", () => {
    expect(() => loadConfig({
      ...privateStagingEnvironment(),
      DATABASE_SSL: "disable"
    })).toThrow();
    expect(() => loadConfig({
      ...privateStagingEnvironment(),
      DATABASE_SSL_CA: ""
    })).toThrow();
    expect(() => loadConfig({
      ...privateStagingEnvironment(),
      DATABASE_SSL_SERVERNAME: ""
    })).toThrow();
  });

  it("does not allow authenticated local runtime to bind publicly without staging mode", () => {
    expect(() => loadConfig({
      ...privateRuntimeEnvironment(),
      HOST: "0.0.0.0"
    })).toThrow();
  });

  it("rejects authenticated runtime activation without all required configuration", () => {
    expect(() => loadConfig({
      NODE_ENV: "development",
      HOST: "127.0.0.1",
      AUDIT_DB_PATH: auditPath,
      RINOVYX_AUTHENTICATED_API_ENABLED: "true"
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

  it("accepts database MFA signing material only with an isolated finance database and a canonical independent key", () => {
    expect(loadConfig({
      ...privateRuntimeEnvironment(),
      PLATFORM_FINANCE_DATABASE_URL: "postgres://finance_test:secret@127.0.0.1:5432/rinovyx_test",
      PLATFORM_FINANCE_MFA_KEY_ID: "finance-test-key-1",
      PLATFORM_FINANCE_MFA_SIGNING_KEY_BASE64: Buffer.alloc(32, 10).toString("base64")
    })).toMatchObject({
      PLATFORM_FINANCE_MFA_KEY_ID: "finance-test-key-1",
      PLATFORM_FINANCE_DATABASE_URL: "postgres://finance_test:secret@127.0.0.1:5432/rinovyx_test"
    });
  });

  it("rejects incomplete, unbound, malformed or reused finance MFA signing material", () => {
    const financeUrl = "postgres://finance_test:secret@127.0.0.1:5432/rinovyx_test";
    expect(() => loadConfig({
      ...privateRuntimeEnvironment(),
      PLATFORM_FINANCE_DATABASE_URL: financeUrl,
      PLATFORM_FINANCE_MFA_KEY_ID: "finance-test-key-1"
    })).toThrow();
    expect(() => loadConfig({
      ...privateRuntimeEnvironment(),
      PLATFORM_FINANCE_DATABASE_URL: financeUrl,
      PLATFORM_FINANCE_MFA_SIGNING_KEY_BASE64: Buffer.alloc(32, 10).toString("base64")
    })).toThrow();
    expect(() => loadConfig({
      ...privateRuntimeEnvironment(),
      PLATFORM_FINANCE_MFA_KEY_ID: "finance-test-key-1",
      PLATFORM_FINANCE_MFA_SIGNING_KEY_BASE64: Buffer.alloc(32, 10).toString("base64")
    })).toThrow();
    expect(() => loadConfig({
      ...privateRuntimeEnvironment(),
      PLATFORM_FINANCE_DATABASE_URL: financeUrl,
      PLATFORM_FINANCE_MFA_KEY_ID: "finance-test-key-1",
      PLATFORM_FINANCE_MFA_SIGNING_KEY_BASE64: Buffer.alloc(16, 10).toString("base64")
    })).toThrow();
    expect(() => loadConfig({
      ...privateRuntimeEnvironment(),
      PLATFORM_FINANCE_DATABASE_URL: financeUrl,
      PLATFORM_FINANCE_MFA_KEY_ID: "finance-test-key-1",
      PLATFORM_FINANCE_MFA_SIGNING_KEY_BASE64: testKey
    })).toThrow();
    expect(() => loadConfig({
      AUDIT_DB_PATH: auditPath,
      PLATFORM_FINANCE_DATABASE_URL: financeUrl,
      PLATFORM_FINANCE_MFA_KEY_ID: "finance-test-key-1",
      PLATFORM_FINANCE_MFA_SIGNING_KEY_BASE64: Buffer.alloc(32, 10).toString("base64")
    })).toThrow();
  });

  it("requires complete Meta Instagram credentials and an exact same-origin callback", () => {
    const base = privateRuntimeEnvironment();
    expect(() => loadConfig({
      ...base,
      RINOVYX_META_INSTAGRAM_EMBED_URL: "https://www.instagram.com/oauth/authorize?client_id=123&redirect_uri=https%3A%2F%2F127.0.0.1%3A3000%2Fapi%2Fintegrations%2Fmeta%2Finstagram%2Fcallback&response_type=code&scope=instagram_business_basic"
    })).toThrow();

    expect(loadConfig({
      ...base,
      RINOVYX_META_INSTAGRAM_EMBED_URL: "https://www.instagram.com/oauth/authorize?client_id=123&redirect_uri=https%3A%2F%2F127.0.0.1%3A3000%2Fapi%2Fintegrations%2Fmeta%2Finstagram%2Fcallback&response_type=code&scope=instagram_business_basic",
      RINOVYX_META_INSTAGRAM_REDIRECT_URI: "https://127.0.0.1:3000/api/integrations/meta/instagram/callback",
      RINOVYX_META_INSTAGRAM_APP_SECRET: "test-only-meta-secret",
      RINOVYX_META_PROVIDER_TOKEN_ENCRYPTION_KEY_BASE64: Buffer.alloc(32, 17).toString("base64")
    })).toMatchObject({
      RINOVYX_META_INSTAGRAM_REDIRECT_URI: "https://127.0.0.1:3000/api/integrations/meta/instagram/callback"
    });

    expect(() => loadConfig({
      ...base,
      RINOVYX_META_INSTAGRAM_EMBED_URL: "https://www.instagram.com/oauth/authorize?client_id=123",
      RINOVYX_META_INSTAGRAM_REDIRECT_URI: "https://attacker.invalid/api/integrations/meta/instagram/callback",
      RINOVYX_META_INSTAGRAM_APP_SECRET: "test-only-meta-secret",
      RINOVYX_META_PROVIDER_TOKEN_ENCRYPTION_KEY_BASE64: Buffer.alloc(32, 17).toString("base64")
    })).toThrow();
  });

  it("requires a distinct 32-byte key for Meta provider token encryption", () => {
    const validMeta = {
      ...privateRuntimeEnvironment(),
      RINOVYX_META_INSTAGRAM_EMBED_URL: "https://www.instagram.com/oauth/authorize?client_id=123&redirect_uri=https%3A%2F%2F127.0.0.1%3A3000%2Fapi%2Fintegrations%2Fmeta%2Finstagram%2Fcallback&response_type=code&scope=instagram_business_basic",
      RINOVYX_META_INSTAGRAM_REDIRECT_URI: "https://127.0.0.1:3000/api/integrations/meta/instagram/callback",
      RINOVYX_META_INSTAGRAM_APP_SECRET: "test-only-meta-secret"
    };
    expect(() => loadConfig({
      ...validMeta,
      RINOVYX_META_PROVIDER_TOKEN_ENCRYPTION_KEY_BASE64: validMeta.TRANSACTION_ENCRYPTION_KEY_BASE64
    })).toThrow();
    expect(() => loadConfig({
      ...validMeta,
      RINOVYX_META_PROVIDER_TOKEN_ENCRYPTION_KEY_BASE64: Buffer.alloc(16, 18).toString("base64")
    })).toThrow();
  });

  it("rejects an OIDC callback outside the configured HTTPS origin", () => {
    expect(() => loadConfig({
      ...privateRuntimeEnvironment(),
      OIDC_REDIRECT_URI: "https://attacker.invalid/auth/callback"
    })).toThrow();
  });
});
