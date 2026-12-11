import { describe, expect, it } from "vitest";
import {
  exchangeMetaInstagramAuthorizationCode,
  MetaInstagramTokenExchangeError
} from "../../src/security/meta-instagram-token-exchange.js";

const input = {
  code: "one-time-code",
  clientId: "123456789",
  clientSecret: "server-only-secret",
  redirectUri: "https://rinovyx.ir/api/marketing/meta/instagram/callback",
  now: new Date("2026-12-11T00:00:00.000Z")
};

function response(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "content-type": "application/json" }
  });
}

describe("Meta Instagram authorization-code exchange", () => {
  it("exchanges a code and upgrades the token without exposing credentials to the result", async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    const fetcher: typeof fetch = async (url, init) => {
      requests.push({ url: String(url), init });
      if (requests.length === 1) {
        return response({ data: [{
          access_token: "short-lived-token",
          user_id: "123456789012345",
          permissions: "instagram_business_basic,instagram_business_content_publish"
        }] });
      }
      return response({
        access_token: "long-lived-token",
        token_type: "bearer",
        expires_in: 5183944
      });
    };

    const result = await exchangeMetaInstagramAuthorizationCode({ ...input, fetcher });
    expect(result.providerAccountId).toBe("123456789012345");
    expect(result.accessToken).toBe("long-lived-token");
    expect(result.grantedScopes).toEqual([
      "instagram_business_basic",
      "instagram_business_content_publish"
    ]);
    expect(result.tokenExpiresAt.toISOString()).toBe("2027-02-08T23:59:04.000Z");
    expect(requests).toHaveLength(2);
    expect(requests[0]?.url).toBe("https://api.instagram.com/oauth/access_token");
    expect(requests[0]?.init?.method).toBe("POST");
    expect(requests[1]?.url.startsWith("https://graph.instagram.com/access_token?")).toBe(true);
    expect(JSON.stringify(result)).not.toContain(input.clientSecret);
  });

  it("rejects responses that omit the basic permission", async () => {
    const fetcher: typeof fetch = async () => response({
      access_token: "short-token",
      user_id: "123",
      permissions: "instagram_business_content_publish"
    });
    await expect(exchangeMetaInstagramAuthorizationCode({ ...input, fetcher }))
      .rejects.toThrow(MetaInstagramTokenExchangeError);
  });


  it("rejects unknown Instagram permission names even when they share the business prefix", async () => {
    const fetcher: typeof fetch = async () => response({
      access_token: "short-token",
      user_id: "123",
      permissions: "instagram_business_basic,instagram_business_manage_insights"
    });
    await expect(exchangeMetaInstagramAuthorizationCode({ ...input, fetcher }))
      .rejects.toThrow(MetaInstagramTokenExchangeError);
  });
\n  it("rejects ambiguous multi-account token responses", async () => {
    const fetcher: typeof fetch = async () => response({ data: [
      { access_token: "a", user_id: "1", permissions: "instagram_business_basic" },
      { access_token: "b", user_id: "2", permissions: "instagram_business_basic" }
    ] });
    await expect(exchangeMetaInstagramAuthorizationCode({ ...input, fetcher }))
      .rejects.toThrow(MetaInstagramTokenExchangeError);
  });

  it("rejects non-HTTPS callback URIs before any network request", async () => {
    let called = false;
    const fetcher: typeof fetch = async () => { called = true; return response({}); };
    await expect(exchangeMetaInstagramAuthorizationCode({
      ...input, redirectUri: "http://rinovyx.ir/callback", fetcher
    })).rejects.toThrow(MetaInstagramTokenExchangeError);
    expect(called).toBe(false);
  });

  it("fails closed on provider errors and never returns provider error bodies", async () => {
    const fetcher: typeof fetch = async () => new Response(
      JSON.stringify({ error_message: "sensitive provider detail" }),
      { status: 400 }
    );
    await expect(exchangeMetaInstagramAuthorizationCode({ ...input, fetcher }))
      .rejects.toThrow("Meta Instagram token exchange failed.");
  });
});
