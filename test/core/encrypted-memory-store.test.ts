import { mkdtempSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SQLiteVersionedMemoryStore } from "../../src/core/sqlite-memory-store.js";
import {
  EncryptedMemoryStore,
  EncryptedMemoryStoreError,
  createMemoryRecordEnvelope
} from "../../src/core/encrypted-memory-store.js";
import type {
  MemoryEncryptionKeyProvider,
  MemoryNonceBudgetPort,
  MemoryRecordTypeDefinition
} from "../../src/core/encrypted-memory-store.js";
import type { MemoryAddress } from "../../src/core/contracts.js";

const address: MemoryAddress = { namespace: "tenant-private/counter", key: "customer-42" };
const directories: string[] = [];
const encryptionKey = Buffer.alloc(32, 0x31);
const indexKey = Buffer.alloc(32, 0x72);

function createDependencies() {
  let reservations = 0;
  const keys: MemoryEncryptionKeyProvider = {
    getActiveEncryptionKey: async () => ({ keyId: "enc-v1", key: Buffer.from(encryptionKey) }),
    getEncryptionKey: async (keyId) => keyId === "enc-v1" ? Buffer.from(encryptionKey) : undefined,
    getIndexKey: async () => ({ keyId: "idx-v1", key: Buffer.from(indexKey) })
  };
  const nonceBudget: MemoryNonceBudgetPort = {
    reserve: async (keyId, usage) => {
      if (keyId !== "enc-v1") throw new Error("unknown key");
      if (usage.plaintextBytes <= 0 || usage.aadBytes <= 0) throw new Error("invalid GCM usage reservation");
      reservations += 1;
    }
  };
  const recordTypes: readonly MemoryRecordTypeDefinition[] = [{
    type: "counter.snapshot",
    validatePayload: (value) => !!value && typeof value === "object" &&
      typeof (value as { count?: unknown }).count === "number" &&
      Number.isSafeInteger((value as { count: number }).count)
  }];
  return {
    keys,
    nonceBudget,
    recordTypes,
    getReservations: () => reservations
  };
}

function createStore(path: string, now: () => number = Date.now, allowlist = true) {
  const backing = new SQLiteVersionedMemoryStore(path);
  const dependencies = createDependencies();
  const encrypted = new EncryptedMemoryStore({
    store: backing,
    keys: dependencies.keys,
    nonceBudget: dependencies.nonceBudget,
    expectedIndexKeyId: "idx-v1",
    recordTypes: allowlist ? dependencies.recordTypes : [],
    now
  });
  return { backing, encrypted, dependencies };
}

function createPath() {
  const directory = mkdtempSync(join(tmpdir(), "infinyx-encrypted-memory-"));
  directories.push(directory);
  return join(directory, "memory.sqlite");
}

function record(count: number, now = Date.now(), ttlMs = 7 * 24 * 60 * 60 * 1000): string {
  return JSON.stringify(createMemoryRecordEnvelope("counter.snapshot", { count }, { now, ttlMs }));
}

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("EncryptedMemoryStore", () => {
  it("encrypts values and HMAC-obscures namespace/key metadata at rest", async () => {
    const path = createPath();
    const { backing, encrypted } = createStore(path);
    const expectedRecord = record(7);
    await encrypted.write(address, expectedRecord);
    backing.close();

    const inspection = new DatabaseSync(path);
    try {
      const row = inspection.prepare("SELECT namespace, key, value_json FROM memory_entries").get() as {
        namespace: string; key: string; value_json: string;
      };
      expect(row.namespace).toMatch(/^m1_/);
      expect(row.key).toMatch(/^m1_/);
      expect(row.namespace).not.toContain("tenant-private");
      expect(row.key).not.toContain("customer-42");
      expect(row.value_json).not.toContain("counter.snapshot");
      expect(row.value_json).not.toContain('"count":7');
      const storedEnvelope = JSON.parse(JSON.parse(row.value_json) as string) as { v: number; keyId: string; indexKeyId: string };
      expect(storedEnvelope).toMatchObject({ v: 1, keyId: "enc-v1", indexKeyId: "idx-v1" });
    } finally { inspection.close(); }

    const reopened = createStore(path);
    try {
      await expect(reopened.encrypted.readVersioned(address)).resolves.toMatchObject({
        exists: true,
        version: 1,
        value: expectedRecord
      });
    } finally { reopened.backing.close(); }
  });

  it("fails closed when the record-type allowlist is empty", async () => {
    const { backing, encrypted, dependencies } = createStore(createPath(), Date.now, false);
    try {
      await expect(encrypted.write(address, record(1))).rejects.toMatchObject({
        code: "MEMORY_RECORD_REJECTED"
      });
      expect(dependencies.getReservations()).toBe(0);
    } finally { backing.close(); }
  });

  it("burns a durable nonce reservation even when compare-and-set conflicts", async () => {
    const { backing, encrypted, dependencies } = createStore(createPath());
    try {
      await expect(encrypted.writeIf(address, record(1), 0)).resolves.toEqual({ status: "written", version: 1 });
      await expect(encrypted.writeIf(address, record(2), 0)).resolves.toEqual({ status: "conflict", currentVersion: 1 });
      expect(dependencies.getReservations()).toBe(2);
      await expect(encrypted.readVersioned(address)).resolves.toMatchObject({ exists: true, version: 1 });
    } finally { backing.close(); }
  });

  it("retires expired records atomically and preserves the deletion tombstone", async () => {
    let now = Date.now();
    const { backing, encrypted } = createStore(createPath(), () => now);
    try {
      await expect(encrypted.writeIf(address, record(4, now, 1_000), 0)).resolves.toEqual({ status: "written", version: 1 });
      now += 1_001;
      await expect(encrypted.readVersioned(address)).resolves.toEqual({ exists: false, version: 2 });
      await expect(encrypted.writeIf(address, record(5, now), 1)).resolves.toEqual({ status: "conflict", currentVersion: 2 });
    } finally { backing.close(); }
  });

  it("rejects authentication-tag tampering instead of returning missing or null", async () => {
    const path = createPath();
    const first = createStore(path);
    await first.encrypted.write(address, record(9));
    first.backing.close();

    const db = new DatabaseSync(path);
    const row = db.prepare("SELECT namespace, key, value_json FROM memory_entries").get() as {
      namespace: string; key: string; value_json: string;
    };
    const envelope = JSON.parse(JSON.parse(row.value_json) as string) as { tag: string };
    envelope.tag = (envelope.tag.startsWith("A") ? "B" : "A") + envelope.tag.slice(1);
    db.prepare("UPDATE memory_entries SET value_json = ? WHERE namespace = ? AND key = ?")
      .run(JSON.stringify(JSON.stringify(envelope)), row.namespace, row.key);
    db.close();

    const second = createStore(path);
    try {
      await expect(second.encrypted.readVersioned(address)).rejects.toBeInstanceOf(EncryptedMemoryStoreError);
      await expect(second.encrypted.readVersioned(address)).rejects.toMatchObject({ code: "MEMORY_CRYPTO_FAILURE" });
    } finally { second.backing.close(); }
  });

  it("sweeps expired records across opaque pages without deleting live records", async () => {
    let now = Date.now();
    const path = createPath();
    const { backing, encrypted } = createStore(path, () => now);
    const liveAddress: MemoryAddress = { namespace: address.namespace, key: "customer-live" };
    try {
      await encrypted.write(address, record(1, now, 1_000));
      await encrypted.write(liveAddress, record(2, now, 10_000));
      now += 1_001;

      let cursor: MemoryAddress | undefined;
      let deleted = 0;
      for (let pageNumber = 0; pageNumber < 5; pageNumber += 1) {
        const page = await encrypted.sweepExpired(1, cursor);
        deleted += page.deleted;
        cursor = page.nextAfter;
        if (!cursor) break;
      }

      expect(deleted).toBe(1);
      await expect(encrypted.readVersioned(address)).resolves.toMatchObject({ exists: false });
      await expect(encrypted.readVersioned(liveAddress)).resolves.toMatchObject({ exists: true, value: record(2, now - 1_001, 10_000) });
    } finally { backing.close(); }
  });

  it("binds ciphertext authentication to the exact opaque address", async () => {
    const path = createPath();
    const otherAddress: MemoryAddress = { namespace: address.namespace, key: "customer-43" };
    const first = createStore(path);
    await first.encrypted.write(address, record(1));
    first.backing.close();

    const inspection = new DatabaseSync(path);
    const firstRow = inspection.prepare("SELECT namespace, key, value_json FROM memory_entries").get() as {
      namespace: string; key: string; value_json: string;
    };
    inspection.close();

    const second = createStore(path);
    await second.encrypted.write(otherAddress, record(2));
    second.backing.close();

    const mutation = new DatabaseSync(path);
    mutation.prepare("UPDATE memory_entries SET value_json = ? WHERE namespace = ? AND key <> ?")
      .run(firstRow.value_json, firstRow.namespace, firstRow.key);
    mutation.close();

    const third = createStore(path);
    try {
      await expect(third.encrypted.readVersioned(otherAddress)).rejects.toMatchObject({
        code: "MEMORY_CRYPTO_FAILURE"
      });
    } finally { third.backing.close(); }
  });

  it("fails closed when the durable nonce-budget authority is unavailable", async () => {
    const path = createPath();
    const backing = new SQLiteVersionedMemoryStore(path);
    const dependencies = createDependencies();
    const encrypted = new EncryptedMemoryStore({
      store: backing,
      keys: dependencies.keys,
      nonceBudget: { reserve: async () => { throw new Error("witness unavailable"); } },
      expectedIndexKeyId: "idx-v1",
      recordTypes: dependencies.recordTypes
    });
    try {
      await expect(encrypted.write(address, record(3))).rejects.toMatchObject({
        code: "MEMORY_NONCE_BUDGET_UNAVAILABLE"
      });
      await expect(encrypted.readVersioned(address)).resolves.toEqual({ exists: false, version: 0 });
    } finally { backing.close(); }
  });

  it("rejects reuse of the index key as the encryption key", async () => {
    const path = createPath();
    const backing = new SQLiteVersionedMemoryStore(path);
    const dependencies = createDependencies();
    const sharedKey = Buffer.from(indexKey);
    const encrypted = new EncryptedMemoryStore({
      store: backing,
      keys: {
        ...dependencies.keys,
        getActiveEncryptionKey: async () => ({ keyId: "enc-v1", key: sharedKey }),
        getEncryptionKey: async () => sharedKey
      },
      nonceBudget: dependencies.nonceBudget,
      expectedIndexKeyId: "idx-v1",
      recordTypes: dependencies.recordTypes
    });
    try {
      await expect(encrypted.write(address, record(6))).rejects.toMatchObject({
        code: "MEMORY_ENCRYPTION_CONFIGURATION_INVALID"
      });
      expect(dependencies.getReservations()).toBe(0);
    } finally { backing.close(); }
  });

  it("refuses an index key that differs from the pinned key ID", async () => {
    const path = createPath();
    const backing = new SQLiteVersionedMemoryStore(path);
    const dependencies = createDependencies();
    const encrypted = new EncryptedMemoryStore({
      store: backing,
      keys: { ...dependencies.keys, getIndexKey: async () => ({ keyId: "unexpected", key: Buffer.from(indexKey) }) },
      nonceBudget: dependencies.nonceBudget,
      expectedIndexKeyId: "idx-v1",
      recordTypes: dependencies.recordTypes
    });
    try {
      await expect(encrypted.readVersioned(address)).rejects.toMatchObject({ code: "MEMORY_INDEX_KEY_MISMATCH" });
    } finally { backing.close(); }
  });
});
