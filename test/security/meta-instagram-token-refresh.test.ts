import { describe, expect, it } from "vitest";
import {
  MetaInstagramTokenRefreshError,
  refreshMetaInstagramLongLivedToken
} from "../../src/security/meta-instagram-token-refresh.js";

const input = {
  accessToken: "existing-long-lived-token",
  tokenIssuedAt: new Date("2026-12-10T00:00:00.000Z"),
  tokenExpiresAt: new Date("2026-12-20T00:00:00.000Z"),
  now: new Date("2026-12-12T00:00:00.000Z")
};

describe("Meta Instagram long-lived token refresh", () => {
  it("refreshes an unexpired token and returns only the replacement token and expiry", async () => {
    let requested: URL | undefined;
    const fetcher: typeof fetch = async url => {
      requested = new URL(String(url));
      return new Response(JSON.stringify({
        access_token: "refreshed-long-lived-token",
        token_type: "bearer",
        expires_in: 5183944
      }), { status: 200 });
    };
    const result = await refreshMetaInstagramLongLivedToken({ ...input, fetcher });
    expect(requested?.origin).toBe("https://graph.instagram.com");
    expect(requested?.pathname).toBe("/refresh_access_token");
    expect(requested?.searchParams.get("grant_type")).toBe("ig_refresh_token");
    expect(result.accessToken).toBe("refreshed-long-lived-token");
    expect(result.tokenExpiresAt.getTime()).toBeGreaterThan(input.tokenExpiresAt.getTime());
  });

  it("rejects refresh before the token is 24 hours old", async () => {
    let called = false;
    const fetcher: typeof fetch = async () => {
      called = true;
      return new Response("{}");
    };
    await expect(refreshMetaInstagramLongLivedToken({
      ...input, tokenIssuedAt: new Date("2026-12-11T12:00:00.000Z"), fetcher
    })).rejects.toThrow(MetaInstagramTokenRefreshError);
    expect(called).toBe(false);
  });

  it("rejects an already expired token before making a request", async () => {
    let called = false;
    const fetcher: typeof fetch = async () => {
      called = true;
      return new Response("{}");
    };
    await expect(refreshMetaInstagramLongLivedToken({
      ...input, tokenExpiresAt: new Date("2026-12-11T00:00:00.000Z"), fetcher
    })).rejects.toThrow(MetaInstagramTokenRefreshError);
    expect(called).toBe(false);
  });

  it("fails closed on malformed provider responses", async () => {
    const fetcher: typeof fetch = async () => new Response(
      JSON.stringify({ access_token: "new", token_type: "bearer", expires_in: 60 }),
      { status: 200 }
    );
    await expect(refreshMetaInstagramLongLivedToken({ ...input, fetcher }))
      .rejects.toThrow(MetaInstagramTokenRefreshError);
  });

  it("does not expose provider error details", async () => {
    const fetcher: typeof fetch = async () => new Response(
      JSON.stringify({ error: "sensitive provider detail" }), { status: 400 }
    );
    await expect(refreshMetaInstagramLongLivedToken({ ...input, fetcher }))
      .rejects.toThrow("Meta Instagram token refresh failed.");
  });
});
