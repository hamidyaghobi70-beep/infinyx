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
