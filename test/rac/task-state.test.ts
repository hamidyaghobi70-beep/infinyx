import { describe, expect, it } from "vitest";
import { transitionRacTask, type RacTaskRecord } from "../../src/rac/task-state.js";

const now = "2026-12-14T12:00:00.000Z";
const later = "2026-12-14T12:01:00.000Z";
const token = "lease-token-1234567890";

function task(overrides: Partial<RacTaskRecord> = {}): RacTaskRecord {
  return {
    taskId: "task-001",
    scope: { kind: "tenant", tenantId: "tenant-001" },
    taskType: "marketing.draft",
    idempotencyKey: "request-001",
    payloadVersion: 1,
    status: "queued",
    version: 0,
    attemptCount: 0,
    maxAttempts: 3,
    availableAt: now,
    createdAt: now,
    updatedAt: now,
    ...overrides
  };
}

function leased(status: "leased" | "running" | "cancel_requested" = "leased"): RacTaskRecord {
  return task({
    status,
    lease: { workerId: "worker-01", leaseToken: token, leaseExpiresAt: later },
    ...(status === "running" || status === "cancel_requested" ? { attemptCount: 1 } : {})
  });
}

describe("RAC deterministic task state machine", () => {
  it("leases an available task without counting an execution attempt", () => {
    const result = transitionRacTask(task(), {
      type: "lease", workerId: "worker-01", leaseToken: token, leaseExpiresAt: later, now
    });
    expect(result.status).toBe("leased");
    expect(result.attemptCount).toBe(0);
    expect(result.version).toBe(1);
  });

  it("rejects a task before its availability time", () => {
    expect(() => transitionRacTask(task({ availableAt: later }), {
      type: "lease", workerId: "worker-01", leaseToken: token, leaseExpiresAt: "2026-12-14T12:02:00.000Z", now
    })).toThrow(/not available/);
  });

  it("increments attempts only when execution starts", () => {
    const result = transitionRacTask(leased(), { type: "start", leaseToken: token, now });
    expect(result.status).toBe("running");
    expect(result.attemptCount).toBe(1);
  });

  it("requires the current lease token for worker transitions", () => {
    expect(() => transitionRacTask(leased("running"), {
      type: "complete", leaseToken: "wrong-lease-token-123", now
    })).toThrow(/does not match/);
  });


  it("renews an active lease only for its current worker and fencing token", () => {
    const result = transitionRacTask(leased("running"), {
      type: "renew_lease",
      workerId: "worker-01",
      leaseToken: token,
      leaseExpiresAt: "2026-12-14T12:02:00.000Z",
      now
    });
    expect(result.status).toBe("running");
    expect(result.lease?.leaseExpiresAt).toBe("2026-12-14T12:02:00.000Z");
    expect(result.attemptCount).toBe(1);
  });

  it("rejects lease renewal by another worker or beyond the maximum horizon", () => {
    expect(() => transitionRacTask(leased("running"), {
      type: "renew_lease",
      workerId: "worker-02",
      leaseToken: token,
      leaseExpiresAt: "2026-12-14T12:02:00.000Z",
      now
    })).toThrow(/worker identity/);
    expect(() => transitionRacTask(leased("running"), {
      type: "renew_lease",
      workerId: "worker-01",
      leaseToken: token,
      leaseExpiresAt: "2026-12-14T12:16:00.000Z",
      now
    })).toThrow(/no more than 900 seconds/);
  });

  it("completes only running work and releases its lease", () => {
    const result = transitionRacTask(leased("running"), { type: "complete", leaseToken: token, now });
    expect(result.status).toBe("succeeded");
    expect(result.lease).toBeUndefined();
  });

  it("moves retryable failures to retry_wait while attempts remain", () => {
    const result = transitionRacTask(leased("running"), {
      type: "retry", leaseToken: token, now, retryAt: later, retryable: true, errorCode: "TEMPORARY_FAILURE"
    });
    expect(result.status).toBe("retry_wait");
    expect(result.availableAt).toBe(later);
    expect(result.lease).toBeUndefined();
  });

  it("dead-letters retryable work after the attempt budget is exhausted", () => {
    const result = transitionRacTask(leased("running"), {
      type: "retry", leaseToken: token, now, retryAt: later, retryable: true, errorCode: "TEMPORARY_FAILURE"
    });
    const exhausted = transitionRacTask({ ...result, status: "running", attemptCount: 3,
      lease: { workerId: "worker-01", leaseToken: token, leaseExpiresAt: "2026-12-14T12:02:00.000Z" } }, {
      type: "retry", leaseToken: token, now: later, retryAt: later, retryable: true, errorCode: "TEMPORARY_FAILURE"
    });
    expect(exhausted.status).toBe("dead_letter");
  });

  it("cancels queued work immediately but requests cancellation for active work", () => {
    expect(transitionRacTask(task(), { type: "request_cancel", now }).status).toBe("cancelled");
    expect(transitionRacTask(leased("running"), { type: "request_cancel", now }).status).toBe("cancel_requested");
  });

  it("releases an expired lease before execution safely", () => {
    const result = transitionRacTask(task({
      status: "leased",
      lease: { workerId: "worker-01", leaseToken: token, leaseExpiresAt: now }
    }), { type: "expire_lease", now: later });
    expect(result.status).toBe("queued");
    expect(result.lease).toBeUndefined();
  });

  it("requires reconciliation instead of blindly retrying expired running work", () => {
    const result = transitionRacTask(task({
      status: "running",
      attemptCount: 1,
      lease: { workerId: "worker-01", leaseToken: token, leaseExpiresAt: now }
    }), { type: "expire_lease", now: later });
    expect(result.status).toBe("reconciliation_required");
    expect(result.lastErrorCode).toBe("LEASE_EXPIRED_DURING_EXECUTION");
  });


  it("keeps ambiguous expired execution in reconciliation until an explicit disposition", () => {
    const unresolved = transitionRacTask(task({
      status: "running",
      attemptCount: 1,
      lease: { workerId: "worker-01", leaseToken: token, leaseExpiresAt: now }
    }), { type: "expire_lease", now: later });
    expect(unresolved.status).toBe("reconciliation_required");
    expect(() => transitionRacTask(unresolved, { type: "request_cancel", now: later }))
      .toThrow(/Terminal/);
  });

  it("does not allow transitions out of terminal states", () => {
    expect(() => transitionRacTask(task({ status: "succeeded" }), {
      type: "request_cancel", now
    })).toThrow(/Terminal/);
  });
});
