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
  let rotationApplied = true;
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
      if (sql.includes("UPDATE rinovyx_meta_provider_connections")) {
        return {
          rows: (rotationApplied ? [{ provider_account_id: "ig-account-1" }] : []) as Row[],
          rowCount: rotationApplied ? 1 : 0
        };
      }
      return { rows: [] as Row[], rowCount: 1 };
    },
    release() {}
  };
  const pool: TenantSqlPool = { async connect() { return client; } };
  return {
    pool,
    statements,
    setRotationApplied(value: boolean) { rotationApplied = value; }
  };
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

  it("rotates a token only when the stored credential still matches the expected version", async () => {
    const { pool, statements } = makePool();
    const principal = await createTestPrincipal({ issuer: "https://issuer.example", audience: "rinovyx-api", subject: "test-subject", userId });
    const oldIssuedAt = new Date("2026-12-11T00:00:00.000Z");
    const oldExpiresAt = new Date("2027-01-01T00:00:00.000Z");
    const newIssuedAt = new Date("2026-12-12T00:00:00.000Z");
    const newExpiresAt = new Date("2027-02-01T00:00:00.000Z");
    const rotated = await withTenantTransaction(pool, principal, tenantId, async transaction =>
      createPostgresMetaProviderConnectionRepository(transaction).rotateAccessToken({
        providerAccountId: "ig-account-1",
        expectedEncryptedAccessToken: Buffer.from("old-ciphertext"),
        expectedTokenIssuedAt: oldIssuedAt,
        expectedTokenExpiresAt: oldExpiresAt,
        encryptedAccessToken: Buffer.from("new-ciphertext"),
        tokenIssuedAt: newIssuedAt,
        tokenExpiresAt: newExpiresAt
      })
    );
    expect(rotated).toBe(true);
    const update = statements.find(item => item.sql.includes("UPDATE rinovyx_meta_provider_connections"));
    expect(update?.sql).toContain("encrypted_access_token = $3");
    expect(update?.sql).toContain("token_issued_at = $4");
    expect(update?.sql).toContain("token_expires_at = $5");
    expect(update?.sql).toContain("token_expires_at > now()");
    expect(update?.values[0]).toBe(tenantId);
    expect(update?.values[1]).toBe("ig-account-1");
    expect(update?.values[2]).toEqual(Buffer.from("old-ciphertext"));
  });

  it("does not overwrite a credential rotated by another worker", async () => {
    const { pool, setRotationApplied } = makePool();
    setRotationApplied(false);
    const principal = await createTestPrincipal({ issuer: "https://issuer.example", audience: "rinovyx-api", subject: "test-subject", userId });
    const rotated = await withTenantTransaction(pool, principal, tenantId, async transaction =>
      createPostgresMetaProviderConnectionRepository(transaction).rotateAccessToken({
        providerAccountId: "ig-account-1",
        expectedEncryptedAccessToken: Buffer.from("stale-ciphertext"),
        expectedTokenIssuedAt: new Date("2026-12-11T00:00:00.000Z"),
        expectedTokenExpiresAt: new Date("2027-01-01T00:00:00.000Z"),
        encryptedAccessToken: Buffer.from("new-ciphertext"),
        tokenIssuedAt: new Date("2026-12-12T00:00:00.000Z"),
        tokenExpiresAt: new Date("2027-02-01T00:00:00.000Z")
      })
    );
    expect(rotated).toBe(false);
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
        tokenIssuedAt: new Date("2026-12-11T00:00:00.000Z"),
        tokenExpiresAt: new Date("2027-01-01T00:00:00.000Z"),
        connectedByUserId: "22222222-2222-4222-8222-222222222222"
      });
    })).rejects.toThrow();
  });
});
