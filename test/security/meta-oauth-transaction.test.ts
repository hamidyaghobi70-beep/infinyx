import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createRinovyxMetaOAuthAttempt } from "../../src/security/meta-oauth-transaction.js";

describe("RINOVYX Meta OAuth transaction", () => {
  it("creates a random, hashed state and PKCE S256 challenge bound to tenant/user", () => {
    const now = new Date("2026-12-11T00:00:00.000Z");
    const attempt = createRinovyxMetaOAuthAttempt({
      provider: "instagram_login",
      tenantId: "tenant-1",
      initiatingUserId: "user-1",
      now
    });
    expect(attempt.provider).toBe("instagram_login");
    expect(attempt.tenantId).toBe("tenant-1");
    expect(attempt.initiatingUserId).toBe("user-1");
    expect(attempt.state).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(attempt.stateHash).toEqual(createHash("sha256").update(attempt.state, "ascii").digest());
    expect(attempt.codeVerifier).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(attempt.codeChallenge).toBe(
      createHash("sha256").update(attempt.codeVerifier, "ascii").digest("base64url")
    );
    expect(attempt.codeChallengeMethod).toBe("S256");
    expect(attempt.expiresAt.toISOString()).toBe("2026-12-11T00:10:00.000Z");
  });

  it("uses fresh state and verifier for every attempt", () => {
    const input = { provider: "messenger_api" as const, tenantId: "t", initiatingUserId: "u" };
    const first = createRinovyxMetaOAuthAttempt(input);
    const second = createRinovyxMetaOAuthAttempt(input);
    expect(first.state).not.toBe(second.state);
    expect(first.codeVerifier).not.toBe(second.codeVerifier);
  });

  it("rejects invalid provider and unbounded/control-character bindings", () => {
    expect(() => createRinovyxMetaOAuthAttempt({
      provider: "unknown" as never, tenantId: "t", initiatingUserId: "u"
    })).toThrow();
    expect(() => createRinovyxMetaOAuthAttempt({
      provider: "instagram_login", tenantId: "t\n", initiatingUserId: "u"
    })).toThrow();
    expect(() => createRinovyxMetaOAuthAttempt({
      provider: "instagram_login", tenantId: "t", initiatingUserId: ""
    })).toThrow();
  });

  it("rejects an invalid transaction clock", () => {
    expect(() => createRinovyxMetaOAuthAttempt({
      provider: "instagram_login", tenantId: "t", initiatingUserId: "u",
      now: new Date("invalid")
    })).toThrow();
  });
});
