import { describe, expect, it, vi } from "vitest";
import { createTestPrincipal } from "../security/test-principal.js";
import {
  createPostgresSubscriptionUnitOfWork
} from "../../src/subscriptions/postgres-subscription-unit-of-work.js";
import {
  applySubscriptionCommand
} from "../../src/subscriptions/subscription-service.js";
import type {
  SqlQueryResult,
  TenantSqlClient,
  TenantSqlPool
} from "../../src/persistence/tenant-transaction.js";

const principal = await createTestPrincipal({
  issuer: "https://identity.infinyx.test",
  audience: "infinyx-api",
  subject: "subscription-user",
  userId: "10000000-0000-4000-8000-000000000001",
  tenantId: "tenant-a"
});

const initialRow = {
  subscription_id: "sub-1",
  store_id: "tenant-a",
  plan_version_id: "basic-v1",
  price_version_id: "price-v1",
  status: "pending_payment",
  current_period_start: null,
  current_period_end: null,
  cancel_at_period_end: false,
  version: 0,
  updated_at: "2026-12-01T00:00:00.000Z"
};

const updatedRow = {
  ...initialRow,
  status: "active",
  current_period_start: "2026-12-09T12:00:00.000Z",
  current_period_end: "2027-01-09T12:00:00.000Z",
  version: 1,
  updated_at: "2026-12-09T12:00:00.000Z"
};

function fakePool(options: { failAudit?: boolean; storeId?: string } = {}) {
  const calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
  let released = 0;
  const client: TenantSqlClient = {
    async query<Row>(sql: string, values?: readonly unknown[]): Promise<SqlQueryResult<Row>> {
      calls.push({ sql, values });
      if (sql.includes("infinyx_get_current_tenant_membership")) {
        return { rows: [{
          membership_id: "00000000-0000-4000-8000-000000000010",
          role: "owner",
          generation: 1,
          version: "1"
        } as Row], rowCount: 1 };
      }
      if (sql.startsWith("INSERT INTO rinovyx_subscriptions")) {
        return { rows: [initialRow as Row], rowCount: 1 };
      }
      if (sql.includes("FROM rinovyx_subscriptions")) {
        return { rows: [{
          ...initialRow,
          store_id: options.storeId ?? initialRow.store_id
        } as Row], rowCount: 1 };
      }
      if (sql.startsWith("UPDATE rinovyx_subscriptions")) {
        return { rows: [updatedRow as Row], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO rinovyx_subscription_audit_events") && options.failAudit) {
        throw new Error("simulated audit insert failure");
      }
      return { rows: [], rowCount: 1 };
    },
    release() { released += 1; }
  };
  const pool: TenantSqlPool = {
    async connect() { return client; }
  };
  return { pool, calls, get released() { return released; } };
}

const commandInput = {
  authenticatedTenantId: "tenant-a",
  subscriptionId: "sub-1",
  actor: { actorId: principal.userId, actorType: "store_user" as const },
  correlationId: "corr-sub-1",
  auditEventId: "00000000-0000-4000-8000-000000000099",
  command: {
    type: "confirm_initial_payment" as const,
    expectedVersion: 0,
    payment: {
      verificationSource: "trusted_billing_boundary" as const,
      paymentReference: "verified-payment-1",
      verifiedAt: "2026-12-09T12:00:00.000Z",
      paidThrough: "2027-01-09T12:00:00.000Z"
    }
  }
};

describe("PostgreSQL subscription unit of work", () => {
  it("uses the existing authenticated tenant transaction and atomically appends audit", async () => {
    const db = fakePool();
    const unitOfWork = createPostgresSubscriptionUnitOfWork({
      pool: db.pool,
      principal,
      tenantId: "tenant-a"
    });

    const result = await applySubscriptionCommand(unitOfWork, commandInput);

    expect(result.status).toBe("updated");
    expect(db.calls[0]?.sql).toBe("BEGIN");
    expect(db.calls[1]?.sql).toContain("set_config('app.tenant_id'");
    expect(db.calls.some(call =>
      call.sql.includes("FROM rinovyx_subscriptions") &&
      call.sql.includes("tenant_id = $1")
    )).toBe(true);
    expect(db.calls.some(call =>
      call.sql.startsWith("UPDATE rinovyx_subscriptions") &&
      call.sql.includes("version = $3")
    )).toBe(true);
    expect(db.calls.some(call =>
      call.sql.includes("INSERT INTO rinovyx_subscription_audit_events")
    )).toBe(true);
    expect(db.calls.at(-1)?.sql).toBe("COMMIT");
    expect(db.released).toBe(1);
  });

  it("rolls back the aggregate update if the audit append fails", async () => {
    const db = fakePool({ failAudit: true });
    const unitOfWork = createPostgresSubscriptionUnitOfWork({
      pool: db.pool,
      principal,
      tenantId: "tenant-a"
    });

    await expect(applySubscriptionCommand(unitOfWork, commandInput))
      .rejects.toThrow();

    expect(db.calls.some(call => call.sql === "COMMIT")).toBe(false);
    expect(db.calls.at(-1)?.sql).toBe("ROLLBACK");
    expect(db.released).toBe(1);
  });

  it("rejects a different tenant before acquiring a connection", async () => {
    const db = fakePool();
    const connect = vi.spyOn(db.pool, "connect");
    const unitOfWork = createPostgresSubscriptionUnitOfWork({
      pool: db.pool,
      principal,
      tenantId: "tenant-a"
    });

    await expect(unitOfWork.transaction("tenant-b", async () => "unreachable"))
      .rejects.toThrow("Subscription unit of work tenant mismatch");

    expect(connect).not.toHaveBeenCalled();
    expect(db.calls).toHaveLength(0);
  });

  it("fails closed when the persisted store identity differs from the tenant workspace", async () => {
    const db = fakePool({ storeId: "store-b" });
    const unitOfWork = createPostgresSubscriptionUnitOfWork({
      pool: db.pool,
      principal,
      tenantId: "tenant-a"
    });

    await expect(applySubscriptionCommand(unitOfWork, commandInput))
      .rejects.toThrow("Persisted subscription store/tenant mismatch");

    expect(db.calls.at(-1)?.sql).toBe("ROLLBACK");
    expect(db.calls.some(call => call.sql.startsWith("UPDATE rinovyx_subscriptions"))).toBe(false);
  });

  it("creates a pending subscription with its creation audit in one transaction", async () => {
    const db = fakePool();
    const unitOfWork = createPostgresSubscriptionUnitOfWork({
      pool: db.pool,
      principal,
      tenantId: "tenant-a"
    });
    const occurredAt = "2026-12-09T12:00:00.000Z";
    const actor = { actorId: principal.userId, actorType: "store_user" as const };
    const auditEvent = {
      eventId: "00000000-0000-4000-8000-000000000101",
      tenantId: "tenant-a",
      subscriptionId: "sub-1",
      actor,
      action: "create_pending" as const,
      previousVersion: 0,
      resultingVersion: 0,
      occurredAt,
      correlationId: "corr-create-1"
    };

    const result = await unitOfWork.transaction("tenant-a", tx =>
      tx.createPending({
        record: {
          subscriptionId: "sub-1",
          storeId: "tenant-a",
          planVersionId: "basic-v1",
          priceVersionId: "price-v1",
          status: "pending_payment",
          currentPeriodStart: null,
          currentPeriodEnd: null,
          cancelAtPeriodEnd: false,
          version: 0,
          updatedAt: occurredAt
        },
        actor,
        correlationId: "corr-create-1",
        occurredAt,
        auditEvent
      })
    );

    expect(result.status).toBe("written");
    expect(db.calls.some(call => call.sql.startsWith("INSERT INTO rinovyx_subscriptions"))).toBe(true);
    expect(db.calls.some(call => call.sql.includes("INSERT INTO rinovyx_subscription_audit_events"))).toBe(true);
    expect(db.calls.at(-1)?.sql).toBe("COMMIT");
  });

  it("rejects pending creation when store ID differs from the authenticated tenant", async () => {
    const db = fakePool();
    const unitOfWork = createPostgresSubscriptionUnitOfWork({
      pool: db.pool,
      principal,
      tenantId: "tenant-a"
    });
    const occurredAt = "2026-12-09T12:00:00.000Z";
    const actor = { actorId: principal.userId, actorType: "store_user" as const };
    const auditEvent = {
      eventId: "00000000-0000-4000-8000-000000000102",
      tenantId: "tenant-a",
      subscriptionId: "sub-2",
      actor,
      action: "create_pending" as const,
      previousVersion: 0,
      resultingVersion: 0,
      occurredAt,
      correlationId: "corr-create-2"
    };

    await expect(unitOfWork.transaction("tenant-a", tx =>
      tx.createPending({
        record: {
          subscriptionId: "sub-2",
          storeId: "tenant-b",
          planVersionId: "basic-v1",
          priceVersionId: "price-v1",
          status: "pending_payment",
          currentPeriodStart: null,
          currentPeriodEnd: null,
          cancelAtPeriodEnd: false,
          version: 0,
          updatedAt: occurredAt
        },
        actor,
        correlationId: "corr-create-2",
        occurredAt,
        auditEvent
      })
    )).rejects.toThrow("Only a new pending subscription can be created");

    expect(db.calls.some(call => call.sql.startsWith("INSERT INTO rinovyx_subscriptions"))).toBe(false);
  });

});
