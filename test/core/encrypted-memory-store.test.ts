import { describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import type {
  MemoryAddress, VersionedMemoryDeleteResult, VersionedMemoryPort,
  VersionedMemoryRead, VersionedMemoryWriteResult
} from "../../src/core/contracts.js";
import {
  EncryptedVersionedMemoryStore, type MemoryEncryptionKeyProvider
} from "../../src/core/encrypted-memory-store.js";

class MemoryStore implements VersionedMemoryPort {
  readonly values = new Map<string, { value: unknown; version: number }>();
  async read(address: MemoryAddress): Promise<unknown | null> {
    return this.values.get(id(address))?.value ?? null;
  }
  async write(address: MemoryAddress, value: unknown): Promise<void> {
    const current = this.values.get(id(address));
    this.values.set(id(address), { value, version: (current?.version ?? 0) + 1 });
  }
  async delete(address: MemoryAddress): Promise<void> {
    const current = this.values.get(id(address));
    if (current) this.values.set(id(address), { value: null, version: current.version + 1 });
  }
  async readVersioned(address: MemoryAddress): Promise<VersionedMemoryRead> {
    const current = this.values.get(id(address));
    return current && current.value !== null
      ? { exists: true, value: current.value, version: current.version }
      : { exists: false, version: current?.version ?? 0 };
  }
  async writeIf(address: MemoryAddress, value: unknown, expectedVersion: number): Promise<VersionedMemoryWriteResult> {
    const current = this.values.get(id(address));
    const version = current?.version ?? 0;
    if (version !== expectedVersion) return { status: "conflict", currentVersion: version };
    this.values.set(id(address), { value, version: version + 1 });
    return { status: "written", version: version + 1 };
  }
  async deleteIf(address: MemoryAddress, expectedVersion: number): Promise<VersionedMemoryDeleteResult> {
    const current = this.values.get(id(address));
    const version = current?.version ?? 0;
    if (version !== expectedVersion) return { status: "conflict", currentVersion: version };
    if (!current || current.value === null) return { status: "not_found", version };
    this.values.set(id(address), { value: null, version: version + 1 });
    return { status: "deleted", version: version + 1 };
  }
}
function id(address: MemoryAddress): string { return JSON.stringify([address.namespace, address.key]); }
function keyProvider(keys: Map<string, Buffer>, active = "k1"): MemoryEncryptionKeyProvider {
  return {
    getActiveKey: () => ({ keyId: active, key: keys.get(active)! }),
    getKey: keyId => keys.get(keyId) ?? null
  };
}
const address = { namespace: "tenant-a/hamid", key: "profile" };

describe("EncryptedVersionedMemoryStore", () => {
  it("stores authenticated ciphertext and transparently reads the original value", async () => {
    const backing = new MemoryStore();
    const keys = new Map([["k1", randomBytes(32)]]);
    const encrypted = new EncryptedVersionedMemoryStore(backing, keyProvider(keys));
    const value = { preferredLanguage: "fa", topics: ["RINOVYX"] };
    await encrypted.write(address, value);
    const raw = backing.values.get(id(address))?.value as Record<string, unknown>;
    expect(raw).toMatchObject({ format: "rinovyx-memory", version: 1, algorithm: "aes-256-gcm", keyId: "k1" });
    expect(JSON.stringify(raw)).not.toContain("RINOVYX");
    await expect(encrypted.read(address)).resolves.toEqual(value);
  });

  it("binds ciphertext to its address and rejects record swapping", async () => {
    const backing = new MemoryStore();
    const keys = new Map([["k1", randomBytes(32)]]);
    const encrypted = new EncryptedVersionedMemoryStore(backing, keyProvider(keys));
    await encrypted.write(address, { private: "value" });
    const envelope = backing.values.get(id(address))!;
    const swappedAddress = { ...address, key: "another-profile" };
    backing.values.set(id(swappedAddress), envelope);
    await expect(encrypted.read(swappedAddress)).rejects.toThrow();
  });

  it("preserves versioned compare-and-set behavior", async () => {
    const backing = new MemoryStore();
    const encrypted = new EncryptedVersionedMemoryStore(backing, keyProvider(new Map([["k1", randomBytes(32)]])));
    await expect(encrypted.readVersioned(address)).resolves.toEqual({ exists: false, version: 0 });
    await expect(encrypted.writeIf(address, { note: 1 }, 0)).resolves.toEqual({ status: "written", version: 1 });
    await expect(encrypted.writeIf(address, { note: 2 }, 0)).resolves.toEqual({ status: "conflict", currentVersion: 1 });
    await expect(encrypted.readVersioned(address)).resolves.toEqual({ exists: true, value: { note: 1 }, version: 1 });
  });

  it("reads historical ciphertext after key rotation while writing with the active key", async () => {
    const backing = new MemoryStore();
    const oldKey = randomBytes(32), newKey = randomBytes(32);
    const old = new EncryptedVersionedMemoryStore(backing, keyProvider(new Map([["old", oldKey]]), "old"));
    await old.write(address, "before rotation");
    const rotated = new EncryptedVersionedMemoryStore(backing, keyProvider(new Map([["old", oldKey], ["new", newKey]]), "new"));
    await expect(rotated.read(address)).resolves.toBe("before rotation");
    await rotated.write({ ...address, key: "new-entry" }, "after rotation");
    expect((backing.values.get(id({ ...address, key: "new-entry" }))?.value as { keyId: string }).keyId).toBe("new");
  });

  it("fails closed when the historical key is unavailable or authentication fails", async () => {
    const backing = new MemoryStore();
    const key = randomBytes(32);
    const writer = new EncryptedVersionedMemoryStore(backing, keyProvider(new Map([["k1", key]])));
    await writer.write(address, "secret");
    const missingKeyReader = new EncryptedVersionedMemoryStore(backing, keyProvider(new Map()));
    await expect(missingKeyReader.read(address)).rejects.toThrow(/key is unavailable/);
    const tampered = backing.values.get(id(address))!.value as Record<string, unknown>;
    backing.values.set(id(address), { ...backing.values.get(id(address))!, value: { ...tampered, ciphertext: "AA" } });
    await expect(writer.read(address)).rejects.toThrow();
  });

  it("rejects malformed keys and malformed encrypted records", async () => {
    const backing = new MemoryStore();
    const badProvider = { getActiveKey: () => ({ keyId: "k1", key: randomBytes(16) }), getKey: () => null };
    const encrypted = new EncryptedVersionedMemoryStore(backing, badProvider);
    await expect(encrypted.write(address, "secret")).rejects.toThrow(/32 bytes/);
    backing.values.set(id(address), { value: { format: "wrong" }, version: 1 });
    await expect(encrypted.read(address)).rejects.toThrow(/invalid or unsupported/);
  });
});
