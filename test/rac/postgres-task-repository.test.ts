import { describe, expect, it } from "vitest";
import { mapRacTaskRow, parseRacRecoveryCount, RacTaskRepositoryError } from "../../src/rac/postgres-task-repository.js";

const base = {
  task_id: "8a54ef90-1a3e-4e8f-a9f1-0f47d59fdb33",
  tenant_id: "tenant-001",
  task_type: "marketing.draft",
  input_ref: "campaign:123",
  payload_version: 2,
  idempotency_key: "request-key-123456",
  status: "queued" as const,
  version: "2",
  attempt_count: 1,
  max_attempts: 3,
  available_at: new Date("2026-12-14T12:00:00.000Z"),
  worker_id: null,
  lease_token: null,
  lease_expires_at: null,
  last_error_code: null,
  created_at: new Date("2026-12-14T11:00:00.000Z"),
  updated_at: new Date("2026-12-14T12:00:00.000Z")
};

describe("RAC PostgreSQL task row mapping", () => {
  it("maps tenant scope, version and timestamps without adding payload data", () => {
    const task = mapRacTaskRow(base);
    expect(task.taskId).toBe(base.task_id);
    expect(task.scope).toEqual({ kind: "tenant", tenantId: "tenant-001" });
    expect(task.version).toBe(2);
    expect(task.payloadVersion).toBe(2);
    expect(task.createdAt).toBe("2026-12-14T11:00:00.000Z");
    expect(task.lease).toBeUndefined();
  });

  it("maps a complete lease and its fencing token", () => {
    const task = mapRacTaskRow({
      ...base,
      status: "leased",
      worker_id: "worker-01",
      lease_token: "8a54ef90-1a3e-4e8f-a9f1-0f47d59fdb33",
      lease_expires_at: "2026-12-14T12:02:00.000Z"
    });
    expect(task.lease?.workerId).toBe("worker-01");
    expect(task.lease?.leaseToken).toBe("8a54ef90-1a3e-4e8f-a9f1-0f47d59fdb33");
  });

  it("rejects partially populated lease metadata", () => {
    expect(() => mapRacTaskRow({
      ...base,
      status: "leased",
      worker_id: "worker-01"
    })).toThrow(RacTaskRepositoryError);
  });


  it("parses bounded database recovery counts", () => {
    expect(parseRacRecoveryCount("4")).toBe(4);
    expect(() => parseRacRecoveryCount("-1")).toThrow(RacTaskRepositoryError);
    expect(() => parseRacRecoveryCount("9007199254740992")).toThrow(RacTaskRepositoryError);
  });

  it("rejects unsafe database integer values", () => {
    expect(() => mapRacTaskRow({ ...base, version: "9007199254740992" }))
      .toThrow(RacTaskRepositoryError);
  });
});
