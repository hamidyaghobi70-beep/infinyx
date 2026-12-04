import { afterEach, describe, expect, it, vi } from "vitest";

const fault = vi.hoisted(() => ({ throwAfterCommit: false }));

vi.mock("node:sqlite", async importOriginal => {
  const actual = await importOriginal<typeof import("node:sqlite")>();
  return {
    ...actual,
    DatabaseSync: class extends actual.DatabaseSync {
      override exec(sql: string): void {
        super.exec(sql);
        if (sql.trim().toUpperCase() === "COMMIT;" && fault.throwAfterCommit) {
          fault.throwAfterCommit = false;
          throw new Error("injected lost COMMIT acknowledgement");
        }
      }
    }
  };
});

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SQLiteAuditPersistence } from "../../src/core/sqlite-audit-persistence.js";
import type { AuditEvent } from "../../src/core/audit-persistence.js";

const directories: string[] = [];

afterEach(() => {
  fault.throwAfterCommit = false;
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("SQLiteAuditPersistence commit reconciliation", () => {
  it("reconciles a committed row when the COMMIT acknowledgement is lost", async () => {
    const directory = mkdtempSync(join(tmpdir(), "infinyx-audit-commit-"));
    directories.push(directory);
    const store = new SQLiteAuditPersistence(join(directory, "audit.sqlite"));
    const event: AuditEvent = {
      eventId: "evt-commit-ambiguous",
      schemaVersion: 1,
      eventType: "protected-operation.intent",
      operationId: "op-commit-ambiguous",
      operationDefinitionId: "test.v1",
      occurredAt: "2026-12-04T12:00:00.000Z",
      payload: { action: "test", allowed: true }
    };

    try {
      fault.throwAfterCommit = true;
      await expect(store.append(event)).resolves.toMatchObject({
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
      await store.close();
    }
  });
});
