import { describe, expect, it } from "vitest";
import {
  assertRinovyxPrivatePilotHost,
  loadRinovyxRuntimeConfig
} from "../../src/core/rinovyx-runtime-config.js";

function privatePilotEnvironment(): NodeJS.ProcessEnv {
  const key = (fill: number) => Buffer.alloc(32, fill).toString("base64");
  return {
    RINOVYX_RUNTIME_MODE: "private-pilot",
    RINOVYX_OIDC_ISSUER: "https://identity.example.test/realms/rinovyx",
    RINOVYX_OIDC_CLIENT_ID: "rinovyx-private-pilot",
    RINOVYX_OIDC_CLIENT_SECRET: "test-only-client-secret",
    RINOVYX_OIDC_REDIRECT_URI: "https://pilot.example.test/auth/callback",
    RINOVYX_PUBLIC_ORIGIN: "https://pilot.example.test",
    RINOVYX_API_AUDIENCE: "rinovyx-api",
    RINOVYX_SESSION_ENCRYPTION_KEY_BASE64: key(7),
    RINOVYX_TRANSACTION_ENCRYPTION_KEY_BASE64: key(8),
    RINOVYX_RATE_LIMIT_HASH_KEY_BASE64: key(9)
  };
}

describe("RINOVYX runtime mode configuration", () => {
  it("preserves the existing Core runtime as the default", () => {
    expect(loadRinovyxRuntimeConfig({})).toEqual({ mode: "core" });
  });

  it("requires loopback binding for the private-pilot runtime in every environment", () => {
    for (const host of ["127.0.0.1", "::1", "localhost"]) {
      expect(() => assertRinovyxPrivatePilotHost(host)).not.toThrow();
    }
    for (const host of ["0.0.0.0", "::", "192.0.2.10", "pilot.example.test"]) {
      expect(() => assertRinovyxPrivatePilotHost(host)).toThrow(/must bind to loopback/i);
    }
  });

  it("fails closed when private-pilot mode is enabled without its required configuration", () => {
    expect(() => loadRinovyxRuntimeConfig({
      RINOVYX_RUNTIME_MODE: "private-pilot"
    })).toThrow();
  });

  it("accepts HTTPS OIDC configuration and three distinct 32-byte keys", () => {
    const config = loadRinovyxRuntimeConfig(privatePilotEnvironment());
    expect(config.mode).toBe("private-pilot");
    if (config.mode !== "private-pilot") throw new Error("Expected private-pilot mode.");
    expect(config.oidc.issuer).toBe("https://identity.example.test/realms/rinovyx");
    expect(config.apiAudience).toBe("rinovyx-api");
    expect(config.sessionEncryptionKey).toHaveLength(32);
    expect(config.transactionEncryptionKey).toHaveLength(32);
    expect(config.rateLimitHashKey).toHaveLength(32);
    expect(config.sessionEncryptionKey.equals(config.transactionEncryptionKey)).toBe(false);
    expect(config.sessionEncryptionKey.equals(config.rateLimitHashKey)).toBe(false);
    expect(config.transactionEncryptionKey.equals(config.rateLimitHashKey)).toBe(false);
  });

  it("rejects reused keys across session, transaction and rate-limit purposes", () => {
    const environment = privatePilotEnvironment();
    environment.RINOVYX_TRANSACTION_ENCRYPTION_KEY_BASE64 = environment.RINOVYX_SESSION_ENCRYPTION_KEY_BASE64;
    expect(() => loadRinovyxRuntimeConfig(environment)).toThrow(/keys must be distinct/i);
  });

  it("rejects non-canonical or non-32-byte encryption and HMAC keys", () => {
    const environment = privatePilotEnvironment();
    environment.RINOVYX_SESSION_ENCRYPTION_KEY_BASE64 = "abc=";
    expect(() => loadRinovyxRuntimeConfig(environment)).toThrow(/runtime key configuration is invalid/i);
  });

  it("rejects non-HTTPS identity providers and mismatched callback origins", () => {
    const insecure = privatePilotEnvironment();
    insecure.RINOVYX_OIDC_ISSUER = "http://identity.example.test/realms/rinovyx";
    expect(() => loadRinovyxRuntimeConfig(insecure)).toThrow();

    const mismatched = privatePilotEnvironment();
    mismatched.RINOVYX_OIDC_REDIRECT_URI = "https://other.example.test/auth/callback";
    expect(() => loadRinovyxRuntimeConfig(mismatched)).toThrow();
  });

  it("rejects unknown runtime modes instead of silently falling back", () => {
    expect(() => loadRinovyxRuntimeConfig({
      RINOVYX_RUNTIME_MODE: "production"
    })).toThrow();
  });
});
