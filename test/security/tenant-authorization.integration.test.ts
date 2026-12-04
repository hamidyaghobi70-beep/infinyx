import { describe, expect, it } from "vitest";
import { createTestPrincipal } from "./test-principal.js";
import {
  requireTenantPermission
} from "../../src/security/tenant-authorization.js";
import {
  withTenantTransaction,
  type SqlQueryResult,
  type TenantSqlClient,
  type TenantSqlPool
} from "../../src/persistence/tenant-transaction.js";

const tenantId = "tenant-policy-test";

function membershipPool(role: string | null): TenantSqlPool {
  const client: TenantSqlClient = {
    async query<Row = Record<string, unknown>>(
      sql: string
    ): Promise<SqlQueryResult<Row>> {
      if (sql.includes("FROM tenant_memberships") && role !== null) {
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
    release() {}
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
});
