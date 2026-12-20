import { afterEach, describe, expect, it } from "vitest";
import {
  BuyerContactEncryptionConfigurationError,
  createBuyerContactRequestDigest,
  createBuyerDeliveryConfirmationToken,
  decryptBuyerContactField,
  encryptBuyerContact,
  encryptBuyerContactField
} from "../../src/security/rinovyx-buyer-contact-encryption.js";

const originalKey = process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY;
const testKey = Buffer.alloc(32, 0x5a).toString("base64");

afterEach(() => {
  if (originalKey === undefined) delete process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY;
  else process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY = originalKey;
});

describe("RINOVYX buyer contact encryption", () => {
  it("encrypts and decrypts every contact field using authenticated AES-256-GCM envelopes", () => {
    process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY = testKey;
    const fields = {
      name: "Synthetic Buyer",
      email: "buyer@example.test",
      phone: "+989120000001",
      notes: "",
      address: "خیابان نمونه، پلاک ۱۲",
      postalCode: "1234567890"
    };
    const encrypted = encryptBuyerContact(fields);
    expect(encrypted.name).toMatch(/^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]+$/u);
    expect(encrypted.name).not.toContain(fields.name);
    expect(decryptBuyerContactField(encrypted.name, "name")).toBe(fields.name);
    expect(() => decryptBuyerContactField(encrypted.name, "email")).toThrow();
    expect(decryptBuyerContactField(encrypted.email, "email")).toBe(fields.email);
    expect(decryptBuyerContactField(encrypted.phone, "phone")).toBe(fields.phone);
    expect(decryptBuyerContactField(encrypted.notes, "notes")).toBe("");
    expect(decryptBuyerContactField(encrypted.address, "address")).toBe(fields.address);
    expect(decryptBuyerContactField(encrypted.postalCode, "postalCode")).toBe(fields.postalCode);
  });

  it("rejects tampered ciphertext instead of returning unauthenticated plaintext", () => {
    process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY = testKey;
    const encrypted = encryptBuyerContactField("buyer@example.test", "email")!;
    const parts = encrypted.split(".");
    parts[2] = (parts[2]![0] === "A" ? "B" : "A") + parts[2]!.slice(1);
    expect(() => decryptBuyerContactField(parts.join("."), "email")).toThrow();
  });

  it("fails closed when the encryption key is missing or malformed", () => {
    delete process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY;
    expect(() => encryptBuyerContactField("buyer", "name")).toThrow(BuyerContactEncryptionConfigurationError);
    process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY = "not-a-key";
    expect(() => encryptBuyerContactField("buyer", "name")).toThrow(BuyerContactEncryptionConfigurationError);
  });

  it("derives a stable, order-bound delivery token from the server secret", () => {
    process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY = testKey;
    const token = createBuyerDeliveryConfirmationToken("00000000-0000-4000-8000-000000000001", "order-intent-key-000001");
    expect(token).toMatch(/^[a-f0-9]{64}$/u);
    expect(createBuyerDeliveryConfirmationToken("00000000-0000-4000-8000-000000000001", "order-intent-key-000001")).toBe(token);
    expect(createBuyerDeliveryConfirmationToken("00000000-0000-4000-8000-000000000002", "order-intent-key-000001")).not.toBe(token);
    expect(createBuyerDeliveryConfirmationToken("00000000-0000-4000-8000-000000000001", "order-intent-key-000002")).not.toBe(token);
    expect(() => createBuyerDeliveryConfirmationToken("not-a-uuid", "order-intent-key-000001")).toThrow(TypeError);
  });

  it("uses a keyed stable digest for idempotency without storing a plain contact hash", () => {
    process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY = testKey;
    const payload = { name: "Buyer", phone: "+989120000001", items: [{ productId: "p1", quantity: 1 }] };
    const digest = createBuyerContactRequestDigest(payload);
    expect(digest).toMatch(/^[a-f0-9]{64}$/u);
    expect(digest).not.toContain("Buyer");
    expect(createBuyerContactRequestDigest(payload)).toBe(digest);
    expect(createBuyerContactRequestDigest({ ...payload, phone: "+989120000002" })).not.toBe(digest);
  });
});
