import { afterEach, describe, expect, it } from "vitest";
import {
  decryptSellerBankField,
  encryptSellerReceivingDetails,
  isValidIranianCardNumber,
  isValidIranianIban,
  normalizeAndValidateSellerReceivingDetails,
  normalizeIranianBankIdentifier,
  SellerBankDetailsEncryptionConfigurationError
} from "../../src/security/rinovyx-seller-bank-details-encryption.js";

const originalKey = process.env.RINOVYX_SELLER_BANK_DETAILS_ENCRYPTION_KEY;
const testKey = Buffer.alloc(32, 0x37).toString("base64");

afterEach(() => {
  if (originalKey === undefined) delete process.env.RINOVYX_SELLER_BANK_DETAILS_ENCRYPTION_KEY;
  else process.env.RINOVYX_SELLER_BANK_DETAILS_ENCRYPTION_KEY = originalKey;
});

describe("RINOVYX seller receiving details encryption", () => {
  it("normalizes Persian and Arabic digits and validates Iranian identifiers", () => {
    expect(normalizeIranianBankIdentifier("۶۰۳۷-۹۹۷۸ ۲۸۸۵۲۸۹۱")).toBe("6037999309248265");
    expect(isValidIranianCardNumber("6037999309248265")).toBe(true);
    expect(isValidIranianCardNumber("0000000000000000")).toBe(false);
    expect(isValidIranianIban("IR17017000000000000000000000")).toBe(true);
    expect(isValidIranianIban("IR000000000000000000000000")).toBe(false);
  });

  it("requires only the fields belonging to the selected receiving method", () => {
    expect(normalizeAndValidateSellerReceivingDetails({
      method: "cash_on_handoff", accountHolderName: null, cardNumber: null, iban: null
    }).method).toBe("cash_on_handoff");
    expect(normalizeAndValidateSellerReceivingDetails({
      method: "card_to_card", accountHolderName: " Seller Name ", cardNumber: "6037999309248265", iban: null
    }).accountHolderName).toBe("Seller Name");
    expect(normalizeAndValidateSellerReceivingDetails({
      method: "iban_transfer", accountHolderName: "Seller Name", cardNumber: null,
      iban: "IR17017000000000000000000000"
    }).iban).toBe("IR17017000000000000000000000");
    expect(() => normalizeAndValidateSellerReceivingDetails({
      method: "card_to_card", accountHolderName: "Seller", cardNumber: "6037999309248265",
      iban: "IR17017000000000000000000000"
    })).toThrow();
  });

  it("encrypts every secret field with authenticated AES-256-GCM and exposes suffixes only", () => {
    process.env.RINOVYX_SELLER_BANK_DETAILS_ENCRYPTION_KEY = testKey;
    const encrypted = encryptSellerReceivingDetails({
      method: "card_to_card", accountHolderName: "Seller Name",
      cardNumber: "6037999309248265", iban: null
    });
    expect(encrypted.cardNumberCiphertext).toMatch(/^v1\./u);
    expect(encrypted.cardNumberCiphertext).not.toContain("6037999309248265");
    expect(encrypted.cardLastFour).toBe("2891");
    expect(decryptSellerBankField(encrypted.cardNumberCiphertext!, "cardNumber")).toBe("6037999309248265");
    expect(decryptSellerBankField(encrypted.accountHolderNameCiphertext!, "accountHolderName")).toBe("Seller Name");
    expect(() => decryptSellerBankField(encrypted.cardNumberCiphertext!, "iban")).toThrow();
  });

  it("fails closed when the dedicated encryption key is missing or malformed", () => {
    delete process.env.RINOVYX_SELLER_BANK_DETAILS_ENCRYPTION_KEY;
    expect(() => encryptSellerReceivingDetails({
      method: "cash_on_handoff", accountHolderName: null, cardNumber: null, iban: null
    })).toThrow(SellerBankDetailsEncryptionConfigurationError);
    process.env.RINOVYX_SELLER_BANK_DETAILS_ENCRYPTION_KEY = "not-a-key";
    expect(() => encryptSellerReceivingDetails({
      method: "cash_on_handoff", accountHolderName: null, cardNumber: null, iban: null
    })).toThrow(SellerBankDetailsEncryptionConfigurationError);
  });
});
