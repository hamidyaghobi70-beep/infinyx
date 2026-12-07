import { chmodSync, closeSync, lstatSync, mkdirSync, openSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  MemoryAddress,
  VersionedMemoryDeleteResult,
  VersionedMemoryPort,
  VersionedMemoryRead,
  VersionedMemoryWriteResult
} from "./contracts.js";

interface EntryRow {
  readonly value_json: string | null;
  readonly version: number;
  readonly is_present: number;
}

const openDatabasePaths = new Set<string>();

/**
 * Local SQLite implementation for a single owning Node process.
 *
 * The connection uses SQLite EXCLUSIVE locking and synchronous transactions.
 * It is intentionally not a multi-process or distributed storage adapter.
 * Values are JSON encoded but NOT encrypted; do not store sensitive data.
 */
export class SQLiteVersionedMemoryStore implements VersionedMemoryPort {
  readonly #db: DatabaseSync;
  readonly #path: string;
  readonly #ownerPid: number;
  #closed = false;

  constructor(databasePath: string) {
    if (typeof databasePath !== "string" || databasePath.trim().length === 0 || databasePath === ":memory:") {
      throw new TypeError("A non-empty file path is required for persistent SQLite memory.");
    }

    const path = resolve(databasePath);
    if (openDatabasePaths.has(path)) {
      throw new Error("This SQLite memory database is already open in this process.");
    }

    ensurePrivateMemoryPath(path);
    openDatabasePaths.add(path);

    let database: DatabaseSync | undefined;
    try {
      database = new DatabaseSync(path);
      database.exec("PRAGMA journal_mode = DELETE;");
      database.exec("PRAGMA synchronous = FULL;");
      database.exec("PRAGMA locking_mode = EXCLUSIVE;");
      database.exec("PRAGMA busy_timeout = 5000;");
      initializeMemorySchema(database);
      this.#db = database;
      this.#path = path;
      this.#ownerPid = process.pid;
    } catch (error) {
      try { database?.close(); } catch { /* preserve original open failure */ }
      openDatabasePaths.delete(path);
      throw error;
    }
  }

  async read(address: MemoryAddress): Promise<unknown | null> {
    this.#assertOpen();
    const row = this.#getRow(address);
    if (!row || row.is_present !== 1) return null;
    if (typeof row.value_json !== "string") throw new TypeError("SQLite memory row has no JSON value.");
    return JSON.parse(row.value_json) as unknown;
  }

  async write(address: MemoryAddress, value: unknown): Promise<void> {
    this.#assertOpen();
    const serialized = serialize(value);
    this.#transaction(() => {
      const current = this.#getRow(address)?.version ?? 0;
      const next = nextVersion(current);
      this.#put(address, serialized, next, true);
    });
  }

  async delete(address: MemoryAddress): Promise<void> {
    this.#assertOpen();
    this.#transaction(() => {
      const row = this.#getRow(address);
      if (!row || row.is_present !== 1) return;
      this.#put(address, null, nextVersion(row.version), false);
    });
  }

  async readVersioned(address: MemoryAddress): Promise<VersionedMemoryRead> {
    this.#assertOpen();
    const row = this.#getRow(address);
    if (!row) return { exists: false, version: 0 };
    if (row.is_present !== 1) return { exists: false, version: row.version };
    if (typeof row.value_json !== "string") throw new TypeError("SQLite memory row has no JSON value.");
    return {
      exists: true,
      value: JSON.parse(row.value_json) as unknown,
      version: row.version
    };
  }

  async writeIf(
    address: MemoryAddress,
    value: unknown,
    expectedVersion: number
  ): Promise<VersionedMemoryWriteResult> {
    this.#assertOpen();
    assertVersion(expectedVersion);
    const serialized = serialize(value);
    return this.#transaction(() => {
      const currentVersion = this.#getRow(address)?.version ?? 0;
      if (currentVersion !== expectedVersion) {
        return { status: "conflict", currentVersion } as const;
      }
      const version = nextVersion(currentVersion);
      this.#put(address, serialized, version, true);
      return { status: "written", version } as const;
    });
  }

  async deleteIf(
    address: MemoryAddress,
    expectedVersion: number
  ): Promise<VersionedMemoryDeleteResult> {
    this.#assertOpen();
    assertVersion(expectedVersion);
    return this.#transaction(() => {
      const row = this.#getRow(address);
      const currentVersion = row?.version ?? 0;
      if (currentVersion !== expectedVersion) {
        return { status: "conflict", currentVersion } as const;
      }
      if (!row || row.is_present !== 1) {
        return { status: "not_found", version: currentVersion } as const;
      }
      const version = nextVersion(currentVersion);
      this.#put(address, null, version, false);
      return { status: "deleted", version } as const;
    });
  }

  /** List present opaque addresses for bounded expiry maintenance; never returns values. */
  async listAddresses(limit = 500, after?: MemoryAddress): Promise<readonly MemoryAddress[]> {
    this.#assertOpen();
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1_000) {
      throw new RangeError("Memory maintenance page size must be from 1 to 1000.");
    }
    if (after !== undefined) {
      if (!after || typeof after.namespace !== "string" || typeof after.key !== "string") {
        throw new TypeError("Memory maintenance cursor is invalid.");
      }
      const rows = this.#db.prepare(
        "SELECT namespace, key FROM memory_entries WHERE is_present = 1 AND (namespace > ? OR (namespace = ? AND key > ?)) ORDER BY namespace, key LIMIT ?"
      ).all(after.namespace, after.namespace, after.key, limit) as Array<{ namespace: string; key: string }>;
      return rows.map((row) => Object.freeze({ namespace: row.namespace, key: row.key }));
    }
    const rows = this.#db.prepare(
      "SELECT namespace, key FROM memory_entries WHERE is_present = 1 ORDER BY namespace, key LIMIT ?"
    ).all(limit) as Array<{ namespace: string; key: string }>;
    return rows.map((row) => Object.freeze({ namespace: row.namespace, key: row.key }));
  }

  /** Close the connection and release this process's exclusive database lock. */
  close(): void {
    if (this.#closed) return;
    this.#assertOwnerProcess();
    this.#db.close();
    this.#closed = true;
    openDatabasePaths.delete(this.#path);
  }

  #getRow(address: MemoryAddress): EntryRow | undefined {
    return this.#db.prepare(
      "SELECT value_json, version, is_present FROM memory_entries WHERE namespace = ? AND key = ?"
    ).get(address.namespace, address.key) as EntryRow | undefined;
  }

  #put(address: MemoryAddress, valueJson: string | null, version: number, is_present: boolean): void {
    this.#db.prepare(`
      INSERT INTO memory_entries (namespace, key, value_json, version, is_present)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(namespace, key) DO UPDATE SET
        value_json = excluded.value_json,
        version = excluded.version,
        is_present = excluded.is_present
    `).run(address.namespace, address.key, valueJson, version, is_present ? 1 : 0);
  }

  #transaction<T>(work: () => T): T {
    this.#db.exec("BEGIN IMMEDIATE;");
    try {
      const result = work();
      this.#db.exec("COMMIT;");
      return result;
    } catch (error) {
      try { this.#db.exec("ROLLBACK;"); } catch { /* preserve original transaction failure */ }
      throw error;
    }
  }

  #assertOwnerProcess(): void {
    if (process.pid !== this.#ownerPid) {
      throw new Error("SQLite memory connection cannot be used from a different process.");
    }
  }

  #assertOpen(): void {
    this.#assertOwnerProcess();
    if (this.#closed) throw new Error("SQLite memory store is closed.");
  }
}

function serialize(value: unknown): string {
  const serialized = JSON.stringify(value);
  if (typeof serialized !== "string") {
    throw new TypeError("SQLite memory values must be JSON-serializable.");
  }
  return serialized;
}

function assertVersion(version: number): void {
  if (!Number.isSafeInteger(version) || version < 0) {
    throw new RangeError("expectedVersion must be a non-negative safe integer.");
  }
}

function nextVersion(current: number): number {
  if (!Number.isSafeInteger(current) || current < 0 || current >= Number.MAX_SAFE_INTEGER) {
    throw new RangeError("Memory version space is exhausted.");
  }
  return current + 1;
}


/**
 * Memory files are service-owned and private by default. On POSIX, the final
 * directory must be owned by this process identity and have no group/other
 * permissions. The database file is created or tightened to mode 0600.
 * Windows ACLs are managed by the host and require deployment verification.
 */
function ensurePrivateMemoryPath(path: string): void {
  const directory = dirname(path);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const directoryStat = lstatSync(directory);
  if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) {
    throw new Error("SQLite memory directory must be a real private directory.");
  }
  if (process.platform !== "win32") {
    const owner = typeof process.getuid === "function" ? process.getuid() : undefined;
    if ((directoryStat.mode & 0o077) !== 0 || (owner !== undefined && directoryStat.uid !== owner)) {
      throw new Error("SQLite memory directory must be owned by the service identity and have mode 0700 or stricter.");
    }
  }

  try {
    const descriptor = openSync(path, "wx", 0o600);
    closeSync(descriptor);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const fileStat = lstatSync(path);
    if (!fileStat.isFile() || fileStat.isSymbolicLink()) {
      throw new Error("SQLite memory path must be a regular file, not a symlink or special file.");
    }
    if (process.platform !== "win32") {
      const owner = typeof process.getuid === "function" ? process.getuid() : undefined;
      if (owner !== undefined && fileStat.uid !== owner) {
        throw new Error("SQLite memory file must be owned by the service identity.");
      }
    }
    chmodSync(path, 0o600);
  }
}


const MEMORY_SCHEMA_VERSION = 1;

function initializeMemorySchema(database: DatabaseSync): void {
  const versionRow = database.prepare("PRAGMA user_version;").get() as { user_version?: unknown } | undefined;
  const version = versionRow?.user_version;
  if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 0) {
    throw new Error("SQLite memory schema version is invalid.");
  }
  if (version > MEMORY_SCHEMA_VERSION) {
    throw new Error("SQLite memory schema is newer than this runtime supports.");
  }

  if (version === 0) {
    database.exec("BEGIN IMMEDIATE;");
    try {
      database.exec([
        "CREATE TABLE IF NOT EXISTS memory_entries (",
        "  namespace TEXT NOT NULL,",
        "  key TEXT NOT NULL,",
        "  value_json TEXT,",
        "  version INTEGER NOT NULL CHECK (version >= 0),",
        "  is_present INTEGER NOT NULL CHECK (is_present IN (0, 1)),",
        "  PRIMARY KEY (namespace, key)",
        ");"
      ].join("\n"));
      // Validate before advancing user_version so an incompatible legacy table
      // is never permanently labelled as the current schema.
      assertMemorySchemaLayout(database);
      database.exec("PRAGMA user_version = 1;");
      database.exec("COMMIT;");
      return;
    } catch (error) {
      try { database.exec("ROLLBACK;"); } catch { /* preserve original migration failure */ }
      throw error;
    }
  }

  assertMemorySchemaLayout(database);
}

function assertMemorySchemaLayout(database: DatabaseSync): void {
  const columns = database.prepare("PRAGMA table_info(memory_entries);").all() as Array<{
    readonly name: string;
    readonly type: string;
    readonly notnull: number;
    readonly pk: number;
  }>;
  const expected = [
    { name: "namespace", type: "TEXT", notnull: 1, pk: 1 },
    { name: "key", type: "TEXT", notnull: 1, pk: 2 },
    { name: "value_json", type: "TEXT", notnull: 0, pk: 0 },
    { name: "version", type: "INTEGER", notnull: 1, pk: 0 },
    { name: "is_present", type: "INTEGER", notnull: 1, pk: 0 }
  ];
  if (columns.length !== expected.length || columns.some((column, index) => {
    const required = expected[index];
    return !required || column.name !== required.name || column.type.toUpperCase() !== required.type ||
      column.notnull !== required.notnull || column.pk !== required.pk;
  })) {
    throw new Error("SQLite memory schema does not match the supported versioned layout.");
  }
}
