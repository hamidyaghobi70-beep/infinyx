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
    expect(normalizeIranianBankIdentifier("۶۰۳۷-۹۹۷۸ ۲۸۸۵۲۸۹۱")).toBe("6037997828852891");
    expect(isValidIranianCardNumber("6037997828852891")).toBe(true);
    expect(isValidIranianCardNumber("6037997828852892")).toBe(false);
    expect(isValidIranianIban("IR530170000000364806308008")).toBe(true);
    expect(isValidIranianIban("IR530170000000364806308009")).toBe(false);
  });

  it("requires only the fields belonging to the selected receiving method", () => {
    expect(normalizeAndValidateSellerReceivingDetails({
      method: "cash_on_handoff", accountHolderName: null, cardNumber: null, iban: null
    }).method).toBe("cash_on_handoff");
    expect(normalizeAndValidateSellerReceivingDetails({
      method: "card_to_card", accountHolderName: " Seller Name ", cardNumber: "6037997828852891", iban: null
    }).accountHolderName).toBe("Seller Name");
    expect(normalizeAndValidateSellerReceivingDetails({
      method: "iban_transfer", accountHolderName: "Seller Name", cardNumber: null,
      iban: "IR530170000000364806308008"
    }).iban).toBe("IR530170000000364806308008");
    expect(() => normalizeAndValidateSellerReceivingDetails({
      method: "card_to_card", accountHolderName: "Seller", cardNumber: "6037997828852891",
      iban: "IR530170000000364806308008"
    })).toThrow();
  });

  it("encrypts every secret field with authenticated AES-256-GCM and exposes suffixes only", () => {
    process.env.RINOVYX_SELLER_BANK_DETAILS_ENCRYPTION_KEY = testKey;
    const encrypted = encryptSellerReceivingDetails({
      method: "card_to_card", accountHolderName: "Seller Name",
      cardNumber: "6037997828852891", iban: null
    });
    expect(encrypted.cardNumberCiphertext).toMatch(/^v1\./u);
    expect(encrypted.cardNumberCiphertext).not.toContain("6037997828852891");
    expect(encrypted.cardLastFour).toBe("2891");
    expect(decryptSellerBankField(encrypted.cardNumberCiphertext!, "cardNumber")).toBe("6037997828852891");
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
