import { describe, expect, it } from "vitest";
import { createTestPrincipal } from "./test-principal.js";
import {
  withTenantTransaction,
  type TenantSqlClient,
  type TenantSqlPool
} from "../../src/persistence/tenant-transaction.js";
import { createPostgresMetaProviderConnectionRepository } from "../../src/persistence/meta-provider-connection-repository.js";

const tenantId = "meta-vault-test-tenant";
const userId = "11111111-1111-4111-8111-111111111111";

function makePool() {
  const statements: Array<{ sql: string; values: readonly unknown[] }> = [];
  const client: TenantSqlClient = {
    async query<Row>(sql: string, values: readonly unknown[] = []) {
      statements.push({ sql, values });
      if (sql.includes("FROM tenant_memberships")) {
        return { rows: [{
          membership_id: "membership-1", role: "owner", generation: 1, version: "1"
        }] as Row[], rowCount: 1 };
      }
      if (sql.includes("FROM rinovyx_meta_provider_connections")) {
        return { rows: [{
          provider: "instagram_login",
          provider_account_id: "ig-account-1",
          account_username: "rinovyx",
          encrypted_access_token: Buffer.from("encrypted"),
          granted_scopes: ["instagram_business_basic"],
          token_issued_at: new Date("2026-12-11T00:00:00.000Z"),
          token_expires_at: new Date("2027-01-01T00:00:00.000Z"),
          connected_by_user_id: userId
        }] as Row[], rowCount: 1 };
      }
      return { rows: [] as Row[], rowCount: 1 };
    },
    release() {}
  };
  const pool: TenantSqlPool = { async connect() { return client; } };
  return { pool, statements };
}

describe("Meta provider connection repository", () => {
  it("writes and reads only within the authenticated tenant context", async () => {
    const { pool, statements } = makePool();
    const principal = await createTestPrincipal({ issuer: "https://issuer.example", audience: "rinovyx-api", subject: "test-subject", userId });
    const result = await withTenantTransaction(pool, principal, tenantId, async transaction => {
      const repository = createPostgresMetaProviderConnectionRepository(transaction);
      await repository.upsert({
        provider: "instagram_login",
        providerAccountId: "ig-account-1",
        accountUsername: "rinovyx",
        encryptedAccessToken: Buffer.from("encrypted"),
        grantedScopes: ["instagram_business_basic"],
        tokenIssuedAt: new Date("2026-12-11T00:00:00.000Z"),
        tokenIssuedAt: new Date("2026-12-11T00:00:00.000Z"),
        tokenExpiresAt: new Date("2027-01-01T00:00:00.000Z"),
        connectedByUserId: userId
      });
      return repository.list();
    });
    expect(result).toHaveLength(1);
    expect(result[0]?.tenantId).toBe(tenantId);
    expect(statements.some(item => item.sql.includes("ON CONFLICT (tenant_id, provider, provider_account_id)"))).toBe(true);
    expect(statements.some(item => item.sql.includes("WHERE tenant_id = $1"))).toBe(true);
  });

  it("rejects a connection attributed to a different user", async () => {
    const { pool } = makePool();
    const principal = await createTestPrincipal({ issuer: "https://issuer.example", audience: "rinovyx-api", subject: "test-subject", userId });
    await expect(withTenantTransaction(pool, principal, tenantId, async transaction => {
      const repository = createPostgresMetaProviderConnectionRepository(transaction);
      await repository.upsert({
        provider: "instagram_login",
        providerAccountId: "ig-account-1",
        accountUsername: null,
        encryptedAccessToken: Buffer.from("encrypted"),
        grantedScopes: [],
        tokenExpiresAt: new Date("2027-01-01T00:00:00.000Z"),
        connectedByUserId: "22222222-2222-4222-8222-222222222222"
      });
    })).rejects.toThrow();
  });
});
