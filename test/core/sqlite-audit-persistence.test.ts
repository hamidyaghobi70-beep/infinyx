import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuditPersistenceError, type AuditEvent } from "../../src/core/audit-persistence.js";
import { SQLiteAuditPersistence } from "../../src/core/sqlite-audit-persistence.js";

const directories: string[] = [];
const event: AuditEvent = {
  eventId: "evt-001",
  schemaVersion: 1,
  eventType: "protected-operation.intent",
  operationId: "op-001",
  operationDefinitionId: "transfer.v1",
  occurredAt: "2026-12-04T12:00:00.000Z",
  payload: {}
};

function createStore() {
  const directory = mkdtempSync(join(tmpdir(), "infinyx-audit-"));
  directories.push(directory);
  const path = join(directory, "audit.sqlite");
  return { directory, path, store: new SQLiteAuditPersistence(path) };
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("SQLiteAuditPersistence", () => {
  it("returns a receipt only after the committed event can be read back", async () => {
    const { store } = createStore();
    try {
      const receipt = await store.append(event);
      expect(receipt).toMatchObject({
        status: "committed",
        eventId: event.eventId,
        sequence: 1
      });
      await expect(store.readByEventId(event.eventId)).resolves.toMatchObject({
        ...event,
        sequence: 1,
        recordedAt: expect.any(String)
      });
    } finally {
      await store.close();
    }
  });

  it("preserves committed events after close and reopen", async () => {
    const { path, store } = createStore();
    await store.append(event);
    await store.close();

    const reopened = new SQLiteAuditPersistence(path);
    try {
      await expect(reopened.readByEventId(event.eventId)).resolves.toMatchObject({
        eventId: event.eventId,
        operationId: event.operationId,
        sequence: 1
      });
    } finally {
      await reopened.close();
    }
  });

  it("treats an identical event ID and content as idempotent", async () => {
    const { store } = createStore();
    try {
      const first = await store.append(event);
      const second = await store.append({ ...event, payload: {} });
      expect(second).toEqual({
        status: "already_committed",
        eventId: event.eventId,
        sequence: first.sequence,
        committedAt: first.committedAt
      });
    } finally {
      await store.close();
    }
  });

  it("rejects reuse of an event ID with different content without changing the original", async () => {
    const { store } = createStore();
    try {
      await store.append(event);
      await expect(store.append({ ...event, operationDefinitionId: "transfer.v2" }))
        .rejects.toMatchObject({ code: "AUDIT_EVENT_ID_CONFLICT" });
      await expect(store.readByEventId(event.eventId)).resolves.toMatchObject({
        payload: event.payload,
        sequence: 1
      });
    } finally {
      await store.close();
    }
  });

  it("reconciles a COMMIT that became durable before the acknowledgement failed", async () => {
    const { store } = createStore();
    const originalExec = DatabaseSync.prototype.exec;
    let injected = false;
    const execSpy = vi.spyOn(DatabaseSync.prototype, "exec").mockImplementation(
      function (this: DatabaseSync, sql: string): void {
        originalExec.call(this, sql);
        if (!injected && sql.trim().toUpperCase() === "COMMIT;") {
          injected = true;
          throw new Error("injected lost COMMIT acknowledgement");
        }
      }
    );

    try {
      const receipt = await store.append(event);
      expect(injected).toBe(true);
      expect(receipt).toMatchObject({
        status: "already_committed",
        eventId: event.eventId,
        sequence: 1
      });
      await expect(store.readByEventId(event.eventId)).resolves.toMatchObject({
        eventId: event.eventId,
        operationId: event.operationId,
        sequence: 1
      });
    } finally {
      execSpy.mockRestore();
      await store.close();
    }
  });

  it("rolls back a failed insert and returns no acknowledgement", async () => {
    const { path, store } = createStore();
    await store.close();
    const setup = new DatabaseSync(path);
    setup.exec(`
      CREATE TRIGGER reject_audit_insert
      BEFORE INSERT ON audit_events
      BEGIN
        SELECT RAISE(ABORT, 'injected audit insert failure');
      END;
    `);
    setup.close();

    const failing = new SQLiteAuditPersistence(path);
    try {
      await expect(failing.append(event)).rejects.toMatchObject({
        code: "AUDIT_STORAGE_UNAVAILABLE"
      });
      await expect(failing.readByEventId(event.eventId)).resolves.toBeNull();
    } finally {
      await failing.close();
    }
  });

  it("rejects all unapproved payload fields before persistence", async () => {
    const { store } = createStore();
    try {
      await expect(store.append({
        ...event,
        payload: { authorization: "Bearer example" }
      })).rejects.toMatchObject({ code: "AUDIT_VALIDATION_FAILED" });
      await expect(store.append({
        ...event,
        eventId: "evt-unapproved",
        payload: { actorId: "alpha-user" }
      })).rejects.toMatchObject({ code: "AUDIT_VALIDATION_FAILED" });
      await expect(store.readByEventId(event.eventId)).resolves.toBeNull();
    } finally {
      await store.close();
    }
  });

  it("maps database directory creation failures to AUDIT_STORAGE_UNAVAILABLE", () => {
    const directory = mkdtempSync(join(tmpdir(), "infinyx-audit-path-"));
    directories.push(directory);
    const blockingFile = join(directory, "not-a-directory");
    writeFileSync(blockingFile, "block");
    expect(() => new SQLiteAuditPersistence(join(blockingFile, "audit.sqlite")))
      .toThrow(expect.objectContaining({ code: "AUDIT_STORAGE_UNAVAILABLE" }));
  });

  it("rejects a second owner connection in the same process", async () => {
    const { path, store } = createStore();
    try {
      expect(() => new SQLiteAuditPersistence(path)).toThrow(AuditPersistenceError);
    } finally {
      await store.close();
    }
  });

  it("can be reopened and read by a separate Node process", async () => {
    const { path, store } = createStore();
    await store.append(event);
    await store.close();

    const moduleUrl = new URL("../../dist/core/sqlite-audit-persistence.js", import.meta.url).href;
    const script = `
      import { SQLiteAuditPersistence } from ${JSON.stringify(moduleUrl)};
      const store = new SQLiteAuditPersistence(process.argv[1]);
      const record = await store.readByEventId("evt-001");
      console.log(JSON.stringify(record));
      await store.close();
    `;
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", script, path], {
      encoding: "utf8",
      timeout: 10_000
    });
    expect(child.error).toBeUndefined();
    expect(child.status).toBe(0);
    expect(JSON.parse(child.stdout.trim())).toMatchObject({
      eventId: event.eventId,
      operationId: event.operationId,
      sequence: 1
    });
  });

  it("prevents a second process from opening the owned Audit database", async () => {
    const { path, store } = createStore();
    const moduleUrl = new URL("../../dist/core/sqlite-audit-persistence.js", import.meta.url).href;
    const script = `
      import { SQLiteAuditPersistence } from ${JSON.stringify(moduleUrl)};
      try {
        const second = new SQLiteAuditPersistence(process.argv[1]);
        await second.close();
        console.log("unexpected-open");
      } catch (error) {
        console.log(error?.code ?? error?.name ?? "open-failed");
        process.exitCode = 2;
      }
    `;
    try {
      const child = spawnSync(process.execPath, ["--input-type=module", "-e", script, path], {
        encoding: "utf8",
        timeout: 15_000
      });
      expect(child.error).toBeUndefined();
      expect(child.status).toBe(2);
      expect(child.stdout.trim()).not.toBe("unexpected-open");
    } finally {
      await store.close();
    }
  });

  it("serializes concurrent appends without losing unique events", async () => {
    const { store } = createStore();
    try {
      const events = Array.from({ length: 12 }, (_, index): AuditEvent => ({
        ...event,
        eventId: `evt-${index}`,
        operationId: `op-${index}`
      }));
      const receipts = await Promise.all(events.map(item => store.append(item)));
      expect(new Set(receipts.map(item => item.sequence)).size).toBe(events.length);
      for (const item of events) {
        await expect(store.readByEventId(item.eventId)).resolves.not.toBeNull();
      }
    } finally {
      await store.close();
    }
  }, 15_000);

  it("fails closed on a deterministic SQLITE_FULL write-failure fixture", async () => {
    const { path, store } = createStore();
    await store.close();
    const setup = new DatabaseSync(path);
    setup.exec(`
      CREATE TRIGGER simulate_sqlite_full
      BEFORE INSERT ON audit_events
      BEGIN
        SELECT RAISE(ABORT, 'database or disk is full');
      END;
    `);
    setup.close();
    const failing = new SQLiteAuditPersistence(path);
    try {
      await expect(failing.append({ ...event, eventId: "evt-full" }))
        .rejects.toMatchObject({ code: "AUDIT_STORAGE_UNAVAILABLE" });
      await expect(failing.readByEventId("evt-full")).resolves.toBeNull();
    } finally {
      await failing.close();
    }
  });

  it("restores a closed-database backup and verifies integrity and event contents", async () => {
    const { directory, path, store } = createStore();
    await store.append(event);
    await store.close();
    const backupPath = join(directory, "audit.backup.sqlite");
    const restoredPath = join(directory, "restored.sqlite");
    // Offline copy only: the source connection is closed before backup.
    copyFileSync(path, backupPath);
    copyFileSync(backupPath, restoredPath);
    const restoredDb = new DatabaseSync(restoredPath);
    try {
      expect(restoredDb.prepare("PRAGMA integrity_check;").all())
        .toEqual([{ integrity_check: "ok" }]);
      expect(restoredDb.prepare(
        "SELECT event_id, operation_id, event_type FROM audit_events ORDER BY sequence;"
      ).all()).toEqual([{
        event_id: event.eventId,
        operation_id: event.operationId,
        event_type: event.eventType
      }]);
    } finally {
      restoredDb.close();
    }
    const restoredStore = new SQLiteAuditPersistence(restoredPath);
    try {
      await expect(restoredStore.readByEventId(event.eventId)).resolves.toMatchObject({
        eventId: event.eventId, operationId: event.operationId, sequence: 1
      });
    } finally {
      await restoredStore.close();
    }
  });
});
