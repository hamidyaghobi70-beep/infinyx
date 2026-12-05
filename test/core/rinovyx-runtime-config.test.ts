import { describe, expect, it } from "vitest";
import { loadRinovyxRuntimeConfig } from "../../src/core/rinovyx-runtime-config.js";

function privatePilotEnvironment(): NodeJS.ProcessEnv {
  const key = Buffer.alloc(32, 7).toString("base64");
  return {
    RINOVYX_RUNTIME_MODE: "private-pilot",
    RINOVYX_OIDC_ISSUER: "https://identity.example.test/realms/rinovyx",
    RINOVYX_OIDC_CLIENT_ID: "rinovyx-private-pilot",
    RINOVYX_OIDC_CLIENT_SECRET: "test-only-client-secret",
    RINOVYX_OIDC_REDIRECT_URI: "https://pilot.example.test/auth/callback",
    RINOVYX_PUBLIC_ORIGIN: "https://pilot.example.test",
    RINOVYX_API_AUDIENCE: "rinovyx-api",
    RINOVYX_SESSION_ENCRYPTION_KEY_BASE64: key,
    RINOVYX_TRANSACTION_ENCRYPTION_KEY_BASE64: key,
    RINOVYX_RATE_LIMIT_HASH_KEY_BASE64: key
  };
}

describe("RINOVYX runtime mode configuration", () => {
  it("preserves the existing Core runtime as the default", () => {
    expect(loadRinovyxRuntimeConfig({})).toEqual({ mode: "core" });
  });

  it("fails closed when private-pilot mode is enabled without its required configuration", () => {
    expect(() => loadRinovyxRuntimeConfig({
      RINOVYX_RUNTIME_MODE: "private-pilot"
    })).toThrow();
  });

  it("accepts a complete HTTPS OIDC configuration and three independent 32-byte keys", () => {
    const config = loadRinovyxRuntimeConfig(privatePilotEnvironment());
    expect(config.mode).toBe("private-pilot");
    if (config.mode !== "private-pilot") throw new Error("Expected private-pilot mode.");
    expect(config.oidc.issuer).toBe("https://identity.example.test/realms/rinovyx");
    expect(config.apiAudience).toBe("rinovyx-api");
    expect(config.sessionEncryptionKey).toHaveLength(32);
    expect(config.transactionEncryptionKey).toHaveLength(32);
    expect(config.rateLimitHashKey).toHaveLength(32);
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
