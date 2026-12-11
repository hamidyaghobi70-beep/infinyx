import { describe, expect, it } from "vitest";
import { createRinovyxMetaOAuthAttempt } from "../../src/security/meta-oauth-transaction.js";
import { buildMetaOAuthAuthorizationUrl } from "../../src/security/meta-oauth-url.js";

const now = new Date();
const makeAttempt = (provider: "instagram_login" | "messenger_api" = "instagram_login") =>
  createRinovyxMetaOAuthAttempt({
    provider, tenantId: "tenant-a", initiatingUserId: "user-a", now
  });
const config = {
  clientId: "meta-app-id",
  redirectUri: "https://app.example.test/auth/meta/callback",
  authorizationEndpoint: "https://www.instagram.com/oauth/authorize",
  scopes: ["scope_reviewed_by_meta"]
};

describe("Meta OAuth authorization URL", () => {
  it("includes state, PKCE and only server-configured scopes", () => {
    const transaction = makeAttempt();
    const url = buildMetaOAuthAuthorizationUrl(config, transaction);
    expect(url.origin).toBe("https://www.instagram.com");
    expect(url.searchParams.get("client_id")).toBe("meta-app-id");
    expect(url.searchParams.get("state")).toBe(transaction.state);
    expect(url.searchParams.get("code_challenge")).toBe(transaction.codeChallenge);
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("scope")).toBe("scope_reviewed_by_meta");
  });

  it("binds the configured Meta endpoint to the selected provider", () => {
    expect(() => buildMetaOAuthAuthorizationUrl(config, makeAttempt("messenger_api"))).toThrow();
    expect(buildMetaOAuthAuthorizationUrl({
      ...config,
      authorizationEndpoint: "https://www.facebook.com/v24.0/dialog/oauth"
    }, makeAttempt("messenger_api")).hostname).toBe("www.facebook.com");
    expect(() => buildMetaOAuthAuthorizationUrl({
      ...config, authorizationEndpoint: "https://attacker.example/oauth"
    }, makeAttempt())).toThrow();
    expect(() => buildMetaOAuthAuthorizationUrl({
      ...config, redirectUri: "http://app.example.test/auth/meta/callback"
    }, makeAttempt())).toThrow();
  });

  it("rejects malformed or duplicate scopes and expired attempts", () => {
    expect(() => buildMetaOAuthAuthorizationUrl({
      ...config, scopes: ["scope one"]
    }, makeAttempt())).toThrow();
    expect(() => buildMetaOAuthAuthorizationUrl({
      ...config, scopes: ["same", "same"]
    }, makeAttempt())).toThrow();
    const expired = createRinovyxMetaOAuthAttempt({
      provider: "instagram_login", tenantId: "tenant-a", initiatingUserId: "user-a",
      now: new Date(Date.now() - 11 * 60 * 1000)
    });
    expect(() => buildMetaOAuthAuthorizationUrl(config, expired)).toThrow();
  });
});
