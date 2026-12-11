import { describe, expect, it } from "vitest";
import {
  createMetaInstagramAuthorizationUrl,
  MetaInstagramAuthorizationConfigurationError
} from "../../src/security/meta-instagram-authorization.js";

const redirectUri = "https://rinovyx.ir/api/marketing/meta/instagram/callback";
const embed = "https://www.instagram.com/oauth/authorize?client_id=instagram-app-123&redirect_uri=" +
  encodeURIComponent(redirectUri) +
  "&response_type=code&scope=instagram_business_basic";

describe("Meta Instagram authorization URL", () => {
  it("uses the dashboard embed and adds only the server-generated state", () => {
    const url = createMetaInstagramAuthorizationUrl({
      dashboardEmbedUrl: embed,
      expectedRedirectUri: redirectUri,
      state: "A".repeat(43)
    });
    expect(url.origin).toBe("https://www.instagram.com");
    expect(url.searchParams.get("client_id")).toBe("instagram-app-123");
    expect(url.searchParams.get("redirect_uri")).toBe(redirectUri);
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("state")).toBe("A".repeat(43));
  });

  it("rejects an unregistered callback or missing basic scope", () => {
    expect(() => createMetaInstagramAuthorizationUrl({
      dashboardEmbedUrl: embed.replace(encodeURIComponent(redirectUri), encodeURIComponent("https://evil.example/callback")),
      expectedRedirectUri: redirectUri,
      state: "A".repeat(43)
    })).toThrow(MetaInstagramAuthorizationConfigurationError);
    expect(() => createMetaInstagramAuthorizationUrl({
      dashboardEmbedUrl: embed.replace("instagram_business_basic", "instagram_business_manage_messages"),
      expectedRedirectUri: redirectUri,
      state: "A".repeat(43)
    })).toThrow(MetaInstagramAuthorizationConfigurationError);
  });

  it("rejects non-Meta hosts, implicit token responses and preexisting state", () => {
    expect(() => createMetaInstagramAuthorizationUrl({
      dashboardEmbedUrl: embed.replace("www.instagram.com", "attacker.example"),
      expectedRedirectUri: redirectUri,
      state: "A".repeat(43)
    })).toThrow();
    expect(() => createMetaInstagramAuthorizationUrl({
      dashboardEmbedUrl: embed.replace("response_type=code", "response_type=token"),
      expectedRedirectUri: redirectUri,
      state: "A".repeat(43)
    })).toThrow();
    expect(() => createMetaInstagramAuthorizationUrl({
      dashboardEmbedUrl: embed + "&state=attacker",
      expectedRedirectUri: redirectUri,
      state: "A".repeat(43)
    })).toThrow();
  });
});
