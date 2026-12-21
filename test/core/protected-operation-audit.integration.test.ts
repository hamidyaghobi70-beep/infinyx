import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuditPersistenceError } from "../../src/core/audit-persistence.js";
import type {
  AuditAppendReceipt,
  AuditEvent,
  AuditPersistencePort
} from "../../src/core/audit-persistence.js";
import { CoreEngine } from "../../src/core/core-engine.js";
import { createPrivateAlphaCore } from "../../src/core/private-alpha-core.js";

const directories: string[] = [];
const caller = { actorId: "private-alpha-test" };

function temporaryDatabasePath(): string {
  const directory = mkdtempSync(join(tmpdir(), "infinyx-audit-runtime-"));
  directories.push(directory);
  return join(directory, "audit.sqlite");
}

function receipt(event: AuditEvent): AuditAppendReceipt {
  return {
    status: "committed",
    eventId: event.eventId,
    sequence: 1,
    committedAt: new Date().toISOString()
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

class ControlledAudit implements AuditPersistencePort {
  readonly events: AuditEvent[] = [];
  closed = false;

  constructor(
    private readonly appendResult: (event: AuditEvent, index: number) => Promise<AuditAppendReceipt>
  ) {}

  append(event: AuditEvent): Promise<AuditAppendReceipt> {
    this.events.push(event);
    return this.appendResult(event, this.events.length - 1);
  }

  async readByEventId(): Promise<null> {
    return null;
  }

  async close(): Promise<void> {
    this.closed = true;
  }
}

function createTestCore(auditPersistence: AuditPersistencePort) {
  const core = new CoreEngine({
    policy: { evaluate: async () => ({ effect: "allow", reason: "test allow" }) },
    auditPersistence
  });
  const handler = vi.fn(async (value: string) => value.toUpperCase());
  const operation = core.registerProtectedOperation({
    id: "records.write",
    action: "record.write",
    resource: "record:test",
    validateInput: (value: unknown): value is string => typeof value === "string",
    handler
  });
  return { core, operation, handler };
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("Private Alpha protected-operation Audit integration", () => {
  it("commits intent before handler admission and outcome before returning success", async () => {
    const path = temporaryDatabasePath();
    const core = createPrivateAlphaCore(path, {
      policy: { evaluate: async () => ({ effect: "allow", reason: "test allow" }) }
    });
    const operation = core.registerProtectedOperation({
      id: "records.write",
      action: "record.write",
      resource: "record:durable",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: async (value: string) => value.toUpperCase()
    });

    await core.initialize();
    await core.start();
    await expect(core.protectedOperations.execute(operation, caller, "durable"))
      .resolves.toMatchObject({ status: "executed", value: "DURABLE" });
    await core.stop();

    const database = new DatabaseSync(path);
    try {
      const rows = database.prepare(
        "SELECT event_type, operation_id, operation_definition_id, payload_json FROM audit_events ORDER BY sequence"
      ).all() as Array<{
        event_type: string;
        operation_id: string;
        operation_definition_id: string;
        payload_json: string;
      }>;
      expect(rows).toHaveLength(2);
      expect(rows.map(row => row.event_type)).toEqual([
        "protected-operation.intent",
        "protected-operation.outcome"
      ]);
      expect(rows[0]?.operation_id).toBe(rows[1]?.operation_id);
      expect(rows.every(row => row.operation_definition_id === "records.write")).toBe(true);
      expect(rows.every(row => row.payload_json === "{}")).toBe(true);
    } finally {
      database.close();
    }
  });

  it("does not invoke a handler until the durable intent receipt resolves", async () => {
    const intent = deferred<AuditAppendReceipt>();
    const audit = new ControlledAudit((event, index) =>
      index === 0 ? intent.promise : Promise.resolve(receipt(event))
    );
    const { core, operation, handler } = createTestCore(audit);
    await core.initialize();
    await core.start();

    const execution = core.protectedOperations.execute(operation, caller, "value");
    await vi.waitFor(() => expect(audit.events).toHaveLength(1));
    expect(audit.events[0]?.eventType).toBe("protected-operation.intent");
    expect(handler).not.toHaveBeenCalled();

    intent.resolve(receipt(audit.events[0]!));
    await expect(execution).resolves.toMatchObject({ status: "executed", value: "VALUE" });
    expect(audit.events.map(event => event.eventType)).toEqual([
      "protected-operation.intent",
      "protected-operation.outcome"
    ]);
    await core.stop();
  });

  it("fails closed when intent persistence fails and never invokes the handler", async () => {
    const audit = new ControlledAudit(async (_event, index) => {
      if (index === 0) throw new AuditPersistenceError(
        "AUDIT_STORAGE_UNAVAILABLE",
        "injected intent failure"
      );
      throw new Error("unexpected append");
    });
    const { core, operation, handler } = createTestCore(audit);
    await core.initialize();
    await core.start();

    const result = await core.protectedOperations.execute(operation, caller, "value");
    expect(result).toMatchObject({
      status: "audit_unresolved",
      phase: "intent",
      auditState: "failed",
      failureCode: "AUDIT_STORAGE_UNAVAILABLE"
    });
    expect(handler).not.toHaveBeenCalled();
    await core.stop();
  });

  it("returns an unresolved outcome after side effects without replaying the handler", async () => {
    const audit = new ControlledAudit(async (event, index) => {
      if (index === 1) throw new AuditPersistenceError(
        "AUDIT_COMMIT_UNKNOWN",
        "injected uncertain outcome"
      );
      return receipt(event);
    });
    const { core, operation, handler } = createTestCore(audit);
    await core.initialize();
    await core.start();

    const result = await core.protectedOperations.execute(operation, caller, "value");
    expect(result).toMatchObject({
      status: "audit_unresolved",
      phase: "outcome",
      auditState: "unknown",
      failureCode: "AUDIT_COMMIT_UNKNOWN",
      handlerOutcome: "succeeded"
    });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(audit.events.map(event => event.eventType)).toEqual([
      "protected-operation.intent",
      "protected-operation.outcome"
    ]);
    await core.stop();
  });

  it("tracks cancellation persistence and reports it unresolved without dropping the terminal outcome", async () => {
    const handlerGate = deferred<string>();
    const handlerStarted = deferred<void>();
    const audit = new ControlledAudit(async (event, index) => {
      if (index === 1) throw new AuditPersistenceError(
        "AUDIT_STORAGE_UNAVAILABLE",
        "injected cancellation failure"
      );
      return receipt(event);
    });
    const core = new CoreEngine({
      policy: { evaluate: async () => ({ effect: "allow", reason: "test allow" }) },
      auditPersistence: audit
    });
    const operation = core.registerProtectedOperation({
      id: "records.cancel",
      action: "record.write",
      resource: "record:cancel",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: async (_value: string, context) => {
        handlerStarted.resolve();
        await handlerGate.promise;
        return context.signal.aborted ? "cancelled" : "completed";
      }
    });
    await core.initialize();
    await core.start();

    const controller = new AbortController();
    const execution = core.protectedOperations.execute(operation, caller, "value", {
      signal: controller.signal
    });
    await handlerStarted.promise;
    controller.abort();
    await vi.waitFor(() => expect(audit.events).toHaveLength(2));
    handlerGate.resolve("done");

    const result = await execution;
    expect(result).toMatchObject({
      status: "audit_unresolved",
      phase: "cancellation",
      auditState: "failed",
      failureCode: "AUDIT_STORAGE_UNAVAILABLE",
      handlerOutcome: "succeeded"
    });
    expect(audit.events.map(event => event.eventType)).toEqual([
      "protected-operation.intent",
      "protected-operation.cancellation",
      "protected-operation.outcome"
    ]);
    await core.stop();
  });
});
