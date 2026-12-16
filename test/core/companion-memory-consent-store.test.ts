import { describe, expect, it, vi } from "vitest";
import type {
  VersionedMemoryPort, VersionedMemoryRead, VersionedMemoryWriteResult,
  VersionedMemoryDeleteResult, MemoryAddress
} from "../../src/core/contracts.js";
import { VersionedCompanionMemoryConsentStore } from "../../src/core/companion-memory-consent-store.js";

function createVersionedMemory(): VersionedMemoryPort {
  const rows = new Map<string, { value: unknown; version: number }>();
  const key = (address: MemoryAddress) => `${address.namespace}/${address.key}`;
  return {
    read: async address => rows.get(key(address))?.value ?? null,
    write: async (address, value) => {
      const id = key(address), current = rows.get(id);
      rows.set(id, { value, version: (current?.version ?? 0) + 1 });
    },
    delete: async address => { rows.delete(key(address)); },
    readVersioned: async (address): Promise<VersionedMemoryRead> => {
      const row = rows.get(key(address));
      return row ? { exists: true, value: row.value, version: row.version } : { exists: false, version: 0 };
    },
    writeIf: async (address, value, expected): Promise<VersionedMemoryWriteResult> => {
      const id = key(address), row = rows.get(id), version = row?.version ?? 0;
      if (version !== expected) return { status: "conflict", currentVersion: version };
      rows.set(id, { value, version: version + 1 });
      return { status: "written", version: version + 1 };
    },
    deleteIf: async (address, expected): Promise<VersionedMemoryDeleteResult> => {
      const id = key(address), row = rows.get(id), version = row?.version ?? 0;
      if (version !== expected) return { status: "conflict", currentVersion: version };
      if (!row) return { status: "not_found", version };
      rows.delete(id);
      return { status: "deleted", version: version + 1 };
    }
  };
}
const scope = { tenantId: "tenant-1", userId: "user-1", characterId: "hamid" as const };
const resolver = { resolve: async ({ userId, characterId }: { userId: string; characterId: "hamid" | "hana" }) =>
  ({ ...scope, userId, characterId }) };
const fixedNow = () => new Date("2026-12-15T12:00:00.000Z");
const options = (memory: VersionedMemoryPort, verify = true) => ({
  memory, scopeResolver: resolver,
  evidenceVerifier: { verify: async () => verify },
  now: fixedNow, createEventId: (() => { let n = 0; return () => `event-${++n}`; })()
});

describe("VersionedCompanionMemoryConsentStore", () => {
  it("persists explicit grants and revocations and reads the latest state", async () => {
    const store = new VersionedCompanionMemoryConsentStore(options(createVersionedMemory()));
    await expect(store.hasActiveConsent({ ...scope, purpose: "memory_read" })).resolves.toBe(false);
    await store.record({ ...scope, action: "granted", purpose: "memory_read", evidence: { hostEvent: "consent-1" } });
    await expect(store.hasActiveConsent({ ...scope, purpose: "memory_read" })).resolves.toBe(true);
    await store.record({ ...scope, action: "revoked", purpose: "memory_read", evidence: { hostEvent: "revoke-1" } });
    await expect(store.hasActiveConsent({ ...scope, purpose: "memory_read" })).resolves.toBe(false);
    await expect(store.history(scope)).resolves.toMatchObject({
      schemaVersion: 1,
      events: [{ action: "granted" }, { action: "revoked" }]
    });
  });

  it("refuses unverified evidence and does not persist an event", async () => {
    const memory = createVersionedMemory();
    const store = new VersionedCompanionMemoryConsentStore(options(memory, false));
    await expect(store.record({ ...scope, action: "granted", purpose: "memory_read", evidence: true })).rejects.toThrow(/evidence/);
    await expect(store.history(scope)).resolves.toEqual({ schemaVersion: 1, events: [] });
  });

  it("keeps memory-read and memory-write consent independent", async () => {
    const store = new VersionedCompanionMemoryConsentStore(options(createVersionedMemory()));
    await store.record({ ...scope, action: "granted", purpose: "memory_read", evidence: "read-approved" });
    await expect(store.hasActiveConsent({ ...scope, purpose: "memory_read" })).resolves.toBe(true);
    await expect(store.hasActiveConsent({ ...scope, purpose: "memory_write" })).resolves.toBe(false);
    await store.record({ ...scope, action: "granted", purpose: "memory_write", evidence: "write-approved" });
    await store.record({ ...scope, action: "revoked", purpose: "memory_read", evidence: "read-revoked" });
    await expect(store.hasActiveConsent({ ...scope, purpose: "memory_read" })).resolves.toBe(false);
    await expect(store.hasActiveConsent({ ...scope, purpose: "memory_write" })).resolves.toBe(true);
    await expect(store.history(scope)).resolves.toMatchObject({
      events: [{ purpose: "memory_read" }, { purpose: "memory_write" }, { purpose: "memory_read" }]
    });
  });

  it("isolates each character and tenant scope", async () => {
    const memory = createVersionedMemory();
    const store = new VersionedCompanionMemoryConsentStore(options(memory));
    await store.record({ ...scope, action: "granted", purpose: "memory_read", evidence: "ok" });
    await expect(store.hasActiveConsent({ ...scope, characterId: "hana", purpose: "memory_read" })).resolves.toBe(false);
    const otherTenant = new VersionedCompanionMemoryConsentStore({
      ...options(memory), scopeResolver: { resolve: async ({ userId, characterId }) => ({
        tenantId: "tenant-2", userId, characterId
      }) }
    });
    await expect(otherTenant.hasActiveConsent({ ...scope, purpose: "memory_read" })).rejects.toThrow(/scope/);
  });

  it("fails closed on malformed persisted history and rejects duplicate event IDs", async () => {
    const memory = createVersionedMemory();
    const store = new VersionedCompanionMemoryConsentStore(options(memory));
    await store.record({ ...scope, action: "granted", purpose: "memory_read", evidence: "ok" });
    const history = await store.history(scope);
    expect(history.events).toHaveLength(1);
    // Corruption is represented by a backing-store replacement, not by a public write API.
    const corrupt = {
      ...memory,
      readVersioned: async (_address: MemoryAddress): Promise<VersionedMemoryRead> => ({
        exists: true, version: 1,
        value: { schemaVersion: 1, events: [
          { eventId: "dup", action: "granted", purpose: "memory_read", recordedAt: "2026-12-15T12:00:00.000Z" },
          { eventId: "dup", action: "revoked", purpose: "memory_read", recordedAt: "2026-12-15T12:00:00.000Z" }
        ] }
      })
    };
    const corruptedStore = new VersionedCompanionMemoryConsentStore(options(corrupt));
    await expect(corruptedStore.hasActiveConsent({ ...scope, purpose: "memory_read" })).rejects.toThrow(/event/);
  });

  it("rejects malformed command inputs before scope resolution", async () => {
    const resolve = vi.fn(resolver.resolve);
    const store = new VersionedCompanionMemoryConsentStore({
      ...options(createVersionedMemory()), scopeResolver: { resolve }
    });
    await expect(store.record({ ...scope, action: "granted", purpose: "memory_read", evidence: null, userId: "" })).rejects.toThrow();
    expect(resolve).not.toHaveBeenCalled();
  });

  it("does not discard the consent audit trail when the bounded ledger is full", async () => {
    const memory = createVersionedMemory();
    const store = new VersionedCompanionMemoryConsentStore(options(memory));
    // Exercise the fixed hard cap without exposing a history-truncation operation.
    for (let i = 0; i < 256; i += 1) {
      await store.record({ ...scope, action: i % 2 === 0 ? "granted" : "revoked", purpose: "memory_read", evidence: "verified" });
    }
    await expect(store.record({ ...scope, action: "revoked", purpose: "memory_read", evidence: "verified" })).rejects.toThrow(/full/);
    await expect(store.history(scope)).resolves.toMatchObject({ events: { length: 256 } });
  });
});
