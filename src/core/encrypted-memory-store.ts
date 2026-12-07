import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import type { MemoryAddress, VersionedMemoryDeleteResult, VersionedMemoryPort, VersionedMemoryRead, VersionedMemoryWriteResult } from "./contracts.js";

const VERSION = 1 as const;
const AES_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const MAX_PLAINTEXT_BYTES = 64 * 1024;
const MAX_ENVELOPE_BYTES = 96 * 1024;
const MAX_ADDRESS_BYTES = 2048;
const MAX_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_CLOCK_SKEW_MS = 60_000;
const EXPIRED_DELETE_RETRIES = 4;

export type EncryptedMemoryErrorCode =
  | "MEMORY_ENCRYPTION_CONFIGURATION_INVALID"
  | "MEMORY_RECORD_REJECTED"
  | "MEMORY_CRYPTO_FAILURE"
  | "MEMORY_NONCE_BUDGET_UNAVAILABLE"
  | "MEMORY_INDEX_KEY_MISMATCH"
  | "MEMORY_EXPIRED_RECORD_CONTENTION";

export class EncryptedMemoryStoreError extends Error {
  readonly code: EncryptedMemoryErrorCode;
  constructor(code: EncryptedMemoryErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "EncryptedMemoryStoreError";
    this.code = code;
  }
}

export interface MemoryEncryptionKey { readonly keyId: string; readonly key: Uint8Array; }
export interface MemoryIndexKey { readonly keyId: string; readonly key: Uint8Array; }

export interface MemoryEncryptionKeyProvider {
  getActiveEncryptionKey(): Promise<MemoryEncryptionKey>;
  getEncryptionKey(keyId: string): Promise<Uint8Array | undefined>;
  getIndexKey(): Promise<MemoryIndexKey>;
}

/**
 * Must reserve one invocation durably and irreversibly across every instance.
 * Rollback, quota exhaustion, or uncertainty must reject. No in-memory allocator
 * is supplied; this interface is not a substitute for a reviewed global authority.
 */
export interface MemoryNonceBudgetPort {
  /** Atomically reserve one invocation and conservative aggregate GCM block usage for these byte lengths. */
  reserve(keyId: string, usage: { readonly plaintextBytes: number; readonly aadBytes: number }): Promise<void>;
}

export interface MemoryRecordTypeDefinition {
  readonly type: string;
  /** Must reject sensitive, personal, financial, health, raw-message and unknown payloads. */
  readonly validatePayload: (payload: unknown) => boolean;
}

export interface MemoryRecordEnvelope<T = unknown> {
  readonly version: 1;
  readonly recordType: string;
  readonly classification: "operational-nonsensitive";
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly payload: T;
}

export interface MemoryMaintenancePort extends VersionedMemoryPort {
  listAddresses(limit: number, after?: MemoryAddress): Promise<readonly MemoryAddress[]>;
}

export interface MemoryExpirySweepResult {
  readonly scanned: number;
  readonly deleted: number;
  readonly nextAfter?: MemoryAddress;
}

export interface EncryptedMemoryStoreOptions {
  readonly store: MemoryMaintenancePort;
  readonly keys: MemoryEncryptionKeyProvider;
  readonly nonceBudget: MemoryNonceBudgetPort;
  /** Pinned host configuration. Online index-key rotation is intentionally unsupported. */
  readonly expectedIndexKeyId: string;
  /** Empty by default: every write is rejected until a specific type is approved. */
  readonly recordTypes?: readonly MemoryRecordTypeDefinition[];
  readonly maxTtlMs?: number;
  readonly now?: () => number;
}

interface StoredEnvelope {
  readonly v: 1;
  readonly keyId: string;
  readonly indexKeyId: string;
  readonly iv: string;
  readonly ciphertext: string;
  readonly tag: string;
}
interface OpaqueTarget {
  readonly address: MemoryAddress;
  readonly indexKeyId: string;
  readonly indexKey: Buffer;
}

/**
 * AES-256-GCM persistence decorator. It encrypts the serialized JSON string
 * produced by GuardedMemoryPort and replaces plaintext namespace/key values with
 * domain-separated HMAC-SHA-256 tokens. It requires externally managed keys and
 * a durable aggregate nonce-budget authority; it has no unsafe local fallback.
 */
export class EncryptedMemoryStore implements VersionedMemoryPort {
  readonly #store: MemoryMaintenancePort;
  readonly #keys: MemoryEncryptionKeyProvider;
  readonly #nonceBudget: MemoryNonceBudgetPort;
  readonly #indexKeyId: string;
  readonly #recordTypes: ReadonlyMap<string, MemoryRecordTypeDefinition>;
  readonly #maxTtlMs: number;
  readonly #now: () => number;

  constructor(options: EncryptedMemoryStoreOptions) {
    if (!options || typeof options !== "object" ||
        !hasMethods(options.store, ["read", "write", "delete", "readVersioned", "writeIf", "deleteIf", "listAddresses"]) ||
        !hasMethods(options.keys, ["getActiveEncryptionKey", "getEncryptionKey", "getIndexKey"]) ||
        !hasMethods(options.nonceBudget, ["reserve"]) ||
        !isKeyId(options.expectedIndexKeyId)) {
      throw new EncryptedMemoryStoreError("MEMORY_ENCRYPTION_CONFIGURATION_INVALID", "Complete storage, key, nonce-budget, and pinned index-key dependencies are required.");
    }
    const maxTtlMs = options.maxTtlMs ?? MAX_TTL_MS;
    if (!Number.isSafeInteger(maxTtlMs) || maxTtlMs <= 0 || maxTtlMs > MAX_TTL_MS) {
      throw new EncryptedMemoryStoreError("MEMORY_ENCRYPTION_CONFIGURATION_INVALID", "Maximum record TTL must be between 1 ms and 30 days.");
    }
    const definitions = options.recordTypes ?? [];
    if (!Array.isArray(definitions)) throw new EncryptedMemoryStoreError("MEMORY_ENCRYPTION_CONFIGURATION_INVALID", "Record type definitions must be an array.");
    const types = new Map<string, MemoryRecordTypeDefinition>();
    for (const item of definitions) {
      if (!item || !isRecordType(item.type) || typeof item.validatePayload !== "function" || types.has(item.type)) {
        throw new EncryptedMemoryStoreError("MEMORY_ENCRYPTION_CONFIGURATION_INVALID", "Record type definitions must have unique identifiers and validators.");
      }
      types.set(item.type, Object.freeze({ type: item.type, validatePayload: item.validatePayload }));
    }
    this.#store = options.store;
    this.#keys = options.keys;
    this.#nonceBudget = options.nonceBudget;
    this.#indexKeyId = options.expectedIndexKeyId;
    this.#recordTypes = types;
    this.#maxTtlMs = maxTtlMs;
    this.#now = options.now ?? Date.now;
    Object.freeze(this);
  }

  async read(address: MemoryAddress): Promise<unknown | null> {
    const result = await this.readVersioned(address);
    return result.exists ? result.value : null;
  }

  async write(address: MemoryAddress, value: unknown): Promise<void> {
    const plaintext = requireRecord(value, this.#recordTypes, this.#now(), this.#maxTtlMs, false);
    const target = await this.#target(address);
    try { await this.#store.write(target.address, await this.#encrypt(plaintext, target)); }
    finally { target.indexKey.fill(0); }
  }

  async delete(address: MemoryAddress): Promise<void> {
    const target = await this.#target(address);
    try { await this.#store.delete(target.address); }
    finally { target.indexKey.fill(0); }
  }

  async readVersioned(address: MemoryAddress): Promise<VersionedMemoryRead> {
    const target = await this.#target(address);
    try {
      for (let attempt = 0; attempt < EXPIRED_DELETE_RETRIES; attempt += 1) {
        const snapshot = await this.#store.readVersioned(target.address);
        if (!snapshot.exists) return snapshot;
        if (typeof snapshot.value !== "string") throw cryptoError("Stored row is not a serialized encrypted envelope.");
        const plaintext = await this.#decrypt(snapshot.value, target);
        const record = parseRecord(plaintext, this.#recordTypes, this.#maxTtlMs, this.#now(), true);
        if (Date.parse(record.expiresAt) > this.#now()) {
          return { exists: true, value: plaintext, version: snapshot.version };
        }
        const deleted = await this.#store.deleteIf(target.address, snapshot.version);
        if (deleted.status === "deleted" || deleted.status === "not_found") {
          return { exists: false, version: deleted.version };
        }
        // A concurrent writer won; re-read it rather than returning stale data.
      }
      throw new EncryptedMemoryStoreError("MEMORY_EXPIRED_RECORD_CONTENTION", "Expired record could not be retired under concurrent writes.");
    } finally { target.indexKey.fill(0); }
  }

  async writeIf(address: MemoryAddress, value: unknown, expectedVersion: number): Promise<VersionedMemoryWriteResult> {
    assertVersion(expectedVersion);
    const plaintext = requireRecord(value, this.#recordTypes, this.#now(), this.#maxTtlMs, false);
    const target = await this.#target(address);
    try {
      // A reservation is consumed even if the subsequent CAS conflicts or encryption fails.
      const encrypted = await this.#encrypt(plaintext, target);
      return await this.#store.writeIf(target.address, encrypted, expectedVersion);
    } finally { target.indexKey.fill(0); }
  }

  async deleteIf(address: MemoryAddress, expectedVersion: number): Promise<VersionedMemoryDeleteResult> {
    assertVersion(expectedVersion);
    const target = await this.#target(address);
    try { return await this.#store.deleteIf(target.address, expectedVersion); }
    finally { target.indexKey.fill(0); }
  }

  /**
   * Bounded expiry sweep over opaque backing addresses. The returned cursor is
   * also opaque and can be persisted by a maintenance scheduler between pages.
   * Conflicting concurrent writes are left for the next sweep; no stale delete occurs.
   */
  async sweepExpired(limit = 500, after?: MemoryAddress): Promise<MemoryExpirySweepResult> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1_000) {
      throw new RangeError("Memory expiry sweep page size must be from 1 to 1000.");
    }
    const addresses = await this.#store.listAddresses(limit, after);
    if (!Array.isArray(addresses)) throw cryptoError("Memory maintenance backend returned an invalid address page.");
    if (addresses.length === 0) return { scanned: 0, deleted: 0 };

    let material: MemoryIndexKey;
    try { material = await this.#keys.getIndexKey(); }
    catch (cause) { throw new EncryptedMemoryStoreError("MEMORY_CRYPTO_FAILURE", "Memory index key is unavailable for expiry maintenance.", { cause }); }
    if (!material || material.keyId !== this.#indexKeyId || !isKeyBytes(material.key, AES_BYTES)) {
      throw new EncryptedMemoryStoreError("MEMORY_INDEX_KEY_MISMATCH", "Expiry maintenance index key does not match the pinned configuration.");
    }
    const indexKey = Buffer.from(material.key);
    let scanned = 0;
    let deleted = 0;
    try {
      for (const address of addresses) {
        const target: OpaqueTarget = {
          address,
          indexKeyId: material.keyId,
          indexKey: Buffer.from(indexKey)
        };
        try {
          const snapshot = await this.#store.readVersioned(address);
          if (!snapshot.exists) continue;
          if (typeof snapshot.value !== "string") throw cryptoError("Maintenance encountered a non-envelope memory row.");
          const plaintext = await this.#decrypt(snapshot.value, target);
          const record = parseRecord(plaintext, this.#recordTypes, this.#maxTtlMs, this.#now(), true);
          scanned += 1;
          if (Date.parse(record.expiresAt) <= this.#now()) {
            const result = await this.#store.deleteIf(address, snapshot.version);
            if (result.status === "deleted") deleted += 1;
          }
        } finally {
          target.indexKey.fill(0);
        }
      }
      const last = addresses[addresses.length - 1];
      if (addresses.length === limit && last) return { scanned, deleted, nextAfter: last };
      return { scanned, deleted };
    } finally {
      indexKey.fill(0);
    }
  }

  async #target(address: MemoryAddress): Promise<OpaqueTarget> {
    const candidate = address as Partial<MemoryAddress> | null | undefined;
    let namespace: unknown;
    let key: unknown;
    try {
      namespace = candidate?.namespace;
      key = candidate?.key;
    } catch { throw recordError("Memory address is invalid."); }
    if (!isAddressPart(namespace) || !isAddressPart(key)) throw recordError("Memory address is invalid.");

    let material: MemoryIndexKey;
    try { material = await this.#keys.getIndexKey(); }
    catch (cause) { throw new EncryptedMemoryStoreError("MEMORY_CRYPTO_FAILURE", "Memory index key is unavailable.", { cause }); }
    if (!material || material.keyId !== this.#indexKeyId || !isKeyBytes(material.key, AES_BYTES)) {
      throw new EncryptedMemoryStoreError("MEMORY_INDEX_KEY_MISMATCH", "Index key ID or material differs from the pinned configuration.");
    }
    const indexKey = Buffer.from(material.key);
    return {
      address: {
        namespace: addressToken(indexKey, "namespace", namespace),
        key: addressToken(indexKey, "key", key)
      },
      indexKeyId: material.keyId,
      indexKey
    };
  }

  async #encrypt(plaintext: string, target: OpaqueTarget): Promise<string> {
    const bytes = Buffer.from(plaintext, "utf8");
    if (bytes.byteLength > MAX_PLAINTEXT_BYTES) throw recordError("Serialized record exceeds the 64 KiB limit.");
    let active: MemoryEncryptionKey;
    try { active = await this.#keys.getActiveEncryptionKey(); }
    catch (cause) { bytes.fill(0); throw new EncryptedMemoryStoreError("MEMORY_CRYPTO_FAILURE", "Active encryption key is unavailable.", { cause }); }
    if (!active || !isKeyId(active.keyId) || !isKeyBytes(active.key, AES_BYTES)) {
      bytes.fill(0);
      throw new EncryptedMemoryStoreError("MEMORY_ENCRYPTION_CONFIGURATION_INVALID", "Active AES-256 key material is invalid.");
    }
    const key = Buffer.from(active.key);
    if (key.equals(target.indexKey)) {
      key.fill(0);
      bytes.fill(0);
      throw new EncryptedMemoryStoreError("MEMORY_ENCRYPTION_CONFIGURATION_INVALID", "Encryption and index keys must be distinct key material.");
    }
    try {
      const associatedData = aad(active.keyId, target.indexKeyId, target.address);
      try { await this.#nonceBudget.reserve(active.keyId, { plaintextBytes: bytes.byteLength, aadBytes: associatedData.byteLength }); }
      catch (cause) { throw new EncryptedMemoryStoreError("MEMORY_NONCE_BUDGET_UNAVAILABLE", "Durable nonce reservation failed; encryption was refused.", { cause }); }
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: TAG_BYTES });
      cipher.setAAD(associatedData);
      const ciphertext = Buffer.concat([cipher.update(bytes), cipher.final()]);
      const envelope: StoredEnvelope = {
        v: VERSION, keyId: active.keyId, indexKeyId: target.indexKeyId,
        iv: iv.toString("base64url"), ciphertext: ciphertext.toString("base64url"),
        tag: cipher.getAuthTag().toString("base64url")
      };
      const serialized = JSON.stringify(envelope);
      if (Buffer.byteLength(serialized, "utf8") > MAX_ENVELOPE_BYTES) throw recordError("Encrypted envelope exceeds the 96 KiB limit.");
      return serialized;
    } catch (cause) {
      if (cause instanceof EncryptedMemoryStoreError) throw cause;
      throw new EncryptedMemoryStoreError("MEMORY_CRYPTO_FAILURE", "Memory encryption failed.", { cause });
    } finally { key.fill(0); bytes.fill(0); }
  }

  async #decrypt(serialized: string, target: OpaqueTarget): Promise<string> {
    if (Buffer.byteLength(serialized, "utf8") > MAX_ENVELOPE_BYTES) throw cryptoError("Stored envelope exceeds the 96 KiB limit.");
    const envelope = parseStoredEnvelope(serialized);
    if (envelope.indexKeyId !== target.indexKeyId) throw new EncryptedMemoryStoreError("MEMORY_INDEX_KEY_MISMATCH", "Envelope index key ID mismatch.");
    let keyBytes: Uint8Array | undefined;
    try { keyBytes = await this.#keys.getEncryptionKey(envelope.keyId); }
    catch (cause) { throw new EncryptedMemoryStoreError("MEMORY_CRYPTO_FAILURE", "Historical encryption key is unavailable.", { cause }); }
    if (!keyBytes || !isKeyBytes(keyBytes, AES_BYTES)) throw cryptoError("Historical encryption key is missing or invalid.");
    const key = Buffer.from(keyBytes);
    try {
      if (key.equals(target.indexKey)) throw cryptoError("Encryption and index keys must be distinct key material.");
      const iv = decode(envelope.iv, IV_BYTES);
      const ciphertext = decode(envelope.ciphertext);
      const tag = decode(envelope.tag, TAG_BYTES);
      const decipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: TAG_BYTES });
      decipher.setAAD(aad(envelope.keyId, envelope.indexKeyId, target.address));
      decipher.setAuthTag(tag);
      const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      try {
        const decoded = new TextDecoder("utf-8", { fatal: true }).decode(plaintext);
        requireRecord(decoded, this.#recordTypes, this.#now(), this.#maxTtlMs, true);
        return decoded;
      } finally { plaintext.fill(0); }
    } catch (cause) {
      if (cause instanceof EncryptedMemoryStoreError) throw cause;
      throw new EncryptedMemoryStoreError("MEMORY_CRYPTO_FAILURE", "Memory authentication or decryption failed.", { cause });
    } finally { key.fill(0); }
  }
}

/** Build an allowlist-ready envelope with a seven-day default expiry. */
export function createMemoryRecordEnvelope<T>(
  recordType: string,
  payload: T,
  options: { readonly now?: number; readonly ttlMs?: number } = {}
): MemoryRecordEnvelope<T> {
  const now = options.now ?? Date.now();
  const ttl = options.ttlMs ?? DEFAULT_TTL_MS;
  if (!isRecordType(recordType) || !Number.isSafeInteger(now) || now < 0 || !Number.isSafeInteger(ttl) || ttl <= 0 || ttl > MAX_TTL_MS || !Number.isFinite(new Date(now + ttl).getTime())) {
    throw recordError("Record type, creation time, or TTL is invalid.");
  }
  return Object.freeze({
    version: VERSION, recordType, classification: "operational-nonsensitive",
    createdAt: new Date(now).toISOString(), expiresAt: new Date(now + ttl).toISOString(), payload
  });
}

function requireRecord(value: unknown, types: ReadonlyMap<string, MemoryRecordTypeDefinition>, now: number, maxTtl: number, allowExpired: boolean): string {
  if (typeof value !== "string" || Buffer.byteLength(value, "utf8") > MAX_PLAINTEXT_BYTES) throw recordError("Memory value must be a bounded serialized record envelope.");
  parseRecord(value, types, maxTtl, now, allowExpired);
  return value;
}

function parseRecord(serialized: string, types: ReadonlyMap<string, MemoryRecordTypeDefinition>, maxTtl: number, now: number, allowExpired: boolean): MemoryRecordEnvelope {
  let parsed: unknown;
  try { parsed = JSON.parse(serialized) as unknown; }
  catch (cause) { throw new EncryptedMemoryStoreError("MEMORY_RECORD_REJECTED", "Memory record is not valid JSON.", { cause }); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw recordError("Memory record envelope is invalid.");
  const item = parsed as Partial<MemoryRecordEnvelope>;
  const actual = Object.keys(parsed).sort();
  const expected = ["classification", "createdAt", "expiresAt", "payload", "recordType", "version"];
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index]) ||
      item.version !== VERSION || item.classification !== "operational-nonsensitive" ||
      !isRecordType(item.recordType) || typeof item.createdAt !== "string" || typeof item.expiresAt !== "string") {
    throw recordError("Memory record envelope fields or classification are invalid.");
  }
  const definition = types.get(item.recordType);
  if (!definition) throw recordError("Memory record type is not allowlisted.");
  const created = canonicalTime(item.createdAt);
  const expires = canonicalTime(item.expiresAt);
  if (!Number.isSafeInteger(now) || created === undefined || expires === undefined || created > now + MAX_CLOCK_SKEW_MS ||
      expires <= created || expires - created > maxTtl || (!allowExpired && expires <= now)) {
    throw recordError("Memory record timestamps or retention window are invalid.");
  }
  let valid = false;
  try { valid = definition.validatePayload(item.payload); } catch { valid = false; }
  if (!valid) throw recordError("Memory payload failed its type-specific allowlist validator.");
  return item as MemoryRecordEnvelope;
}

function parseStoredEnvelope(value: string): StoredEnvelope {
  let parsed: unknown;
  try { parsed = JSON.parse(value) as unknown; }
  catch (cause) { throw new EncryptedMemoryStoreError("MEMORY_CRYPTO_FAILURE", "Stored envelope is not valid JSON.", { cause }); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw cryptoError("Stored envelope is invalid.");
  const item = parsed as Partial<StoredEnvelope>;
  const actual = Object.keys(parsed).sort();
  const expected = ["ciphertext", "indexKeyId", "iv", "keyId", "tag", "v"];
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index]) ||
      item.v !== VERSION || !isKeyId(item.keyId) || !isKeyId(item.indexKeyId) ||
      typeof item.iv !== "string" || typeof item.ciphertext !== "string" || typeof item.tag !== "string") {
    throw cryptoError("Stored envelope fields are invalid.");
  }
  return item as StoredEnvelope;
}

function addressToken(key: Buffer, domain: "namespace" | "key", value: string): string {
  const bytes = Buffer.from(value, "utf8");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(bytes.byteLength);
  const result = "m1_" + createHmac("sha256", key)
    .update("RINOVYX-STAGE4-MEMORY-INDEX\u0000v1\u0000", "utf8")
    .update(domain, "utf8").update("\u0000", "utf8")
    .update(length).update(bytes).digest("base64url");
  bytes.fill(0);
  return result;
}

function aad(keyId: string, indexKeyId: string, address: MemoryAddress): Buffer {
  return Buffer.from(["RINOVYX-STAGE4-MEMORY-ENVELOPE", "v1", keyId, indexKeyId, address.namespace, address.key].join("\u0000"), "utf8");
}
function decode(value: string, expectedLength?: number): Buffer {
  if (!/^[A-Za-z0-9_-]*$/.test(value)) throw cryptoError("Envelope contains invalid base64url.");
  const bytes = Buffer.from(value, "base64url");
  if (bytes.toString("base64url") !== value || (expectedLength !== undefined && bytes.byteLength !== expectedLength)) {
    throw cryptoError("Envelope contains invalid encoded field lengths.");
  }
  return bytes;
}
function canonicalTime(value: string): number | undefined {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return undefined;
  try { return new Date(parsed).toISOString() === value ? parsed : undefined; } catch { return undefined; }
}
function isAddressPart(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && Buffer.byteLength(value, "utf8") <= MAX_ADDRESS_BYTES &&
    !/[\u0000-\u001f\u007f-\u009f]/.test(value);
}
function isRecordType(value: unknown): value is string { return typeof value === "string" && /^[a-z][a-z0-9._-]{0,63}$/.test(value); }
function isKeyId(value: unknown): value is string { return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value); }
function isKeyBytes(value: unknown, length: number): value is Uint8Array { return value instanceof Uint8Array && value.byteLength === length; }
function assertVersion(value: number): void { if (!Number.isSafeInteger(value) || value < 0) throw new RangeError("expectedVersion must be a non-negative safe integer."); }
function hasMethods(value: unknown, names: readonly string[]): boolean {
  if (!value || typeof value !== "object") return false;
  const object = value as Record<string, unknown>;
  return names.every((name) => typeof object[name] === "function");
}
function recordError(message: string): EncryptedMemoryStoreError { return new EncryptedMemoryStoreError("MEMORY_RECORD_REJECTED", message); }
function cryptoError(message: string): EncryptedMemoryStoreError { return new EncryptedMemoryStoreError("MEMORY_CRYPTO_FAILURE", message); }
