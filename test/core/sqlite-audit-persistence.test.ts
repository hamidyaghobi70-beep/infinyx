import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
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
  payload: { actorId: "alpha-user", action: "transfer", allowed: true }
};

function createStore() {
  const directory = mkdtempSync(join(tmpdir(), "infinyx-audit-"));
  directories.push(directory);
  const path = join(directory, "audit.sqlite");
  return { directory, path, store: new SQLiteAuditPersistence(path) };
}

afterEach(() => {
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
      const second = await store.append({ ...event, payload: { allowed: true, action: "transfer", actorId: "alpha-user" } });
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
      await expect(store.append({ ...event, payload: { action: "different" } }))
        .rejects.toMatchObject({ code: "AUDIT_EVENT_ID_CONFLICT" });
      await expect(store.readByEventId(event.eventId)).resolves.toMatchObject({
        payload: event.payload,
        sequence: 1
      });
    } finally {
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

  it("rejects sensitive field names and oversized payloads before persistence", async () => {
    const { store } = createStore();
    try {
      await expect(store.append({
        ...event,
        payload: { authorization: "Bearer example" }
      })).rejects.toMatchObject({ code: "AUDIT_VALIDATION_FAILED" });
      await expect(store.append({
        ...event,
        eventId: "evt-large",
        payload: { detail: "x".repeat(1025) }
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
  });
});
