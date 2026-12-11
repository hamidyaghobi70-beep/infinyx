import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const MAX_TOKEN_BYTES = 16 * 1024;
const IDENTIFIER = /^[A-Za-z0-9._:-]{1,256}$/u;

export type MetaTokenProvider = "instagram_login" | "messenger_api";

export interface MetaTokenKeyring {
  readonly activeVersion: number;
  readonly keys: ReadonlyMap<number, Buffer>;
}

export interface MetaTokenEnvelope {
  readonly keyVersion: number;
  readonly nonce: Buffer;
  readonly ciphertext: Buffer;
  readonly authTag: Buffer;
}

export class MetaTokenCryptoError extends Error {
  constructor() {
    super("Meta token cryptographic operation failed.");
    this.name = "MetaTokenCryptoError";
  }
}

function readKey(keyring: MetaTokenKeyring, version: number): Buffer {
  if (!keyring || !(keyring.keys instanceof Map) ||
      !Number.isSafeInteger(version) || version < 1) {
    throw new MetaTokenCryptoError();
  }
  const key = keyring.keys.get(version);
  if (!Buffer.isBuffer(key) || key.length !== KEY_BYTES) {
    throw new MetaTokenCryptoError();
  }
  return Buffer.from(key);
}

function activeKey(keyring: MetaTokenKeyring): Buffer {
  if (!keyring || !Number.isSafeInteger(keyring.activeVersion) ||
      keyring.activeVersion < 1) throw new MetaTokenCryptoError();
  return readKey(keyring, keyring.activeVersion);
}

function aad(provider: MetaTokenProvider, tenantId: string, accountId: string): Buffer {
  if ((provider !== "instagram_login" && provider !== "messenger_api") ||
      typeof tenantId !== "string" || !IDENTIFIER.test(tenantId) ||
      typeof accountId !== "string" || !IDENTIFIER.test(accountId)) {
    throw new MetaTokenCryptoError();
  }
  return Buffer.from(
    `infinyx:meta-token:v1\0${provider}\0${tenantId}\0${accountId}`,
    "utf8"
  );
}

/**
 * Encrypt provider credentials at rest. The tenant, provider and external
 * account are authenticated as AAD so ciphertext cannot be moved between
 * tenants or Meta accounts. Keys must come from a secret manager, never DB.
 */
export function encryptMetaAccessToken(
  token: string,
  provider: MetaTokenProvider,
  tenantId: string,
  accountId: string,
  keyring: MetaTokenKeyring
): MetaTokenEnvelope {
  const key = activeKey(keyring);
  if (typeof token !== "string" || token.length < 1 ||
      Buffer.byteLength(token, "utf8") > MAX_TOKEN_BYTES ||
      /[\u0000-\u001f\u007f-\u009f]/u.test(token)) {
    throw new MetaTokenCryptoError();
  }
  try {
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv("aes-256-gcm", key, nonce);
    cipher.setAAD(aad(provider, tenantId, accountId));
    const ciphertext = Buffer.concat([
      cipher.update(token, "utf8"),
      cipher.final()
    ]);
    return Object.freeze({
      keyVersion: keyring.activeVersion,
      nonce,
      ciphertext,
      authTag: cipher.getAuthTag()
    });
  } catch {
    throw new MetaTokenCryptoError();
  }
}

export function decryptMetaAccessToken(
  envelope: MetaTokenEnvelope,
  provider: MetaTokenProvider,
  tenantId: string,
  accountId: string,
  keyring: MetaTokenKeyring
): string {
  if (!envelope || !Number.isSafeInteger(envelope.keyVersion) ||
      !Buffer.isBuffer(envelope.nonce) || envelope.nonce.length !== NONCE_BYTES ||
      !Buffer.isBuffer(envelope.authTag) || envelope.authTag.length !== TAG_BYTES ||
      !Buffer.isBuffer(envelope.ciphertext) ||
      envelope.ciphertext.length < 1 || envelope.ciphertext.length > MAX_TOKEN_BYTES) {
    throw new MetaTokenCryptoError();
  }
  const key = readKey(keyring, envelope.keyVersion);
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, envelope.nonce);
    decipher.setAAD(aad(provider, tenantId, accountId));
    decipher.setAuthTag(envelope.authTag);
    return Buffer.concat([
      decipher.update(envelope.ciphertext),
      decipher.final()
    ]).toString("utf8");
  } catch {
    throw new MetaTokenCryptoError();
  }
}
