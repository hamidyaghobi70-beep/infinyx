import { describe, expect, it } from "vitest";
import { KeycloakAccessTokenVerifier } from "../../src/api/keycloak-auth.js";

describe("Keycloak access token verifier", () => {
  it("requires an HTTPS issuer", () => {
    expect(() => new KeycloakAccessTokenVerifier(
      "http://identity.example.test/realms/infinyx",
      "infinyx-api"
    )).toThrow(/HTTPS/);
  });

  it("rejects malformed tokens before making network requests", async () => {
    const fetcher = (async () => {
      throw new Error("Unexpected network request.");
    }) as typeof fetch;
    const verifier = new KeycloakAccessTokenVerifier(
      "https://identity.example.test/realms/infinyx",
      "infinyx-api",
      fetcher
    );
    await expect(verifier.verify("not-a-jwt")).rejects.toThrow(/Malformed JWT/);
  });

  it("rejects oversized tokens before making network requests", async () => {
    const fetcher = (async () => {
      throw new Error("Unexpected network request.");
    }) as typeof fetch;
    const verifier = new KeycloakAccessTokenVerifier(
      "https://identity.example.test/realms/infinyx",
      "infinyx-api",
      fetcher
    );
    await expect(verifier.verify("a".repeat(17 * 1024))).rejects.toThrow(/too large/);
  });
});
