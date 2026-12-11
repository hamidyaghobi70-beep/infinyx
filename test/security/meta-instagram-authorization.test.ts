import { describe, expect, it } from "vitest";
import {
  createMetaInstagramAuthorizationUrl,
  MetaInstagramAuthorizationConfigurationError
} from "../../src/security/meta-instagram-authorization.js";

const redirectUri = "https://rinovyx.ir/api/integrations/meta/instagram/callback";
const embed = "https://www.instagram.com/oauth/authorize?client_id=123456789012345&redirect_uri=" +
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
    expect(url.searchParams.get("client_id")).toBe("123456789012345");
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

  it("requests only basic account scope until separate capabilities are approved", () => {
    const expanded = embed + "&scope=instagram_business_basic%2Cinstagram_business_manage_messages";
    expect(() => createMetaInstagramAuthorizationUrl({
      dashboardEmbedUrl: expanded,
      expectedRedirectUri: redirectUri,
      state: "A".repeat(43)
    })).toThrow(MetaInstagramAuthorizationConfigurationError);
  });

  it("rejects non-numeric app ids and permissions outside the documented Business Login set", () => {
    expect(() => createMetaInstagramAuthorizationUrl({
      dashboardEmbedUrl: embed.replace("123456789012345", "not-numeric"),
      expectedRedirectUri: redirectUri,
      state: "A".repeat(43)
    })).toThrow();
    expect(() => createMetaInstagramAuthorizationUrl({
      dashboardEmbedUrl: embed.replace("instagram_business_basic", "instagram_business_manage_insights"),
      expectedRedirectUri: redirectUri,
      state: "A".repeat(43)
    })).toThrow();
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
