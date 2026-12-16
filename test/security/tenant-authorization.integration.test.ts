import { describe, expect, it, vi } from "vitest";
import { createTestPrincipal } from "./test-principal.js";
import {
  requireTenantPermission
} from "../../src/security/tenant-authorization.js";
import {
  getTenantTransactionContext,
  withTenantTransaction,
  MerchantSuspendedError,
  type SqlQueryResult,
  type TenantSqlClient,
  type TenantSqlPool
} from "../../src/persistence/tenant-transaction.js";
import type { SecurityAuditSink } from "../../src/security/security-audit.js";
import { runAuthorizedTenantOperation } from "../../src/security/authorized-tenant-operation.js";

const tenantId = "tenant-policy-test";
const correlationId = "20000000-0000-4000-8000-000000000001";

function membershipPool(
  role: string | null,
  statements: string[] = [],
  onRelease: () => void = () => {},
  suspended = false
): TenantSqlPool {
  const client: TenantSqlClient = {
    async query<Row = Record<string, unknown>>(
      sql: string
    ): Promise<SqlQueryResult<Row>> {
      statements.push(sql);
      if (sql.includes("infinyx_get_active_merchant_suspension") && suspended) {
        return { rows: [{ suspension_id: "00000000-0000-4000-8000-000000000099" } as Row], rowCount: 1 };
      }
      if (sql.includes("infinyx_get_current_tenant_membership") && role !== null) {
        return {
          rows: [{
            membership_id: "00000000-0000-4000-8000-000000000001",
            role,
            status: "active",
            generation: 1,
            version: "1"
          } as Row],
          rowCount: 1
        };
      }
      return { rows: [], rowCount: 0 };
    },
    release() { onRelease(); }
  };
  return { async connect() { return client; } };
}

async function principal() {
  return createTestPrincipal({
    issuer: "https://authorization.infinyx.test",
    audience: "infinyx-api",
    subject: "policy-user",
    userId: "10000000-0000-4000-8000-000000000001"
  });
}

describe("tenant permission guard", () => {
  it("uses the membership snapshot locked at transaction entry for authorization", async () => {
    const identity = await principal();
    const statements: string[] = [];
    await expect(withTenantTransaction(
      membershipPool("manager", statements), identity, tenantId,
      transaction => requireTenantPermission(
        transaction, identity, "order.create", tenantId
      )
    )).resolves.toBeUndefined();
    expect(statements.filter(sql => sql.includes("infinyx_get_current_tenant_membership"))).toHaveLength(1);
  });

  it("allows a manager's declared order action within the active tenant", async () => {
    const identity = await principal();
    await expect(withTenantTransaction(
      membershipPool("manager"), identity, tenantId,
      transaction => requireTenantPermission(
        transaction, identity, "order.cancel", tenantId
      )
    )).resolves.toBeUndefined();
  });

  it("denies role escalation even when the caller has an active membership", async () => {
    const identity = await principal();
    await expect(withTenantTransaction(
      membershipPool("manager"), identity, tenantId,
      transaction => requireTenantPermission(
        transaction, identity, "tenant.members.manage", tenantId
      )
    )).rejects.toThrow("Tenant authorization failed.");
  });

  it("denies a resource whose tenant differs from the transaction tenant", async () => {
    const identity = await principal();
    await expect(withTenantTransaction(
      membershipPool("owner"), identity, tenantId,
      transaction => requireTenantPermission(
        transaction, identity, "customer.read", "tenant-other"
      )
    )).rejects.toThrow("Tenant authorization failed.");
  });

  it("denies missing membership before the protected callback executes", async () => {
    const identity = await principal();
    let callbackCalled = false;
    await expect(withTenantTransaction(
      membershipPool(null), identity, tenantId,
      async () => { callbackCalled = true; }
    )).rejects.toThrow("Tenant authorization failed.");
    expect(callbackCalled).toBe(false);
  });

  it("persists an authorization-denied audit event before rejecting the operation", async () => {
    const identity = await principal();
    const append = vi.fn(async (_event: Parameters<SecurityAuditSink["append"]>[0], _transaction?: Parameters<SecurityAuditSink["append"]>[1]) => undefined);
    const sink = { append } as unknown as SecurityAuditSink;
    const execute = vi.fn(async () => "must-not-run");
    const statements: string[] = [];
    await expect(runAuthorizedTenantOperation({
      pool: membershipPool("manager", statements),
      principal: identity,
      tenantId,
      resourceTenantId: tenantId,
      permission: "tenant.members.manage",
      audit: { sink, correlationId },
      execute
    })).rejects.toThrow("Tenant authorization failed.");
    expect(execute).not.toHaveBeenCalled();
    expect(append).toHaveBeenCalledOnce();
    expect(statements.at(-1)).toBe("COMMIT");
    expect(append.mock.calls[0]?.[0]).toMatchObject({
      type: "authorization.denied",
      outcome: "denied",
      actorUserId: identity.userId,
      tenantId,
      resourceType: "authorization",
      resourceId: "tenant.members.manage",
      reasonCode: "permission_missing"
    });
    expect(append.mock.calls[0]?.[1]).toBeDefined();
  });

  it("fails closed when the authorization-denied audit write fails", async () => {
    const identity = await principal();
    const sink = {
      append: vi.fn(async (_event: Parameters<SecurityAuditSink["append"]>[0], _transaction?: Parameters<SecurityAuditSink["append"]>[1]) => { throw new Error("storage unavailable"); })
    } as unknown as SecurityAuditSink;
    const execute = vi.fn(async () => "must-not-run");
    await expect(runAuthorizedTenantOperation({
      pool: membershipPool("manager"),
      principal: identity,
      tenantId,
      resourceTenantId: tenantId,
      permission: "tenant.members.manage",
      audit: { sink, correlationId },
      execute
    })).rejects.toThrow("Security audit persistence failed.");
    expect(execute).not.toHaveBeenCalled();
  });
  it("records membership denial globally only after rolling back the untrusted tenant transaction", async () => {
    const identity = await principal();
    const statements: string[] = [];
    let clientReleased = false;
    const append = vi.fn(async (event: { tenantId: string | null; type: string; reasonCode: string | null }) => {
      expect(clientReleased).toBe(true);
      expect(statements.at(-1)).toBe("ROLLBACK");
      expect(event).toMatchObject({
        tenantId: null,
        type: "tenant.access.denied",
        reasonCode: "inactive_membership"
      });
    });
    const sink = { append } as unknown as SecurityAuditSink;
    const execute = vi.fn(async () => "must-not-run");
    await expect(runAuthorizedTenantOperation({
      pool: membershipPool(null, statements, () => { clientReleased = true; }),
      principal: identity,
      tenantId,
      resourceTenantId: tenantId,
      permission: "order.create",
      audit: { sink, correlationId },
      execute
    })).rejects.toThrow("Tenant authorization failed.");
    expect(execute).not.toHaveBeenCalled();
    expect(append).toHaveBeenCalledOnce();
  });

  it("blocks commercial writes for suspended tenants and commits a denial audit", async () => {
    const identity = await principal();
    const statements: string[] = [];
    const append = vi.fn(async (_event: Parameters<SecurityAuditSink["append"]>[0], _transaction?: Parameters<SecurityAuditSink["append"]>[1]) => undefined);
    const sink = { append } as unknown as SecurityAuditSink;
    const execute = vi.fn(async () => "must-not-run");
    await expect(runAuthorizedTenantOperation({
      pool: membershipPool("manager", statements, () => {}, true),
      principal: identity,
      tenantId,
      resourceTenantId: tenantId,
      permission: "order.create",
      audit: { sink, correlationId },
      execute
    })).rejects.toBeInstanceOf(MerchantSuspendedError);
    expect(execute).not.toHaveBeenCalled();
    expect(statements.some(sql => sql.includes("pg_advisory_xact_lock"))).toBe(true);
    expect(statements.some(sql => sql.includes("infinyx_get_active_merchant_suspension"))).toBe(true);
    expect(statements.at(-1)).toBe("COMMIT");
    expect(append).toHaveBeenCalledOnce();
    expect(append.mock.calls[0]?.[0]).toMatchObject({
      type: "tenant.access.denied",
      outcome: "denied",
      tenantId,
      resourceType: "rinovyx.merchant_suspension",
      reasonCode: "merchant_suspended"
    });
  });

  it("allows read-scoped AI usage reconciliation while a tenant is suspended", async () => {
    const identity = await principal();
    const statements: string[] = [];
    const execute = vi.fn(async () => "settled");
    const sink = { append: vi.fn(async () => undefined) } as unknown as SecurityAuditSink;
    await expect(runAuthorizedTenantOperation({
      pool: membershipPool("manager", statements, () => {}, true),
      principal: identity,
      tenantId,
      resourceTenantId: tenantId,
      permission: "marketing.read",
      audit: { sink, correlationId },
      execute
    })).resolves.toBe("settled");
    expect(execute).toHaveBeenCalledOnce();
    expect(statements.some(sql => sql.includes("infinyx_get_active_merchant_suspension"))).toBe(false);
  });

  it("keeps debt-resolution permissions available while a tenant is suspended", async () => {
    const identity = await principal();
    const statements: string[] = [];
    const execute = vi.fn(async () => "payment-submitted");
    const sink = { append: vi.fn(async () => undefined) } as unknown as SecurityAuditSink;
    await expect(runAuthorizedTenantOperation({
      pool: membershipPool("owner", statements, () => {}, true),
      principal: identity,
      tenantId,
      resourceTenantId: tenantId,
      permission: "commission.manage",
      audit: { sink, correlationId },
      execute
    })).resolves.toBe("payment-submitted");
    expect(execute).toHaveBeenCalledOnce();
    expect(statements.some(sql => sql.includes("infinyx_get_active_merchant_suspension"))).toBe(false);
  });

  it("runs protected work only after transaction, membership and permission checks", async () => {
    const identity = await principal();
    const execute = vi.fn(async () => "protected-result");
    const sink = { append: vi.fn(async () => undefined) } as unknown as SecurityAuditSink;
    await expect(runAuthorizedTenantOperation({
      pool: membershipPool("manager"),
      principal: identity,
      tenantId,
      resourceTenantId: tenantId,
      permission: "order.create",
      audit: { sink, correlationId },
      execute
    })).resolves.toBe("protected-result");
    expect(execute).toHaveBeenCalledOnce();
    expect(sink.append).not.toHaveBeenCalled();
  });

  it("passes the live authorized transaction capability into protected work and expires it afterward", async () => {
    const identity = await principal();
    let capturedTransaction: Parameters<Parameters<typeof runAuthorizedTenantOperation>[0]["execute"]>[0] | undefined;
    let observedContext: ReturnType<typeof getTenantTransactionContext> | undefined;
    const sink = { append: vi.fn(async () => undefined) } as unknown as SecurityAuditSink;

    const result = await runAuthorizedTenantOperation({
      pool: membershipPool("owner"),
      principal: identity,
      tenantId,
      resourceTenantId: tenantId,
      permission: "tenant.read",
      audit: { sink, correlationId },
      execute: async transaction => {
        capturedTransaction = transaction;
        observedContext = getTenantTransactionContext(transaction, identity);
        await transaction.query("SELECT seller_store_profile");
        return "profile-read";
      }
    });

    expect(result).toBe("profile-read");
    expect(observedContext).toMatchObject({
      tenantId,
      userId: identity.userId,
      role: "owner"
    });
    expect(() => getTenantTransactionContext(capturedTransaction!, identity))
      .toThrow("Tenant authorization failed.");
  });

  it("never invokes protected work when permission is denied", async () => {
    const identity = await principal();
    const execute = vi.fn(async () => "must-not-run");
    const append = vi.fn(async (_event: Parameters<SecurityAuditSink["append"]>[0], _transaction?: Parameters<SecurityAuditSink["append"]>[1]) => undefined);
    const sink = { append } as unknown as SecurityAuditSink;
    await expect(runAuthorizedTenantOperation({
      pool: membershipPool("viewer"),
      principal: identity,
      tenantId,
      resourceTenantId: tenantId,
      permission: "order.cancel",
      audit: { sink, correlationId },
      execute
    })).rejects.toThrow("Tenant authorization failed.");
    expect(execute).not.toHaveBeenCalled();
    expect(append).toHaveBeenCalledOnce();
  });
});
