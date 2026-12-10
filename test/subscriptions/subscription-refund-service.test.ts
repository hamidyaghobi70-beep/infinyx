import { describe, expect, it } from "vitest";
import {
  createSubscriptionRefundRequest,
  type CreateSubscriptionRefundRequestInput
} from "../../src/subscriptions/subscription-refund-service.js";
import { applySubscriptionRefundCommand } from "../../src/subscriptions/subscription-refund-command-service.js";
import { SubscriptionRefundRepositoryBoundaryError } from "../../src/subscriptions/subscription-refund-repository.js";
import type {
  SubscriptionRefundUnitOfWork,
  SubscriptionRefundTransaction,
  SubscriptionRefundAuditEvent,
  CreateSubscriptionRefundInput
} from "../../src/subscriptions/subscription-refund-repository.js";
import type { SubscriptionRefundRequest } from "../../src/subscriptions/subscription-refund-workflow.js";

const baseInput: CreateSubscriptionRefundRequestInput = {
  authenticatedTenantId: "tenant-a",
  refundRequestId: "refund-001",
  auditEventId: "audit-001",
  invoiceId: "invoice-001",
  originalPaymentEventId: "payment-001",
  amountMinorUnits: "7000",
  currencyCode: "IRR",
  idempotencyKey: "idem-001",
  correlationId: "corr-001",
  actor: { actorId: "owner-001", actorType: "store_user" },
  occurredAt: "2026-12-10T11:00:00.000Z"
};

function fakeUnit(options: {
  reserved?: string;
  paymentTenant?: string;
  paymentState?: "verified" | "unverified";
  failAuditWrites?: boolean;
} = {}) {
  const requests = new Map<string, SubscriptionRefundRequest>();
  const fingerprints = new Map<string, string>();
  const audit: SubscriptionRefundAuditEvent[] = [];
  let lockCount = 0;
  const payment = {
    tenantId: options.paymentTenant ?? "tenant-a",
    invoiceId: "invoice-001",
    paymentEventId: "payment-001",
    providerNamespace: "provider-x",
    providerAccountRef: "merchant-a",
    amountMinorUnits: "10000",
    currencyCode: "IRR",
    verificationState: options.paymentState ?? "verified"
  } as const;

  const tx: SubscriptionRefundTransaction = {
    async getById(input) {
      return [...requests.values()].find(r =>
        r.tenantId === input.tenantId && r.refundRequestId === input.refundRequestId
      ) ?? null;
    },
    async lockOriginalPayment(input) {
      lockCount++;
      return input.tenantId === payment.tenantId &&
        input.invoiceId === payment.invoiceId &&
        input.paymentEventId === payment.paymentEventId ? payment : null;
    },
    async getReservedRefundTotal() {
      if (options.reserved !== undefined) return options.reserved;
      return [...requests.values()]
        .filter(r => ["requested", "approved", "handoff_started", "unknown_outcome", "succeeded"].includes(r.status))
        .reduce((sum, r) => sum + BigInt(r.amountMinorUnits), 0n).toString();
    },
    async findByIdempotencyKey(input) {
      const request = requests.get(input.idempotencyKey);
      if (!request) return null;
      return { request, payloadFingerprint: fingerprints.get(input.idempotencyKey)! };
    },
    async createWithAudit(input: CreateSubscriptionRefundInput & { payloadFingerprint: string }) {
      const existing = requests.get(input.idempotencyKey);
      if (existing) {
        return fingerprints.get(input.idempotencyKey) === input.payloadFingerprint
          ? { status: "idempotent_replay" as const, request: existing }
          : { status: "idempotency_conflict" as const };
      }
      if (options.failAuditWrites) throw new Error("simulated audit insert failure");
      requests.set(input.idempotencyKey, input.request);
      fingerprints.set(input.idempotencyKey, input.payloadFingerprint);
      audit.push(input.auditEvent);
      return { status: "created" as const, request: input.request };
    },
    async compareAndSwapWithAudit(input) {
      const current = [...requests.values()].find(r => r.refundRequestId === input.refundRequestId);
      if (!current || current.tenantId !== input.tenantId || current.version !== input.expectedVersion) return false;
      const idempotencyEntry = [...requests.entries()].find(([, request]) =>
        request.refundRequestId === input.refundRequestId
      );
      if (!idempotencyEntry) return false;
      if (options.failAuditWrites) throw new Error("simulated audit insert failure");
      requests.set(idempotencyEntry[0], input.nextRequest);
      audit.push(input.auditEvent);
      return true;
    }
  };
  // The fake serializes transaction callbacks to model the repository's
  // required payment-row lock. This is a contract test, not PostgreSQL proof.
  let transactionTail: Promise<void> = Promise.resolve();
  const unit: SubscriptionRefundUnitOfWork = {
    async transaction(tenantId, work) {
      if (tenantId !== "tenant-a") throw new Error("tenant mismatch");
      const previous = transactionTail;
      let release!: () => void;
      transactionTail = new Promise<void>(resolve => { release = resolve; });
      await previous;
      try {
        return await work(tx);
      } finally {
        release();
      }
    }
  };
  return {
    unit,
    requests,
    audit,
    set failAuditWrites(value: boolean) { options.failAuditWrites = value; },
    get lockCount() { return lockCount; }
  };
}

describe("subscription refund request application service", () => {
  it("creates a tenant-scoped request and its initial audit contract", async () => {
    const db = fakeUnit();
    const result = await createSubscriptionRefundRequest(db.unit, baseInput);
    expect(result.status).toBe("created");
    if (result.status !== "created") return;
    expect(result.request.status).toBe("requested");
    expect(result.request.originalPaymentAmountMinorUnits).toBe("10000");
    expect(db.audit).toHaveLength(1);
    expect(db.audit[0]?.previousVersion).toBe(-1);
    expect(db.audit[0]?.resultingVersion).toBe(0);
    expect(db.lockCount).toBe(1);
  });

  it("does not persist a refund request when its initial audit insert fails", async () => {
    const db = fakeUnit({ failAuditWrites: true });
    await expect(createSubscriptionRefundRequest(db.unit, baseInput))
      .rejects.toThrow("simulated audit insert failure");
    expect(db.requests.size).toBe(0);
    expect(db.audit).toHaveLength(0);
  });

  it("returns the original request for an identical idempotent replay", async () => {
    const db = fakeUnit();
    const first = await createSubscriptionRefundRequest(db.unit, baseInput);
    const replay = await createSubscriptionRefundRequest(db.unit, {
      ...baseInput, refundRequestId: "refund-duplicate", auditEventId: "audit-duplicate"
    });
    expect(first.status).toBe("created");
    expect(replay.status).toBe("idempotent_replay");
    if (first.status === "created" && replay.status === "idempotent_replay") {
      expect(replay.request.refundRequestId).toBe(first.request.refundRequestId);
    }
    expect(db.audit).toHaveLength(1);
  });

  it("rejects reuse of an idempotency key with a changed immutable payload", async () => {
    const db = fakeUnit();
    const first = await createSubscriptionRefundRequest(db.unit, baseInput);
    expect(first.status).toBe("created");

    const changed = await createSubscriptionRefundRequest(db.unit, {
      ...baseInput,
      refundRequestId: "refund-changed-payload",
      auditEventId: "audit-changed-payload",
      amountMinorUnits: "6000"
    });

    expect(changed.status).toBe("idempotency_conflict");
    expect(db.requests.size).toBe(1);
    expect(db.audit).toHaveLength(1);
    expect(db.lockCount).toBe(1);
  });

  it("rejects cumulative reservations above the original payment", async () => {
    const db = fakeUnit({ reserved: "4000" });
    const result = await createSubscriptionRefundRequest(db.unit, baseInput);
    expect(result.status).toBe("refund_limit_exceeded");
    expect(db.requests.size).toBe(0);
    expect(db.audit).toHaveLength(0);
  });

  it("fails closed when original payment evidence is not verified", async () => {
    const db = fakeUnit({ paymentState: "unverified" });
    const result = await createSubscriptionRefundRequest(db.unit, baseInput);
    expect(result.status).toBe("original_payment_mismatch");
    expect(db.requests.size).toBe(0);
  });

  it("does not accept a payment snapshot from another tenant", async () => {
    const db = fakeUnit({ paymentTenant: "tenant-b" });
    const result = await createSubscriptionRefundRequest(db.unit, baseInput);
    expect(result.status).toBe("original_payment_not_found");
    expect(db.requests.size).toBe(0);
  });

  it("applies a version-fenced refund decision and appends its audit event", async () => {
    const db = fakeUnit();
    const created = await createSubscriptionRefundRequest(db.unit, baseInput);
    expect(created.status).toBe("created");
    if (created.status !== "created") return;

    const updated = await applySubscriptionRefundCommand(db.unit, {
      authorize: async ({ tenantId, transaction }) => {
        expect(tenantId).toBe("tenant-a");
        expect(transaction).toBeDefined();
        return true;
      }
    }, {
      authenticatedTenantId: "tenant-a",
      refundRequestId: created.request.refundRequestId,
      actor: { actorId: "finance-001", actorType: "platform_operator" },
      auditEventId: "audit-approve-001",
      correlationId: "corr-approve-001",
      command: { type: "approve", expectedVersion: 0, occurredAt: "2026-12-10T11:05:00.000Z" }
    });
    expect(updated.status).toBe("updated");
    if (updated.status === "updated") {
      expect(updated.request.status).toBe("approved");
      expect(updated.request.version).toBe(1);
    }
    expect(db.audit).toHaveLength(2);
    expect(db.audit[1]).toMatchObject({
      action: "approve",
      previousVersion: 0,
      resultingVersion: 1,
      tenantId: "tenant-a"
    });
  });

  it("preserves the refund version and state when its transition audit insert fails", async () => {
    const db = fakeUnit();
    const created = await createSubscriptionRefundRequest(db.unit, baseInput);
    expect(created.status).toBe("created");
    if (created.status !== "created") return;

    db.failAuditWrites = true;
    await expect(applySubscriptionRefundCommand(db.unit, {
      authorize: async () => true
    }, {
      authenticatedTenantId: "tenant-a",
      refundRequestId: created.request.refundRequestId,
      actor: { actorId: "finance-001", actorType: "platform_operator" },
      auditEventId: "audit-rollback",
      correlationId: "corr-rollback",
      command: { type: "approve", expectedVersion: 0, occurredAt: "2026-12-10T11:07:00.000Z" }
    })).rejects.toThrow("simulated audit insert failure");

    const persisted = db.requests.get("idem-001");
    expect(persisted).toMatchObject({ status: "requested", version: 0 });
    expect(db.audit).toHaveLength(1);
  });

  it("rejects stale refund command versions without appending audit", async () => {
    const db = fakeUnit();
    const created = await createSubscriptionRefundRequest(db.unit, baseInput);
    expect(created.status).toBe("created");
    if (created.status !== "created") return;
    const result = await applySubscriptionRefundCommand(db.unit, {
      authorize: async () => true
    }, {
      authenticatedTenantId: "tenant-a",
      refundRequestId: created.request.refundRequestId,
      actor: { actorId: "finance-001", actorType: "platform_operator" },
      auditEventId: "audit-stale",
      correlationId: "corr-stale",
      command: { type: "approve", expectedVersion: 9, occurredAt: "2026-12-10T11:05:00.000Z" }
    });
    expect(result).toEqual({ status: "version_conflict" });
    expect(db.audit).toHaveLength(1);
  });


  it("keeps unknown provider outcomes reserved against the refund limit", async () => {
    const db = fakeUnit();
    const created = await createSubscriptionRefundRequest(db.unit, baseInput);
    expect(created.status).toBe("created");
    if (created.status !== "created") return;

    const authorize = { authorize: async () => true };
    const commands = [
      { type: "approve" as const, expectedVersion: 0, occurredAt: "2026-12-10T11:01:00.000Z" },
      { type: "begin_handoff" as const, expectedVersion: 1, occurredAt: "2026-12-10T11:02:00.000Z" },
      { type: "mark_unknown_outcome" as const, expectedVersion: 2, occurredAt: "2026-12-10T11:03:00.000Z" }
    ];
    for (const [index, command] of commands.entries()) {
      const updated = await applySubscriptionRefundCommand(db.unit, authorize, {
        authenticatedTenantId: "tenant-a",
        refundRequestId: created.request.refundRequestId,
        actor: { actorId: "finance-001", actorType: "platform_operator" },
        auditEventId: `audit-unknown-${index}`,
        correlationId: "corr-unknown",
        command
      });
      expect(updated.status).toBe("updated");
    }

    const next = await createSubscriptionRefundRequest(db.unit, {
      ...baseInput,
      refundRequestId: "refund-after-unknown",
      auditEventId: "audit-after-unknown",
      idempotencyKey: "idem-after-unknown",
      amountMinorUnits: "4000"
    });
    expect(next.status).toBe("refund_limit_exceeded");
    expect(db.requests.size).toBe(1);
  });

  it("releases a rejected request from the reserved refund total", async () => {
    const db = fakeUnit();
    const created = await createSubscriptionRefundRequest(db.unit, baseInput);
    expect(created.status).toBe("created");
    if (created.status !== "created") return;

    const rejected = await applySubscriptionRefundCommand(db.unit, {
      authorize: async () => true
    }, {
      authenticatedTenantId: "tenant-a",
      refundRequestId: created.request.refundRequestId,
      actor: { actorId: "finance-001", actorType: "platform_operator" },
      auditEventId: "audit-reject-001",
      correlationId: "corr-reject",
      command: { type: "reject", expectedVersion: 0, occurredAt: "2026-12-10T11:04:00.000Z" }
    });
    expect(rejected.status).toBe("updated");

    const next = await createSubscriptionRefundRequest(db.unit, {
      ...baseInput,
      refundRequestId: "refund-after-reject",
      auditEventId: "audit-after-reject",
      idempotencyKey: "idem-after-reject",
      amountMinorUnits: "4000"
    });
    expect(next.status).toBe("created");
    expect(db.requests.size).toBe(2);
  });

  it("serializes concurrent partial-refund reservations and prevents over-refund", async () => {
    const db = fakeUnit();
    const firstInput: CreateSubscriptionRefundRequestInput = {
      ...baseInput,
      refundRequestId: "refund-concurrent-001",
      auditEventId: "audit-concurrent-001",
      idempotencyKey: "idem-concurrent-001"
    };
    const secondInput: CreateSubscriptionRefundRequestInput = {
      ...baseInput,
      refundRequestId: "refund-concurrent-002",
      auditEventId: "audit-concurrent-002",
      idempotencyKey: "idem-concurrent-002"
    };

    const results = await Promise.all([
      createSubscriptionRefundRequest(db.unit, firstInput),
      createSubscriptionRefundRequest(db.unit, secondInput)
    ]);

    expect(results.map(result => result.status).sort()).toEqual([
      "created",
      "refund_limit_exceeded"
    ]);
    expect(db.requests.size).toBe(1);
    expect(db.audit).toHaveLength(1);
    const reserved = [...db.requests.values()].reduce(
      (sum, request) => sum + BigInt(request.amountMinorUnits),
      0n
    );
    expect(reserved).toBeLessThanOrEqual(10000n);
  });

  it("returns one persisted request for concurrent identical idempotency keys", async () => {
    const db = fakeUnit();
    const firstInput: CreateSubscriptionRefundRequestInput = {
      ...baseInput,
      refundRequestId: "refund-concurrent-replay-001",
      auditEventId: "audit-concurrent-replay-001",
      idempotencyKey: "idem-concurrent-replay"
    };
    const secondInput: CreateSubscriptionRefundRequestInput = {
      ...baseInput,
      refundRequestId: "refund-concurrent-replay-002",
      auditEventId: "audit-concurrent-replay-002",
      idempotencyKey: "idem-concurrent-replay"
    };

    const results = await Promise.all([
      createSubscriptionRefundRequest(db.unit, firstInput),
      createSubscriptionRefundRequest(db.unit, secondInput)
    ]);

    expect(results.map(result => result.status).sort()).toEqual([
      "created",
      "idempotent_replay"
    ]);
    expect(db.requests.size).toBe(1);
    expect(db.audit).toHaveLength(1);
  });

  it("denies a refund command before persistence when authorization fails", async () => {
    const db = fakeUnit();
    const created = await createSubscriptionRefundRequest(db.unit, baseInput);
    expect(created.status).toBe("created");
    if (created.status !== "created") return;

    let authorizationReceivedTransaction = false;
    await expect(applySubscriptionRefundCommand(db.unit, {
      authorize: async ({ tenantId, transaction }) => {
        authorizationReceivedTransaction = tenantId === "tenant-a" && transaction !== undefined;
        return false;
      }
    }, {
      authenticatedTenantId: "tenant-a",
      refundRequestId: created.request.refundRequestId,
      actor: { actorId: "store-user-001", actorType: "store_user" },
      auditEventId: "audit-denied",
      correlationId: "corr-denied",
      command: { type: "approve", expectedVersion: 0, occurredAt: "2026-12-10T11:06:00.000Z" }
    })).rejects.toBeInstanceOf(SubscriptionRefundRepositoryBoundaryError);
    expect(authorizationReceivedTransaction).toBe(true);
    expect(db.audit).toHaveLength(1);
  });

});
