import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const KEY_ENV = "RINOVYX_SELLER_BANK_DETAILS_ENCRYPTION_KEY";
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

export type SellerReceivingMethod = "cash_on_handoff" | "card_to_card" | "iban_transfer";
export type SellerBankField = "accountHolderName" | "cardNumber" | "iban";

export interface NormalizedSellerReceivingDetails {
  readonly method: SellerReceivingMethod;
  readonly accountHolderName: string | null;
  readonly cardNumber: string | null;
  readonly iban: string | null;
}

export interface EncryptedSellerReceivingDetails {
  readonly method: SellerReceivingMethod;
  readonly accountHolderNameCiphertext: string | null;
  readonly cardNumberCiphertext: string | null;
  readonly ibanCiphertext: string | null;
  readonly cardLastFour: string | null;
  readonly ibanLastFour: string | null;
}

export class SellerBankDetailsEncryptionConfigurationError extends Error {
  constructor() {
    super("Seller bank-details encryption is not configured.");
    this.name = "SellerBankDetailsEncryptionConfigurationError";
  }
}

function loadKey(): Buffer {
  const encoded = process.env[KEY_ENV];
  if (typeof encoded !== "string" || !encoded.trim()) {
    throw new SellerBankDetailsEncryptionConfigurationError();
  }
  const key = Buffer.from(encoded.trim(), "base64");
  if (key.length !== KEY_BYTES || key.toString("base64") !== encoded.trim()) {
    throw new SellerBankDetailsEncryptionConfigurationError();
  }
  return key;
}

function normalizeDigits(value: string): string {
  return value
    .replace(/[۰-۹]/gu, digit => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/[٠-٩]/gu, digit => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)));
}

export function normalizeIranianBankIdentifier(value: string): string {
  if (typeof value !== "string") throw new TypeError("Bank identifier must be text.");
  return normalizeDigits(value).replace(/[\s\u200c-]/gu, "").toUpperCase();
}

export function isValidIranianCardNumber(value: string): boolean {
  const card = normalizeIranianBankIdentifier(value);
  if (!/^\d{16}$/u.test(card) || /^(\d)\1{15}$/u.test(card)) return false;
  let sum = 0;
  for (let index = 0; index < card.length; index += 1) {
    let digit = Number(card[index]);
    if (index % 2 === 0) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

export function isValidIranianIban(value: string): boolean {
  const iban = normalizeIranianBankIdentifier(value);
  if (!/^IR\d{24}$/u.test(iban)) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const character of rearranged) {
    const digits = character >= "A" && character <= "Z"
      ? String(character.charCodeAt(0) - 55)
      : character;
    for (const digit of digits) remainder = (remainder * 10 + Number(digit)) % 97;
  }
  return remainder === 1;
}

export function normalizeAndValidateSellerReceivingDetails(
  input: NormalizedSellerReceivingDetails
): NormalizedSellerReceivingDetails {
  if (!input || typeof input !== "object") throw new TypeError("Receiving details are invalid.");
  if (!["cash_on_handoff", "card_to_card", "iban_transfer"].includes(input.method)) {
    throw new TypeError("Receiving method is invalid.");
  }
  if (input.method === "cash_on_handoff") {
    if (input.accountHolderName !== null || input.cardNumber !== null || input.iban !== null) {
      throw new TypeError("Cash handoff must not include bank details.");
    }
    return Object.freeze({ method: input.method, accountHolderName: null, cardNumber: null, iban: null });
  }
  if (typeof input.accountHolderName !== "string") throw new TypeError("Account holder name is required.");
  const holder = input.accountHolderName.trim().normalize("NFC");
  if (holder.length < 2 || holder.length > 160 || /[\u0000-\u001f\u007f]/u.test(holder)) {
    throw new TypeError("Account holder name is invalid.");
  }
  if (input.method === "card_to_card") {
    if (typeof input.cardNumber !== "string" || input.iban !== null) {
      throw new TypeError("Card details are invalid.");
    }
    const card = normalizeIranianBankIdentifier(input.cardNumber);
    if (!isValidIranianCardNumber(card)) throw new TypeError("Iranian card number is invalid.");
    return Object.freeze({ method: input.method, accountHolderName: holder, cardNumber: card, iban: null });
  }
  if (typeof input.iban !== "string" || input.cardNumber !== null) {
    throw new TypeError("IBAN details are invalid.");
  }
  const iban = normalizeIranianBankIdentifier(input.iban);
  if (!isValidIranianIban(iban)) throw new TypeError("Iranian IBAN is invalid.");
  return Object.freeze({ method: input.method, accountHolderName: holder, cardNumber: null, iban });
}

function encryptField(value: string | null, field: SellerBankField, key: Buffer): string | null {
  if (value === null) return null;
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(`rinovyx-seller-bank-details:v1:${field}`, "utf8"));
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"),
    encrypted.toString("base64url")].join(".");
}

export function decryptSellerBankField(ciphertext: string, field: SellerBankField): string {
  const key = loadKey();
  const parts = ciphertext.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") throw new TypeError("Encrypted bank field is malformed.");
  const iv = Buffer.from(parts[1]!, "base64url");
  const tag = Buffer.from(parts[2]!, "base64url");
  const encrypted = Buffer.from(parts[3]!, "base64url");
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES || encrypted.length === 0) {
    throw new TypeError("Encrypted bank field is malformed.");
  }
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAAD(Buffer.from(`rinovyx-seller-bank-details:v1:${field}`, "utf8"));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
}

export function encryptSellerReceivingDetails(
  input: NormalizedSellerReceivingDetails
): EncryptedSellerReceivingDetails {
  const normalized = normalizeAndValidateSellerReceivingDetails(input);
  const key = loadKey();
  return Object.freeze({
    method: normalized.method,
    accountHolderNameCiphertext: encryptField(normalized.accountHolderName, "accountHolderName", key),
    cardNumberCiphertext: encryptField(normalized.cardNumber, "cardNumber", key),
    ibanCiphertext: encryptField(normalized.iban, "iban", key),
    cardLastFour: normalized.cardNumber?.slice(-4) ?? null,
    ibanLastFour: normalized.iban?.slice(-4) ?? null
  });
}
