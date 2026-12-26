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
    RATE_LIMIT_HASH_KEY_BASE64: Buffer.alloc(32, 9).toString("base64"),
    RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY: Buffer.alloc(32, 10).toString("base64")
  };
}

function privateStagingEnvironment() {
  return {
    ...privateRuntimeEnvironment(),
    NODE_ENV: "staging",
    RINOVYX_DEPLOYMENT_ENV: "private-staging",
    HOST: "0.0.0.0",
    AUDIT_DB_PATH: "/data/audit.sqlite",
    DATABASE_URL: "postgresql://rinovyx_runtime:runtime-only@db.staging.example.test:5432/rinovyx_stage",
    RINOVYX_SESSION_REVOCATION_WORKER_DATABASE_URL: "postgresql://infinyx_session_revocation_worker:worker-only@db.staging.example.test:5432/rinovyx_stage",
    DATABASE_SSL: "require",
    DATABASE_SSL_CA: "-----BEGIN CERTIFICATE-----\\nSTAGING-CA\\n-----END CERTIFICATE-----",
    DATABASE_SSL_SERVERNAME: "db.staging.example.test",
    OIDC_ISSUER: "https://identity.staging.example.test/realms/rinovyx",
    OIDC_REDIRECT_URI: "https://staging.example.test/auth/callback",
    PUBLIC_ORIGIN: "https://staging.example.test"
  };
}

function freeStagingEnvironment() {
  return {
    ...privateStagingEnvironment(),
    RINOVYX_DEPLOYMENT_ENV: "free-staging",
    AUDIT_DB_PATH: undefined,
    RINOVYX_AUDIT_STORAGE: "postgres",
    RINOVYX_DELIVERY_DEADLINE_WORKER_ENABLED: "false",
    DATABASE_URL: "postgresql://rinovyx_runtime:runtime-only@db.staging.example.test:5432/rinovyx_stage",
    PUBLIC_ORIGIN: "https://rinovyx-free-staging.onrender.com",
    OIDC_REDIRECT_URI: "https://rinovyx-free-staging.onrender.com/auth/callback"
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

  it("rejects the privileged Neon migration-only login for authenticated application runtime", () => {
    expect(() => loadConfig({
      ...privateRuntimeEnvironment(),
      DATABASE_URL: "postgres://rinovyx_app:migration-only-test@127.0.0.1:5432/rinovyx_test"
    })).toThrow(/migration-only/u);
  });

  it("requires a distinct session-revocation worker login for every authenticated staging mode", () => {
    const workerUrl = "postgres://infinyx_session_revocation_worker:worker-only@db.staging.example.test:5432/rinovyx_stage";
    expect(loadConfig({
      ...privateStagingEnvironment(),
      RINOVYX_SESSION_REVOCATION_WORKER_DATABASE_URL: workerUrl
    })).toMatchObject({ RINOVYX_SESSION_REVOCATION_WORKER_DATABASE_URL: workerUrl });

    expect(() => loadConfig({
      ...privateStagingEnvironment(),
      RINOVYX_SESSION_REVOCATION_WORKER_DATABASE_URL: undefined
    })).toThrow(/session-revocation worker login/u);

    for (const invalidUrl of [
      "postgres://rinovyx_runtime:runtime-only@db.staging.example.test:5432/rinovyx_stage",
      "postgres://infinyx_session_revocation_worker:@db.staging.example.test:5432/rinovyx_stage",
      "postgres://infinyx_session_revocation_worker:worker-only@other-db.invalid:5432/rinovyx_stage",
      "postgres://infinyx_session_revocation_worker:worker-only@db.staging.example.test:5432/other_db",
      "postgres://infinyx_session_revocation_worker:worker-only@db.staging.example.test:5432/rinovyx_stage?sslmode=disable"
    ]) {
      expect(() => loadConfig({
        ...privateStagingEnvironment(),
        RINOVYX_SESSION_REVOCATION_WORKER_DATABASE_URL: invalidUrl
      })).toThrow();
    }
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

  it("accepts a free staging host only with durable PostgreSQL Audit and no in-process deadline worker", () => {
    expect(loadConfig(freeStagingEnvironment())).toMatchObject({
      NODE_ENV: "staging",
      RINOVYX_DEPLOYMENT_ENV: "free-staging",
      RINOVYX_AUTHENTICATED_API_ENABLED: true,
      RINOVYX_AUDIT_STORAGE: "postgres",
      RINOVYX_DELIVERY_DEADLINE_WORKER_ENABLED: false,
      HOST: "0.0.0.0"
    });
  });

  it("rejects free staging without PostgreSQL Audit or with an in-process deadline worker", () => {
    expect(() => loadConfig({
      ...freeStagingEnvironment(),
      RINOVYX_AUDIT_STORAGE: "sqlite"
    })).toThrow();
    expect(() => loadConfig({
      ...freeStagingEnvironment(),
      RINOVYX_DELIVERY_DEADLINE_WORKER_ENABLED: "true"
    })).toThrow();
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
    expect(() => loadConfig({
      ...privateRuntimeEnvironment(),
      RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY: "not-a-key"
    })).toThrow();
  });

  it("requires a dedicated buyer-contact key for authenticated runtime", () => {
    expect(() => loadConfig({
      ...privateRuntimeEnvironment(),
      RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY: ""
    })).toThrow();
  });

  it("requires independent session, transaction, rate-limit and buyer-contact keys", () => {
    expect(() => loadConfig({
      ...privateRuntimeEnvironment(),
      TRANSACTION_ENCRYPTION_KEY_BASE64: testKey
    })).toThrow();
    expect(() => loadConfig({
      ...privateRuntimeEnvironment(),
      RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY: testKey
    })).toThrow();
  });

  it("accepts two independent dedicated phone OTP HMAC keys", () => {
    expect(loadConfig({
      ...privateRuntimeEnvironment(),
      RINOVYX_PHONE_OTP_CHALLENGE_HMAC_KEY_BASE64: Buffer.alloc(32, 11).toString("base64"),
      RINOVYX_PHONE_OTP_PHONE_FINGERPRINT_HMAC_KEY_BASE64: Buffer.alloc(32, 12).toString("base64")
    })).toMatchObject({ RINOVYX_AUTHENTICATED_API_ENABLED: true });
  });

  it("requires both phone OTP keys and rejects malformed, undersized or reused keys", () => {
    const challengeKey = Buffer.alloc(32, 11).toString("base64");
    const fingerprintKey = Buffer.alloc(32, 12).toString("base64");
    expect(() => loadConfig({
      ...privateRuntimeEnvironment(),
      RINOVYX_PHONE_OTP_CHALLENGE_HMAC_KEY_BASE64: challengeKey
    })).toThrow();
    expect(() => loadConfig({
      ...privateRuntimeEnvironment(),
      RINOVYX_PHONE_OTP_CHALLENGE_HMAC_KEY_BASE64: "invalid",
      RINOVYX_PHONE_OTP_PHONE_FINGERPRINT_HMAC_KEY_BASE64: fingerprintKey
    })).toThrow();
    expect(() => loadConfig({
      ...privateRuntimeEnvironment(),
      RINOVYX_PHONE_OTP_CHALLENGE_HMAC_KEY_BASE64: challengeKey,
      RINOVYX_PHONE_OTP_PHONE_FINGERPRINT_HMAC_KEY_BASE64: challengeKey
    })).toThrow();
    expect(() => loadConfig({
      ...privateRuntimeEnvironment(),
      RINOVYX_PHONE_OTP_CHALLENGE_HMAC_KEY_BASE64: Buffer.alloc(16, 11).toString("base64"),
      RINOVYX_PHONE_OTP_PHONE_FINGERPRINT_HMAC_KEY_BASE64: fingerprintKey
    })).toThrow();
  });

  it("accepts a separate financial-worker login only for the same database and rejects the app identity", () => {
    const workerUrl = "postgres://rinovyx_finance_worker:worker-only-test@127.0.0.1:5432/rinovyx_test";
    expect(loadConfig({
      ...privateRuntimeEnvironment(),
      RINOVYX_FINANCIAL_WORKER_DATABASE_URL: workerUrl
    })).toMatchObject({ RINOVYX_FINANCIAL_WORKER_DATABASE_URL: workerUrl });

    expect(() => loadConfig({
      ...privateRuntimeEnvironment(),
      RINOVYX_FINANCIAL_WORKER_DATABASE_URL:
        "postgres://rinovyx_test:test-only@127.0.0.1:5432/rinovyx_test"
    })).toThrow();

    expect(() => loadConfig({
      AUDIT_DB_PATH: auditPath,
      RINOVYX_FINANCIAL_WORKER_DATABASE_URL: workerUrl
    })).toThrow();
  });

  it("keeps the Rina prospect worker disabled by default and requires its dedicated database identity", () => {
    expect(loadConfig(privateRuntimeEnvironment())).toMatchObject({
      RINOVYX_RINA_PROSPECT_WORKER_ENABLED: false
    });

    const workerUrl = "postgres://rinovyx_rina_worker:worker-only-test@127.0.0.1:5432/rinovyx_test";
    expect(loadConfig({
      ...privateRuntimeEnvironment(),
      RINOVYX_RINA_PROSPECT_WORKER_ENABLED: "true",
      RINOVYX_RINA_PROSPECT_WORKER_DATABASE_URL: workerUrl
    })).toMatchObject({
      RINOVYX_RINA_PROSPECT_WORKER_ENABLED: true,
      RINOVYX_RINA_PROSPECT_WORKER_DATABASE_URL: workerUrl
    });

    for (const invalidUrl of [
      "postgres://rinovyx_test:test-only@127.0.0.1:5432/rinovyx_test",
      "postgres://other_worker:worker-only-test@127.0.0.1:5432/rinovyx_test",
      "postgres://rinovyx_rina_worker:worker-only-test@other-db.invalid:5432/rinovyx_test",
      "postgres://rinovyx_rina_worker:worker-only-test@127.0.0.1:5432/other_db"
    ]) {
      expect(() => loadConfig({
        ...privateRuntimeEnvironment(),
        RINOVYX_RINA_PROSPECT_WORKER_ENABLED: "true",
        RINOVYX_RINA_PROSPECT_WORKER_DATABASE_URL: invalidUrl
      })).toThrow();
    }
  });

  it("treats an empty optional Rina worker URL as absent while disabled and rejects it when enabled", () => {
    expect(loadConfig({
      ...privateRuntimeEnvironment(),
      RINOVYX_RINA_PROSPECT_WORKER_ENABLED: "false",
      RINOVYX_RINA_PROSPECT_WORKER_DATABASE_URL: ""
    })).toMatchObject({ RINOVYX_RINA_PROSPECT_WORKER_ENABLED: false });

    expect(() => loadConfig({
      ...privateRuntimeEnvironment(),
      RINOVYX_RINA_PROSPECT_WORKER_ENABLED: "true",
      RINOVYX_RINA_PROSPECT_WORKER_DATABASE_URL: ""
    })).toThrow();
  });

  it("rejects a Rina prospect worker URL when disabled or without authenticated runtime", () => {
    const workerUrl = "postgres://rinovyx_rina_worker:worker-only-test@127.0.0.1:5432/rinovyx_test";
    expect(() => loadConfig({
      ...privateRuntimeEnvironment(),
      RINOVYX_RINA_PROSPECT_WORKER_DATABASE_URL: workerUrl
    })).toThrow();
    expect(() => loadConfig({
      AUDIT_DB_PATH: auditPath,
      RINOVYX_RINA_PROSPECT_WORKER_ENABLED: "true",
      RINOVYX_RINA_PROSPECT_WORKER_DATABASE_URL: workerUrl
    })).toThrow();
  });

  it("keeps Rina conversations disabled unless explicitly enabled", () => {
    expect(loadConfig(privateRuntimeEnvironment())).toMatchObject({
      RINOVYX_RINA_CONVERSATION_ENABLED: false
    });
  });

  it("does not expose configuration for platform-imposed seller delivery deadlines or breach scoring", () => {
    const config = loadConfig({
      ...privateStagingEnvironment(),
      RINOVYX_SELLER_DELIVERY_BREACH_SCAN_ENABLED: "true"
    });
    expect(config).not.toHaveProperty("RINOVYX_SELLER_DELIVERY_BREACH_SCAN_ENABLED");
  });

  it("requires complete authenticated provider configuration when Rina conversations are enabled", () => {
    expect(() => loadConfig({
      ...privateRuntimeEnvironment(),
      RINOVYX_RINA_CONVERSATION_ENABLED: "true"
    })).toThrow();
    expect(loadConfig({
      ...privateRuntimeEnvironment(),
      RINOVYX_RINA_CONVERSATION_ENABLED: "true",
      RINOVYX_RINA_PROVIDER_BASE_URL: "http://127.0.0.1:11434/v1",
      RINOVYX_RINA_PROVIDER_API_KEY: "private-test-key",
      RINOVYX_RINA_PROVIDER_MODEL: "qwen3:4b"
    })).toMatchObject({ RINOVYX_RINA_CONVERSATION_ENABLED: true });
  });

  it("rejects remote HTTPS Rina inference endpoints under the zero-AI-spend V1 policy", () => {
    expect(() => loadConfig({
      ...privateRuntimeEnvironment(),
      RINOVYX_RINA_CONVERSATION_ENABLED: "true",
      RINOVYX_RINA_PROVIDER_BASE_URL: "https://rina-inference.private.example/v1",
      RINOVYX_RINA_PROVIDER_API_KEY: "private-test-key",
      RINOVYX_RINA_PROVIDER_MODEL: "qwen3:4b"
    })).toThrow();
  });

  it("rejects public plain HTTP Rina inference endpoints", () => {
    expect(() => loadConfig({
      ...privateRuntimeEnvironment(),
      RINOVYX_RINA_CONVERSATION_ENABLED: "true",
      RINOVYX_RINA_PROVIDER_BASE_URL: "http://198.51.100.10:11434/v1",
      RINOVYX_RINA_PROVIDER_API_KEY: "private-test-key",
      RINOVYX_RINA_PROVIDER_MODEL: "qwen3:4b"
    })).toThrow();
  });

  it("allows loopback HTTP only for local Rina inference", () => {
    expect(loadConfig({
      ...privateRuntimeEnvironment(),
      RINOVYX_RINA_CONVERSATION_ENABLED: "true",
      RINOVYX_RINA_PROVIDER_BASE_URL: "http://127.0.0.1:11434/v1",
      RINOVYX_RINA_PROVIDER_API_KEY: "ollama",
      RINOVYX_RINA_PROVIDER_MODEL: "qwen3:4b"
    })).toMatchObject({ RINOVYX_RINA_CONVERSATION_ENABLED: true });
  });

  it("rejects an OIDC callback outside the configured HTTPS origin", () => {
    expect(() => loadConfig({
      ...privateRuntimeEnvironment(),
      OIDC_REDIRECT_URI: "https://attacker.invalid/auth/callback"
    })).toThrow();
  });
});
