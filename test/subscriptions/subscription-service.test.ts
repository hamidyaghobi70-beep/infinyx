import { describe, expect, it, vi } from "vitest";
import {
  applySubscriptionCommand
} from "../../src/subscriptions/subscription-service.js";
import type {
  SubscriptionTransaction,
  SubscriptionUnitOfWork
} from "../../src/subscriptions/subscription-repository.js";
import type { SubscriptionRecord } from "../../src/subscriptions/subscription-lifecycle.js";

const initial: SubscriptionRecord = {
  subscriptionId: "sub-1",
  storeId: "store-1",
  planVersionId: "basic-v1",
  priceVersionId: "price-v1",
  status: "pending_payment",
  currentPeriodStart: null,
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
  version: 0,
  updatedAt: "2026-12-01T00:00:00.000Z"
};

const payment = {
  verificationSource: "trusted_billing_boundary" as const,
  paymentReference: "verified-payment-1",
  verifiedAt: "2026-12-09T12:00:00.000Z",
  paidThrough: "2027-01-09T12:00:00.000Z"
};

function unitOfWorkFor(
  current: SubscriptionRecord | null,
  onWrite = vi.fn()
): SubscriptionUnitOfWork {
  const tx: SubscriptionTransaction = {
    getById: vi.fn(async () => current),
    createPending: vi.fn(async () => ({ status: "not_found" as const })),
    compareAndSwapWithAudit: vi.fn(async (input) => {
      onWrite(input);
      return { status: "written" as const, record: input.nextRecord };
    })
  };

  return {
    transaction: vi.fn(async (_tenantId, work) => work(tx))
  };
}

const baseInput = {
  authenticatedTenantId: "tenant-1",
  authenticatedStoreId: "store-1",
  subscriptionId: "sub-1",
  actor: { actorId: "user-1", actorType: "store_user" as const },
  correlationId: "corr-1",
  auditEventId: "audit-1",
  command: {
    type: "confirm_initial_payment" as const,
    expectedVersion: 0,
    payment
  }
};

describe("RINOVYX subscription application service", () => {
  it("persists the lifecycle transition and audit event through one tenant transaction", async () => {
    const onWrite = vi.fn();
    const uow = unitOfWorkFor(initial, onWrite);

    const result = await applySubscriptionCommand(uow, baseInput);

    expect(result.status).toBe("updated");
    expect(uow.transaction).toHaveBeenCalledWith("tenant-1", expect.any(Function));
    expect(onWrite).toHaveBeenCalledWith(expect.objectContaining({
      key: { tenantId: "tenant-1", subscriptionId: "sub-1" },
      expectedVersion: 0,
      auditEvent: expect.objectContaining({
        tenantId: "tenant-1",
        previousVersion: 0,
        resultingVersion: 1,
        action: "confirm_initial_payment"
      })
    }));
  });

  it("does not write when the subscription does not exist", async () => {
    const onWrite = vi.fn();
    const uow = unitOfWorkFor(null, onWrite);

    const result = await applySubscriptionCommand(uow, baseInput);

    expect(result).toEqual({ status: "not_found" });
    expect(onWrite).not.toHaveBeenCalled();
  });

  it("rejects stale aggregate versions before attempting a write", async () => {
    const onWrite = vi.fn();
    const uow = unitOfWorkFor(initial, onWrite);

    const result = await applySubscriptionCommand(uow, {
      ...baseInput,
      command: { ...baseInput.command, expectedVersion: 4 }
    });

    expect(result).toEqual({ status: "version_conflict" });
    expect(onWrite).not.toHaveBeenCalled();
  });

  it("fails closed when the persisted subscription belongs to another store", async () => {
    const uow = unitOfWorkFor({ ...initial, storeId: "store-2" });

    await expect(applySubscriptionCommand(uow, baseInput))
      .rejects.toThrow("Persisted subscription store mismatch");
  });


  it("keeps tenant identity separate from store identity", async () => {
    const onWrite = vi.fn();
    const uow = unitOfWorkFor(initial, onWrite);

    await expect(applySubscriptionCommand(uow, {
      ...baseInput,
      authenticatedStoreId: "different-store"
    })).rejects.toThrow("Persisted subscription store mismatch");

    expect(onWrite).not.toHaveBeenCalled();
  });

  it("does not persist when lifecycle validation rejects the command", async () => {
    const onWrite = vi.fn();
    const uow = unitOfWorkFor(initial, onWrite);

    await expect(applySubscriptionCommand(uow, {
      ...baseInput,
      command: {
        type: "confirm_initial_payment",
        expectedVersion: 0,
        payment: { ...payment, paidThrough: payment.verifiedAt }
      }
    })).rejects.toThrow();

    expect(onWrite).not.toHaveBeenCalled();
  });
});
