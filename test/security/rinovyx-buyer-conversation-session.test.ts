import { describe, expect, it } from "vitest";
import {
  RINOVYX_BUYER_SESSION_COOKIE,
  RINOVYX_BUYER_SESSION_TTL_SECONDS,
  buildRinovyxBuyerSessionCookie,
  clearRinovyxBuyerSessionCookie,
  digestRinovyxBuyerSessionToken,
  isRinovyxBuyerSessionDigest,
  issueRinovyxBuyerSession
} from "../../src/security/rinovyx-buyer-conversation-session.js";

describe("RINOVYX anonymous buyer session token", () => {
  it("issues independent 256-bit opaque tokens and persists only a SHA-256 digest", () => {
    const now = new Date("2026-12-14T12:00:00.000Z");
    const first = issueRinovyxBuyerSession(now);
    const second = issueRinovyxBuyerSession(now);

    expect(first.token).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(first.token).not.toBe(second.token);
    expect(first.tokenDigest).toMatch(/^[a-f0-9]{64}$/u);
    expect(first.tokenDigest).toBe(digestRinovyxBuyerSessionToken(first.token));
    expect(first.tokenDigest).not.toContain(first.token);
    expect(isRinovyxBuyerSessionDigest(first.tokenDigest)).toBe(true);
    expect(first.expiresAt.toISOString()).toBe("2026-12-15T12:00:00.000Z");
  });

  it("rejects malformed, non-canonical and short tokens", () => {
    expect(digestRinovyxBuyerSessionToken(null)).toBeNull();
    expect(digestRinovyxBuyerSessionToken("short")).toBeNull();
    expect(digestRinovyxBuyerSessionToken("x".repeat(43))).toBeNull();
    expect(isRinovyxBuyerSessionDigest("a".repeat(63))).toBe(false);
    expect(isRinovyxBuyerSessionDigest("g".repeat(64))).toBe(false);
  });

  it("sets a host-only secure HttpOnly cookie with the agreed 24-hour lifetime", () => {
    const session = issueRinovyxBuyerSession();
    const cookie = buildRinovyxBuyerSessionCookie(session.token);

    expect(cookie).toContain(`${RINOVYX_BUYER_SESSION_COOKIE}=${session.token}`);
    expect(cookie).toContain("Path=/");
    expect(cookie).toContain(`Max-Age=${RINOVYX_BUYER_SESSION_TTL_SECONDS}`);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).not.toContain("Domain=");
    expect(clearRinovyxBuyerSessionCookie()).toContain("Max-Age=0");
  });

  it("does not construct a cookie from malformed token input", () => {
    expect(() => buildRinovyxBuyerSessionCookie("not-a-token")).toThrow("valid buyer session token");
  });

  it("rejects invalid issuance dates", () => {
    expect(() => issueRinovyxBuyerSession(new Date(Number.NaN))).toThrow("valid session issuance time");
  });
});
