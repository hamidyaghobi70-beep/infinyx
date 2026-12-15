import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type {
  MemoryAddress,
  VersionedMemoryDeleteResult,
  VersionedMemoryPort,
  VersionedMemoryRead,
  VersionedMemoryWriteResult
} from "./contracts.js";

const ALGORITHM = "aes-256-gcm";
const FORMAT = "rinovyx-memory";
const FORMAT_VERSION = 1;
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

export interface MemoryEncryptionKey {
  readonly keyId: string;
  /** Exactly 32 bytes. The caller retains responsibility for secure key custody. */
  readonly key: Uint8Array;
}

export interface MemoryEncryptionKeyProvider {
  /** Returns the key used for new writes. */
  getActiveKey(): MemoryEncryptionKey;
  /** Returns a historical key by ID, or null when it is unavailable. */
  getKey(keyId: string): Uint8Array | null;
}

interface EncryptedEnvelope {
  readonly format: typeof FORMAT;
  readonly version: typeof FORMAT_VERSION;
  readonly algorithm: typeof ALGORITHM;
  readonly keyId: string;
  readonly iv: string;
  readonly tag: string;
  readonly ciphertext: string;
}

/**
 * Authenticated encryption decorator for a durable versioned memory store.
 *
 * AES-256-GCM protects values at rest and binds ciphertext to its exact
 * (namespace,key) address as AAD. The provider is injected: this class never
 * writes keys to disk, reads environment variables, or contacts a remote KMS.
 *
 * Keep old keys available for reads during rotation. New writes always use the
 * active key. This adapter does not perform background re-encryption.
 */
export class EncryptedVersionedMemoryStore implements VersionedMemoryPort {
  readonly #store: VersionedMemoryPort;
  readonly #keys: MemoryEncryptionKeyProvider;

  constructor(store: VersionedMemoryPort, keys: MemoryEncryptionKeyProvider) {
    if (!hasMethods(store, ["read", "write", "delete", "readVersioned", "writeIf", "deleteIf"])) {
      throw new TypeError("A complete VersionedMemoryPort is required.");
    }
    if (!hasMethods(keys, ["getActiveKey", "getKey"])) {
      throw new TypeError("A MemoryEncryptionKeyProvider is required.");
    }
    this.#store = store;
    this.#keys = keys;
    Object.freeze(this);
  }

  async read(address: MemoryAddress): Promise<unknown | null> {
    const value = await this.#store.read(address);
    return value === null ? null : this.#decrypt(address, value);
  }

  async write(address: MemoryAddress, value: unknown): Promise<void> {
    await this.#store.write(address, this.#encrypt(address, value));
  }

  async delete(address: MemoryAddress): Promise<void> {
    await this.#store.delete(address);
  }

  async readVersioned(address: MemoryAddress): Promise<VersionedMemoryRead> {
    const result = await this.#store.readVersioned(address);
    if (!result.exists) return result;
    return {
      exists: true,
      value: this.#decrypt(address, result.value),
      version: result.version
    };
  }

  async writeIf(
    address: MemoryAddress,
    value: unknown,
    expectedVersion: number
  ): Promise<VersionedMemoryWriteResult> {
    return this.#store.writeIf(address, this.#encrypt(address, value), expectedVersion);
  }

  async deleteIf(
    address: MemoryAddress,
    expectedVersion: number
  ): Promise<VersionedMemoryDeleteResult> {
    return this.#store.deleteIf(address, expectedVersion);
  }

  #encrypt(address: MemoryAddress, value: unknown): EncryptedEnvelope {
    const active = this.#keys.getActiveKey();
    const key = validateKey(active?.keyId, active?.key);
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, key, iv);
    cipher.setAAD(addressAad(address, active.keyId));
    const plaintext = Buffer.from(JSON.stringify(value), "utf8");
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return Object.freeze({
      format: FORMAT,
      version: FORMAT_VERSION,
      algorithm: ALGORITHM,
      keyId: active.keyId,
      iv: iv.toString("base64url"),
      tag: cipher.getAuthTag().toString("base64url"),
      ciphertext: ciphertext.toString("base64url")
    });
  }

  #decrypt(address: MemoryAddress, value: unknown): unknown {
    if (!isEnvelope(value)) throw new Error("Encrypted memory record is invalid or unsupported.");
    const rawKey = this.#keys.getKey(value.keyId);
    if (rawKey === null) throw new Error("Encrypted memory key is unavailable.");
    const key = validateKey(value.keyId, rawKey);
    const iv = decodeBase64Url(value.iv, IV_BYTES);
    const tag = decodeBase64Url(value.tag, TAG_BYTES);
    const ciphertext = decodeBase64Url(value.ciphertext);
    const decipher = createDecipheriv(ALGORITHM, key, iv);
    decipher.setAAD(addressAad(address, value.keyId));
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return JSON.parse(plaintext.toString("utf8")) as unknown;
  }
}

function addressAad(address: MemoryAddress, keyId: string): Buffer {
  if (!address || typeof address.namespace !== "string" || typeof address.key !== "string") {
    throw new TypeError("A valid memory address is required.");
  }
  return Buffer.from(JSON.stringify([FORMAT, FORMAT_VERSION, keyId, address.namespace, address.key]), "utf8");
}

function validateKey(keyId: unknown, key: unknown): Buffer {
  if (typeof keyId !== "string" || keyId.trim().length === 0 || keyId.length > 128 ||
      /[\u0000-\u001f\u007f-\u009f]/u.test(keyId)) {
    throw new TypeError("Memory encryption key ID is invalid.");
  }
  if (!(key instanceof Uint8Array) || key.byteLength !== KEY_BYTES) {
    throw new TypeError("Memory encryption keys must contain exactly 32 bytes.");
  }
  return Buffer.from(key);
}

function isEnvelope(value: unknown): value is EncryptedEnvelope {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return item.format === FORMAT &&
    item.version === FORMAT_VERSION &&
    item.algorithm === ALGORITHM &&
    typeof item.keyId === "string" &&
    typeof item.iv === "string" &&
    typeof item.tag === "string" &&
    typeof item.ciphertext === "string";
}

function decodeBase64Url(value: string, exactBytes?: number): Buffer {
  if (!/^[A-Za-z0-9_-]*$/u.test(value)) throw new Error("Encrypted memory encoding is invalid.");
  const decoded = Buffer.from(value, "base64url");
  if (decoded.toString("base64url") !== value || (exactBytes !== undefined && decoded.byteLength !== exactBytes)) {
    throw new Error("Encrypted memory encoding is invalid.");
  }
  return decoded;
}

function hasMethods(value: unknown, names: readonly string[]): boolean {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return names.every(name => typeof record[name] === "function");
}
