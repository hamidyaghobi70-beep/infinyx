import { describe, expect, it } from "vitest";
import type {
  MemoryAddress,
  MemoryPort,
  VersionedMemoryDeleteResult,
  VersionedMemoryPort,
  VersionedMemoryRead,
  VersionedMemoryWriteResult
} from "../../src/core/contracts.js";

interface Entry {
  readonly value: unknown;
}

/**
 * Test-only reference model for the VersionedMemoryPort contract.
 * This is deliberately not exported or used by Core Engine; it is not an adapter.
 */
class AtomicVersionedMemoryModel implements VersionedMemoryPort {
  readonly #entries = new Map<string, Entry>();
  readonly #versions = new Map<string, number>();

  async read(address: MemoryAddress): Promise<unknown | null> {
    const key = addressKey(address);
    return this.#entries.has(key) ? this.#entries.get(key)!.value : null;
  }

  async write(address: MemoryAddress, value: unknown): Promise<void> {
    const key = addressKey(address);
    this.#advanceVersion(key);
    this.#entries.set(key, { value });
  }

  async delete(address: MemoryAddress): Promise<void> {
    const key = addressKey(address);
    if (!this.#entries.has(key)) return;
    this.#advanceVersion(key);
    this.#entries.delete(key);
  }

  async readVersioned(address: MemoryAddress): Promise<VersionedMemoryRead> {
    const key = addressKey(address);
    const version = this.#versions.get(key) ?? 0;
    if (!this.#entries.has(key)) return { exists: false, version };
    return { exists: true, value: this.#entries.get(key)!.value, version };
  }

  async writeIf(
    address: MemoryAddress,
    value: unknown,
    expectedVersion: number
  ): Promise<VersionedMemoryWriteResult> {
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
      throw new RangeError("expectedVersion must be a non-negative safe integer.");
    }

    const key = addressKey(address);
    const currentVersion = this.#versions.get(key) ?? 0;
    if (currentVersion !== expectedVersion) {
      return { status: "conflict", currentVersion };
    }

    const nextVersion = this.#nextVersion(currentVersion);
    // Compare and mutation are synchronous in one turn: no await may be added here.
    this.#entries.set(key, { value });
    this.#versions.set(key, nextVersion);
    return { status: "written", version: nextVersion };
  }

  async deleteIf(
    address: MemoryAddress,
    expectedVersion: number
  ): Promise<VersionedMemoryDeleteResult> {
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
      throw new RangeError("expectedVersion must be a non-negative safe integer.");
    }

    const key = addressKey(address);
    const currentVersion = this.#versions.get(key) ?? 0;
    if (currentVersion !== expectedVersion) {
      return { status: "conflict", currentVersion };
    }
    if (!this.#entries.has(key)) {
      return { status: "not_found", version: currentVersion };
    }

    const nextVersion = this.#nextVersion(currentVersion);
    // Compare and mutation are synchronous in one turn: no await may be added here.
    this.#entries.delete(key);
    this.#versions.set(key, nextVersion);
    return { status: "deleted", version: nextVersion };
  }

  #advanceVersion(key: string): number {
    const next = this.#nextVersion(this.#versions.get(key) ?? 0);
    this.#versions.set(key, next);
    return next;
  }

  #nextVersion(current: number): number {
    if (current >= Number.MAX_SAFE_INTEGER) {
      throw new RangeError("Memory version space is exhausted.");
    }
    return current + 1;
  }
}

function addressKey(address: MemoryAddress): string {
  return JSON.stringify([address.namespace, address.key]);
}

const address: MemoryAddress = { namespace: "counter", key: "shared" };

describe("VersionedMemoryPort — compare-and-set contract", () => {
  it("distinguishes a missing entry from a stored null value", async () => {
    const store = new AtomicVersionedMemoryModel();

    await expect(store.readVersioned(address)).resolves.toEqual({
      exists: false,
      version: 0
    });

    await expect(store.writeIf(address, null, 0)).resolves.toEqual({
      status: "written",
      version: 1
    });

    await expect(store.readVersioned(address)).resolves.toEqual({
      exists: true,
      value: null,
      version: 1
    });
  });

  it("allows only one writer to commit against the same expected version", async () => {
    const store = new AtomicVersionedMemoryModel();
    const [first, second] = await Promise.all([
      store.writeIf(address, "first", 0),
      store.writeIf(address, "second", 0)
    ]);

    expect([first.status, second.status].sort()).toEqual(["conflict", "written"]);
    const current = await store.readVersioned(address);
    expect(current).toMatchObject({ exists: true, version: 1 });
    if (current.exists) {
      expect(["first", "second"]).toContain(current.value);
    }
  });

  it("preserves every concurrent read-modify-write increment after retrying conflicts", async () => {
    const store = new AtomicVersionedMemoryModel();
    const writers = 20;

    await Promise.all(Array.from({ length: writers }, async () => {
      for (let attempt = 0; attempt < 1_000; attempt += 1) {
        const current = await store.readVersioned(address);
        const value = current.exists ? current.value : 0;
        if (typeof value !== "number") throw new TypeError("Counter value must be numeric.");

        const result = await store.writeIf(address, value + 1, current.version);
        if (result.status === "written") return;
      }
      throw new Error("CAS retry budget exhausted in contract test.");
    }));

    const final = await store.readVersioned(address);
    expect(final).toEqual({ exists: true, value: writers, version: writers });
  });

  it("does not mutate the value or version when a stale writer conflicts", async () => {
    const store = new AtomicVersionedMemoryModel();
    await expect(store.writeIf(address, "current", 0)).resolves.toEqual({
      status: "written",
      version: 1
    });

    await expect(store.writeIf(address, "stale", 0)).resolves.toEqual({
      status: "conflict",
      currentVersion: 1
    });
    await expect(store.readVersioned(address)).resolves.toEqual({
      exists: true,
      value: "current",
      version: 1
    });
  });

  it("retains a deletion revision so a stale writer cannot recreate the entry", async () => {
    const store = new AtomicVersionedMemoryModel();
    await store.writeIf(address, "before-delete", 0);
    await store.delete(address);

    await expect(store.readVersioned(address)).resolves.toEqual({
      exists: false,
      version: 2
    });
    await expect(store.writeIf(address, "stale-recreate", 1)).resolves.toEqual({
      status: "conflict",
      currentVersion: 2
    });
    await expect(store.readVersioned(address)).resolves.toEqual({
      exists: false,
      version: 2
    });
  });

  it("advances the version for legacy write so an older versioned snapshot conflicts", async () => {
    const store = new AtomicVersionedMemoryModel();
    const snapshot = await store.readVersioned(address);

    await store.write(address, "legacy-update");

    await expect(store.readVersioned(address)).resolves.toEqual({
      exists: true,
      value: "legacy-update",
      version: 1
    });
    await expect(store.writeIf(address, "stale-versioned-update", snapshot.version)).resolves.toEqual({
      status: "conflict",
      currentVersion: 1
    });
  });

  it("advances the version for legacy delete so an older versioned writer cannot recreate the entry", async () => {
    const store = new AtomicVersionedMemoryModel();
    await store.writeIf(address, "before-legacy-delete", 0);
    const snapshot = await store.readVersioned(address);

    await store.delete(address);

    await expect(store.readVersioned(address)).resolves.toEqual({
      exists: false,
      version: 2
    });
    await expect(store.writeIf(address, "stale-recreate", snapshot.version)).resolves.toEqual({
      status: "conflict",
      currentVersion: 2
    });
  });

  it("deletes only when the expected version matches and advances once", async () => {
    const store = new AtomicVersionedMemoryModel();
    await store.writeIf(address, "value", 0);

    await expect(store.deleteIf(address, 1)).resolves.toEqual({
      status: "deleted",
      version: 2
    });
    await expect(store.readVersioned(address)).resolves.toEqual({
      exists: false,
      version: 2
    });
  });

  it("rejects a stale delete without deleting a newer value", async () => {
    const store = new AtomicVersionedMemoryModel();
    await store.writeIf(address, "old", 0);
    const staleSnapshot = await store.readVersioned(address);
    await store.writeIf(address, "new", 1);

    await expect(store.deleteIf(address, staleSnapshot.version)).resolves.toEqual({
      status: "conflict",
      currentVersion: 2
    });
    await expect(store.readVersioned(address)).resolves.toEqual({
      exists: true,
      value: "new",
      version: 2
    });
  });

  it("returns not_found without advancing a matching missing address version", async () => {
    const store = new AtomicVersionedMemoryModel();

    await expect(store.deleteIf(address, 0)).resolves.toEqual({
      status: "not_found",
      version: 0
    });
    await expect(store.readVersioned(address)).resolves.toEqual({
      exists: false,
      version: 0
    });
  });

  it("returns conflict rather than not_found when a missing address has a newer tombstone", async () => {
    const store = new AtomicVersionedMemoryModel();
    await store.writeIf(address, "value", 0);
    await store.deleteIf(address, 1);

    await expect(store.deleteIf(address, 1)).resolves.toEqual({
      status: "conflict",
      currentVersion: 2
    });
    await expect(store.readVersioned(address)).resolves.toEqual({
      exists: false,
      version: 2
    });
  });

  it("does not advance the version when legacy delete targets an already-missing entry", async () => {
    const store = new AtomicVersionedMemoryModel();

    await store.delete(address);

    await expect(store.readVersioned(address)).resolves.toEqual({
      exists: false,
      version: 0
    });
  });

  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])(
    "rejects invalid expectedVersion %s",
    async (expectedVersion) => {
      const store: VersionedMemoryPort = new AtomicVersionedMemoryModel();
      await expect(store.writeIf(address, "value", expectedVersion)).rejects.toBeInstanceOf(RangeError);
      await expect(store.deleteIf(address, expectedVersion)).rejects.toBeInstanceOf(RangeError);
    }
  );

  it("keeps the existing unversioned MemoryPort contract available", async () => {
    const store: MemoryPort = new AtomicVersionedMemoryModel();

    await store.write(address, "legacy");
    await expect(store.read(address)).resolves.toBe("legacy");
    await store.delete(address);
    await expect(store.read(address)).resolves.toBeNull();
  });
});
