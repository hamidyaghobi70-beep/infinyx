import { describe, expect, it } from "vitest";
import {
  openMetaOAuthBrowserBinding,
  sealMetaOAuthBrowserBinding,
  type MetaOAuthBrowserBinding
} from "../../src/security/meta-oauth-browser-binding.js";

const key = Buffer.alloc(32, 41);
const now = new Date("2026-12-11T10:00:00.000Z");
const binding: MetaOAuthBrowserBinding = {
  state: "A".repeat(43),
  tenantId: "tenant-123",
  initiatingUserId: "11111111-1111-4111-8111-111111111111",
  sessionBindingDigest: "a".repeat(64),
  expiresAt: Math.floor(now.getTime() / 1000) + 600
};
const expected = {
  userId: binding.initiatingUserId,
  sessionBindingDigest: binding.sessionBindingDigest
};

describe("Meta OAuth encrypted browser binding", () => {
  it("round-trips tenant, state and same-session binding", () => {
    const sealed = sealMetaOAuthBrowserBinding(binding, key, now);
    expect(sealed).not.toContain(binding.tenantId);
    expect(sealed).not.toContain(binding.state);
    expect(openMetaOAuthBrowserBinding(sealed, key, expected, now)).toEqual(binding);
  });

  it("rejects a different authenticated user or browser session", () => {
    const sealed = sealMetaOAuthBrowserBinding(binding, key, now);
    expect(() => openMetaOAuthBrowserBinding(sealed, key, {
      ...expected, userId: "22222222-2222-4222-8222-222222222222"
    }, now)).toThrow();
    expect(() => openMetaOAuthBrowserBinding(sealed, key, {
      ...expected, sessionBindingDigest: "b".repeat(64)
    }, now)).toThrow();
  });

  it("rejects tampering, wrong keys and malformed encodings", () => {
    const sealed = sealMetaOAuthBrowserBinding(binding, key, now);
    const changed = Buffer.from(sealed, "base64url");
    changed[changed.length - 1] ^= 1;
    expect(() => openMetaOAuthBrowserBinding(changed.toString("base64url"), key, expected, now)).toThrow();
    expect(() => openMetaOAuthBrowserBinding(sealed, Buffer.alloc(32, 42), expected, now)).toThrow();
    expect(() => openMetaOAuthBrowserBinding("not-a-token!", key, expected, now)).toThrow();
  });

  it("rejects expired, overlong and malformed bindings", () => {
    const expired = { ...binding, expiresAt: Math.floor(now.getTime() / 1000) };
    expect(() => sealMetaOAuthBrowserBinding(expired, key, now)).toThrow();
    expect(() => sealMetaOAuthBrowserBinding({
      ...binding, expiresAt: Math.floor(now.getTime() / 1000) + 601
    }, key, now)).toThrow();
    expect(() => sealMetaOAuthBrowserBinding({
      ...binding, state: "invalid"
    }, key, now)).toThrow();
  });
});
