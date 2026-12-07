import { chmodSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SQLiteVersionedMemoryStore } from "../../src/core/sqlite-memory-store.js";
import type { MemoryAddress } from "../../src/core/contracts.js";

const address: MemoryAddress = { namespace: "counter", key: "shared" };
const directories: string[] = [];

function createStore() {
  const directory = mkdtempSync(join(tmpdir(), "infinyx-sqlite-memory-"));
  directories.push(directory);
  return { directory, path: join(directory, "memory.sqlite"), store: new SQLiteVersionedMemoryStore(join(directory, "memory.sqlite")) };
}

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("SQLiteVersionedMemoryStore", () => {
  it("distinguishes missing from stored null and advances versions", async () => {
    const { store } = createStore();
    try {
      await expect(store.readVersioned(address)).resolves.toEqual({ exists: false, version: 0 });
      await expect(store.writeIf(address, null, 0)).resolves.toEqual({ status: "written", version: 1 });
      await expect(store.readVersioned(address)).resolves.toEqual({ exists: true, value: null, version: 1 });
    } finally { store.close(); }
  });

  it("preserves all 20 concurrent read-modify-write increments with CAS retries", async () => {
    const { store } = createStore();
    const writers = 20;
    try {
      await Promise.all(Array.from({ length: writers }, async () => {
        for (let attempt = 0; attempt < 1_000; attempt += 1) {
          const snapshot = await store.readVersioned(address);
          const value = snapshot.exists ? snapshot.value : 0;
          if (typeof value !== "number") throw new TypeError("Counter must be numeric.");
          const result = await store.writeIf(address, value + 1, snapshot.version);
          if (result.status === "written") return;
        }
        throw new Error("SQLite CAS retry budget exhausted.");
      }));
      await expect(store.readVersioned(address)).resolves.toEqual({ exists: true, value: writers, version: writers });
    } finally { store.close(); }
  });

  it("retains a tombstone so stale writes cannot recreate a deleted value", async () => {
    const { store } = createStore();
    try {
      await store.writeIf(address, "first", 0);
      await store.deleteIf(address, 1);
      await expect(store.writeIf(address, "stale", 1)).resolves.toEqual({ status: "conflict", currentVersion: 2 });
      await expect(store.readVersioned(address)).resolves.toEqual({ exists: false, version: 2 });
    } finally { store.close(); }
  });

  it("advances the same revision for legacy write and delete operations", async () => {
    const { store } = createStore();
    try {
      const initial = await store.readVersioned(address);
      await store.write(address, "legacy");
      await expect(store.writeIf(address, "stale", initial.version)).resolves.toEqual({ status: "conflict", currentVersion: 1 });
      const current = await store.readVersioned(address);
      await store.delete(address);
      await expect(store.writeIf(address, "stale-recreate", current.version)).resolves.toEqual({ status: "conflict", currentVersion: 2 });
    } finally { store.close(); }
  });

  it("keeps revisions and values after closing and reopening the database", async () => {
    const { path, store } = createStore();
    await store.writeIf(address, { count: 7 }, 0);
    store.close();

    const reopened = new SQLiteVersionedMemoryStore(path);
    try {
      await expect(reopened.readVersioned(address)).resolves.toEqual({
        exists: true,
        value: { count: 7 },
        version: 1
      });
    } finally { reopened.close(); }
  });

  it("sets and verifies the supported SQLite schema version", () => {
    const { path, store } = createStore();
    store.close();
    const database = new DatabaseSync(path);
    try {
      expect(database.prepare("PRAGMA user_version;").get()).toEqual({ user_version: 1 });
    } finally { database.close(); }
  });

  it("migrates a legacy version-zero memory table without changing its stored row", async () => {
    const directory = mkdtempSync(join(tmpdir(), "infinyx-sqlite-v0-"));
    directories.push(directory);
    const path = join(directory, "memory.sqlite");
    const legacy = new DatabaseSync(path);
    legacy.exec(`
      CREATE TABLE memory_entries (
        namespace TEXT NOT NULL,
        key TEXT NOT NULL,
        value_json TEXT,
        version INTEGER NOT NULL CHECK (version >= 0),
        is_present INTEGER NOT NULL CHECK (is_present IN (0, 1)),
        PRIMARY KEY (namespace, key)
      );
    `);
    legacy.prepare("INSERT INTO memory_entries (namespace, key, value_json, version, is_present) VALUES (?, ?, ?, ?, ?)")
      .run("legacy", "entry", JSON.stringify("preserved"), 4, 1);
    legacy.close();

    const migrated = new SQLiteVersionedMemoryStore(path);
    try {
      await expect(migrated.readVersioned({ namespace: "legacy", key: "entry" }))
        .resolves.toEqual({ exists: true, value: "preserved", version: 4 });
    } finally { migrated.close(); }

    const verification = new DatabaseSync(path);
    try {
      expect(verification.prepare("PRAGMA user_version;").get()).toEqual({ user_version: 1 });
    } finally { verification.close(); }
  });

  it("rejects a database schema version newer than the runtime supports", () => {
    const directory = mkdtempSync(join(tmpdir(), "infinyx-sqlite-future-"));
    directories.push(directory);
    const path = join(directory, "memory.sqlite");
    const database = new DatabaseSync(path);
    database.exec("PRAGMA user_version = 99;");
    database.close();
    expect(() => new SQLiteVersionedMemoryStore(path)).toThrow(/newer than this runtime supports/);
  });

  it("rejects a version-one database with an incompatible table layout", () => {
    const directory = mkdtempSync(join(tmpdir(), "infinyx-sqlite-invalid-schema-"));
    directories.push(directory);
    const path = join(directory, "memory.sqlite");
    const database = new DatabaseSync(path);
    database.exec("PRAGMA user_version = 1;");
    database.close();
    expect(() => new SQLiteVersionedMemoryStore(path)).toThrow(/does not match the supported versioned layout/);
  });

  it("creates the database with restrictive POSIX permissions", () => {
    if (process.platform === "win32") return;
    const { directory, path, store } = createStore();
    try {
      expect(statSync(directory).mode & 0o077).toBe(0);
      expect(statSync(path).mode & 0o777).toBe(0o600);
    } finally { store.close(); }
  });

  it("rejects a shared POSIX parent directory", () => {
    if (process.platform === "win32") return;
    const directory = mkdtempSync(join(tmpdir(), "infinyx-sqlite-shared-"));
    directories.push(directory);
    chmodSync(directory, 0o755);
    expect(() => new SQLiteVersionedMemoryStore(join(directory, "memory.sqlite")))
      .toThrow(/owned by the service identity and have mode 0700 or stricter/);
  });

  it("rejects a second open connection to the same file in one process", () => {
    const { path, store } = createStore();
    try {
      expect(() => new SQLiteVersionedMemoryStore(path)).toThrow(/already open/);
    } finally { store.close(); }
  });

  it("does not advance the version for deleting a missing entry", async () => {
    const { store } = createStore();
    try {
      await store.delete(address);
      await expect(store.readVersioned(address)).resolves.toEqual({ exists: false, version: 0 });
      await expect(store.deleteIf(address, 0)).resolves.toEqual({ status: "not_found", version: 0 });
    } finally { store.close(); }
  });

  it("rejects invalid expected versions", async () => {
    const { store } = createStore();
    try {
      await expect(store.writeIf(address, "x", -1)).rejects.toBeInstanceOf(RangeError);
      await expect(store.deleteIf(address, Number.MAX_SAFE_INTEGER + 1)).rejects.toBeInstanceOf(RangeError);
    } finally { store.close(); }
  });

  it("rolls back a failed SQLite mutation and keeps the prior value and revision", async () => {
    const directory = mkdtempSync(join(tmpdir(), "infinyx-sqlite-rollback-"));
    directories.push(directory);
    const path = join(directory, "memory.sqlite");
    const setup = new DatabaseSync(path);
    setup.exec(`
      CREATE TABLE memory_entries (
        namespace TEXT NOT NULL,
        key TEXT NOT NULL,
        value_json TEXT,
        version INTEGER NOT NULL CHECK (version >= 0),
        is_present INTEGER NOT NULL CHECK (is_present IN (0, 1)),
        PRIMARY KEY (namespace, key)
      );
      CREATE TRIGGER reject_test_value
      BEFORE UPDATE ON memory_entries
      WHEN NEW.value_json = '"reject-me"'
      BEGIN
        SELECT RAISE(ABORT, 'injected SQLite write failure');
      END;
    `);
    setup.close();

    const store = new SQLiteVersionedMemoryStore(path);
    try {
      await expect(store.writeIf(address, "stable", 0)).resolves.toEqual({ status: "written", version: 1 });
      await expect(store.writeIf(address, "reject-me", 1)).rejects.toThrow(/injected SQLite write failure/);
      await expect(store.readVersioned(address)).resolves.toEqual({
        exists: true,
        value: "stable",
        version: 1
      });
      await expect(store.writeIf(address, "after-rollback", 1)).resolves.toEqual({
        status: "written",
        version: 2
      });
    } finally {
      store.close();
    }
  });

  // A child Node process proves persistence independently of the Vitest process and module state.
  it("preserves values and revisions when reopened by a separate Node process", async () => {
    const { path, store } = createStore();
    await store.writeIf(address, { count: 11 }, 0);
    store.close();

    const moduleUrl = new URL("../../dist/core/sqlite-memory-store.js", import.meta.url).href;
    const script = `
      import { SQLiteVersionedMemoryStore } from ${JSON.stringify(moduleUrl)};
      const store = new SQLiteVersionedMemoryStore(process.argv[1]);
      const value = await store.readVersioned({ namespace: "counter", key: "shared" });
      console.log(JSON.stringify(value));
      store.close();
    `;
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", script, path], {
      encoding: "utf8",
      timeout: 10_000
    });

    expect(child.error).toBeUndefined();
    expect(child.status).toBe(0);
    expect(JSON.parse(child.stdout.trim())).toEqual({
      exists: true,
      value: { count: 11 },
      version: 1
    });
  });

  // The competing process must receive SQLite BUSY/LOCKED, not the in-process path-set error.
  it("prevents a second process from opening a database held by the owner process", async () => {
    const { path, store } = createStore();
    try {
      await store.writeIf(address, "held", 0);
      const moduleUrl = new URL("../../dist/core/sqlite-memory-store.js", import.meta.url).href;
      const script = `
        import { SQLiteVersionedMemoryStore } from ${JSON.stringify(moduleUrl)};
        try {
          const second = new SQLiteVersionedMemoryStore(process.argv[1]);
          second.close();
          console.log("UNEXPECTEDLY_OPENED");
        } catch (error) {
          console.log(JSON.stringify({ code: error?.code, errcode: error?.errcode, message: String(error?.message ?? error) }));
        }
      `;
      const child = spawnSync(process.execPath, ["--input-type=module", "-e", script, path], {
        encoding: "utf8",
        timeout: 15_000
      });

      expect(child.error).toBeUndefined();
      expect(child.status).toBe(0);
      const lockError = JSON.parse(child.stdout.trim()) as { errcode?: number };
      expect([5, 6]).toContain(lockError.errcode);
    } finally {
      store.close();
    }
  });

});
