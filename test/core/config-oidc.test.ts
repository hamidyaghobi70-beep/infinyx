import { describe, expect, it } from "vitest";
import { loadConfig } from "../../src/core/config.js";

describe("OIDC environment configuration", () => {
  it("allows OIDC to remain unconfigured during local development", () => {
    const config = loadConfig({ NODE_ENV: "test" });
    expect(config.OIDC_ISSUER_URL).toBeUndefined();
    expect(config.OIDC_AUDIENCE).toBeUndefined();
  });

  it("requires issuer and audience together", () => {
    expect(() => loadConfig({
      NODE_ENV: "test",
      OIDC_ISSUER_URL: "https://identity.example.test/realms/infinyx"
    })).toThrow();
  });

  it("rejects non-HTTPS issuers", () => {
    expect(() => loadConfig({
      NODE_ENV: "test",
      OIDC_ISSUER_URL: "http://identity.example.test/realms/infinyx",
      OIDC_AUDIENCE: "infinyx-api"
    })).toThrow();
  });

  it("accepts a complete HTTPS issuer and audience pair", () => {
    const config = loadConfig({
      NODE_ENV: "test",
      OIDC_ISSUER_URL: "https://identity.example.test/realms/infinyx",
      OIDC_AUDIENCE: "infinyx-api"
    });
    expect(config.OIDC_AUDIENCE).toBe("infinyx-api");
  });
});

describe("PostgreSQL identity activation configuration", () => {
  it("keeps database integration disabled by default without requiring database settings", () => {
    const config = loadConfig({ NODE_ENV: "test" });
    expect(config.POSTGRES_IDENTITY_ENABLED).toBe(false);
    expect(config.POSTGRES_URL).toBeUndefined();
    expect(config.POSTGRES_RUNTIME_SCOPE).toBeUndefined();
  });

  it("rejects an enabled integration without a database URL and runtime scope", () => {
    expect(() => loadConfig({
      NODE_ENV: "test",
      POSTGRES_IDENTITY_ENABLED: "true"
    })).toThrow();
  });

  it("requires a PostgreSQL URL with full certificate verification when enabled", () => {
    expect(() => loadConfig({
      NODE_ENV: "test",
      POSTGRES_IDENTITY_ENABLED: "true",
      POSTGRES_URL: "postgresql://app:secret@db.example.test/infinyx?sslmode=require",
      POSTGRES_RUNTIME_SCOPE: "infinyx-prod"
    })).toThrow();
  });

  it("accepts complete settings with sslmode=verify-full without enabling a connection", () => {
    const config = loadConfig({
      NODE_ENV: "test",
      POSTGRES_IDENTITY_ENABLED: "true",
      POSTGRES_URL: "postgresql://app:secret@db.example.test/infinyx?sslmode=verify-full",
      POSTGRES_RUNTIME_SCOPE: "infinyx-prod"
    });
    expect(config.POSTGRES_IDENTITY_ENABLED).toBe(true);
    expect(config.POSTGRES_RUNTIME_SCOPE).toBe("infinyx-prod");
  });

  it("does not require or validate database connectivity when the gate is false", () => {
    const config = loadConfig({
      NODE_ENV: "test",
      POSTGRES_IDENTITY_ENABLED: "false",
      POSTGRES_URL: "postgresql://app:secret@db.example.test/infinyx"
    });
    expect(config.POSTGRES_IDENTITY_ENABLED).toBe(false);
  });
});
