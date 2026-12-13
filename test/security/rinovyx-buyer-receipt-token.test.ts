import { describe, expect, it } from "vitest";
import {
  createBuyerReceiptToken,
  decodeBuyerReceiptTokenHmacKey
} from "../../src/security/rinovyx-buyer-receipt-token.js";

describe("RINOVYX buyer receipt token derivation", () => {
  const key = Buffer.alloc(32, 0x6b).toString("base64");
  const context = {
    storefrontSlug: "atelier",
    idempotencyKey: "00000000-0000-4000-8000-000000000001",
    requestDigest: "a".repeat(64)
  };

  it("accepts only canonical 32-byte base64 HMAC keys", () => {
    expect(decodeBuyerReceiptTokenHmacKey(key)).toEqual(Buffer.alloc(32, 0x6b));
    expect(() => decodeBuyerReceiptTokenHmacKey("invalid")).toThrow();
    expect(() => decodeBuyerReceiptTokenHmacKey(Buffer.alloc(16).toString("base64"))).toThrow();
  });

  it("derives a stable 256-bit token for an idempotent request", () => {
    const first = createBuyerReceiptToken(context, key);
    expect(first).toMatch(/^[a-f0-9]{64}$/u);
    expect(createBuyerReceiptToken(context, key)).toBe(first);
  });

  it("binds the token to storefront, idempotency key, request digest and secret", () => {
    const first = createBuyerReceiptToken(context, key);
    expect(createBuyerReceiptToken({ ...context, storefrontSlug: "other-store" }, key)).not.toBe(first);
    expect(createBuyerReceiptToken({ ...context, idempotencyKey: "00000000-0000-4000-8000-000000000002" }, key)).not.toBe(first);
    expect(createBuyerReceiptToken({ ...context, requestDigest: "b".repeat(64) }, key)).not.toBe(first);
    expect(createBuyerReceiptToken(context, Buffer.alloc(32, 0x6c).toString("base64"))).not.toBe(first);
  });

  it("rejects malformed token derivation context", () => {
    expect(() => createBuyerReceiptToken({ ...context, storefrontSlug: "../attacker" }, key)).toThrow();
    expect(() => createBuyerReceiptToken({ ...context, requestDigest: "bad" }, key)).toThrow();
  });
});
