import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyMetaWebhookSignature } from "../../src/security/meta-webhook-signature.js";

const secret = "test-meta-app-secret-with-at-least-32-bytes";
const body = Buffer.from('{"object":"instagram","entry":[{"id":"123"}]}', "utf8");
const signature = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

describe("Meta webhook signature verification", () => {
  it("accepts a valid signature over the exact raw body", () => {
    expect(verifyMetaWebhookSignature(body, signature, secret)).toBe(true);
  });

  it("rejects a changed body and malformed or missing signatures", () => {
    expect(verifyMetaWebhookSignature(Buffer.from(body.toString() + " "), signature, secret)).toBe(false);
    expect(verifyMetaWebhookSignature(body, undefined, secret)).toBe(false);
    expect(verifyMetaWebhookSignature(body, "sha1=" + signature.slice(7), secret)).toBe(false);
    expect(verifyMetaWebhookSignature(body, "sha256=xyz", secret)).toBe(false);
  });

  it("rejects short secrets and oversized request bodies", () => {
    expect(verifyMetaWebhookSignature(body, signature, "short")).toBe(false);
    expect(verifyMetaWebhookSignature(Buffer.alloc(1024 * 1024 + 1), signature, secret)).toBe(false);
  });

  it("does not accept a signature calculated with another app secret", () => {
    const wrong = createHmac("sha256", "another-app-secret-that-is-long-enough")
      .update(body).digest("hex");
    expect(verifyMetaWebhookSignature(body, `sha256=${wrong}`, secret)).toBe(false);
  });
});
