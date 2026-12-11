import { describe, expect, it } from "vitest";
import { createTestPrincipal } from "./test-principal.js";
import { withTenantTransaction, type TenantSqlClient, type TenantSqlPool } from "../../src/persistence/tenant-transaction.js";
import { createPostgresMetaOAuthTransactionRepository } from "../../src/persistence/meta-oauth-postgres-repository.js";
import { createRinovyxMetaOAuthAttempt } from "../../src/security/meta-oauth-transaction.js";
import { consumeMetaOAuthAttempt, persistMetaOAuthAttempt } from "../../src/security/meta-oauth-transaction-store.js";

const tenantId = "rinovyx-test-tenant";
const userId = "11111111-1111-4111-8111-111111111111";
const now = new Date("2026-12-11T00:00:00.000Z");

function fakePool(): { pool: TenantSqlPool; statements: { sql: string; values: readonly unknown[] }[] } {
  const statements: { sql: string; values: readonly unknown[] }[] = [];
  const state: { stored: {
    stateHash: Buffer; provider: string; tenantId: string; userId: string;
    verifier: Buffer; redirectUri: string; expiresAt: Date; consumed: boolean;
  } | null } = { stored: null };
  const client: TenantSqlClient = {
    async query<Row>(sql: string, values: readonly unknown[] = []) {
      statements.push({ sql, values });
      if (sql.includes("FROM tenant_memberships")) {
        return { rows: [{
          membership_id: "membership-1", role: "owner", generation: 1, version: "1"
        }] as Row[], rowCount: 1 };
      }
      if (sql.startsWith("INSERT INTO rinovyx_meta_oauth_transactions")) {
        state.stored = {
          stateHash: Buffer.from(values[0] as Buffer),
          provider: String(values[1]),
          tenantId: String(values[2]),
          userId: String(values[3]),
          verifier: Buffer.from(values[4] as Buffer),
          redirectUri: String(values[5]),
          expiresAt: new Date((values[6] as Date).getTime()),
          consumed: false
        };
        return { rows: [{ state_hash: state.stored.stateHash }] as Row[], rowCount: 1 };
      }
      if (sql.startsWith("UPDATE rinovyx_meta_oauth_transactions")) {
        if (!state.stored || state.stored.consumed ||
            !state.stored.stateHash.equals(values[0] as Buffer) ||
            state.stored.provider !== values[1] ||
            state.stored.tenantId !== values[2] ||
            state.stored.userId !== values[3] ||
            state.stored.expiresAt <= (values[4] as Date)) {
          return { rows: [] as Row[], rowCount: 0 };
        }
        state.stored.consumed = true;
        return { rows: [{
          provider: state.stored.provider,
          tenant_id: state.stored.tenantId,
          initiating_user_id: state.stored.userId,
          encrypted_code_verifier: state.stored.verifier,
          redirect_uri: state.stored.redirectUri,
          expires_at: state.stored.expiresAt
        }] as Row[], rowCount: 1 };
      }
      return { rows: [] as Row[], rowCount: 0 };
    },
    release() {}
  };
  return { pool: { connect: async () => client }, statements };
}

async function principal() {
  return createTestPrincipal({
    issuer: "https://issuer.example.test",
    audience: "infinyx-test",
    subject: "meta-oauth-user",
    userId
  });
}

async function inTenant<Result>(
  pool: TenantSqlPool,
  work: (repository: ReturnType<typeof createPostgresMetaOAuthTransactionRepository>) => Promise<Result>
): Promise<Result> {
  return withTenantTransaction(pool, await principal(), tenantId, transaction =>
    work(createPostgresMetaOAuthTransactionRepository(transaction))
  );
}

async function persistAttempt(
  pool: TenantSqlPool,
  attempt = createRinovyxMetaOAuthAttempt({
    provider: "instagram_login", tenantId, initiatingUserId: userId, now
  })
) {
  await inTenant(pool, repository => persistMetaOAuthAttempt(
    repository,
    attempt,
    Buffer.from("encrypted-pkce-verifier"),
    "https://app.example.test/api/integrations/meta/callback"
  ));
  return attempt;
}

describe("PostgreSQL Meta OAuth repository", () => {
  it("persists and atomically consumes a transaction using the authenticated tenant context", async () => {
    const { pool, statements } = fakePool();
    const attempt = await persistAttempt(pool);
    const result = await inTenant(pool, repository => consumeMetaOAuthAttempt(repository, {
      stateHash: attempt.stateHash,
      provider: attempt.provider,
      binding: { tenantId, initiatingUserId: userId },
      now: new Date(now.getTime() + 1000)
    }));

    expect(result?.tenantId).toBe(tenantId);
    expect(result?.initiatingUserId).toBe(userId);
    expect(result?.encryptedCodeVerifier).toEqual(Buffer.from("encrypted-pkce-verifier"));
    const consume = statements.find(item => item.sql.startsWith("UPDATE rinovyx_meta_oauth_transactions"));
    expect(consume?.sql).toContain("consumed_at IS NULL");
    expect(consume?.sql).toContain("expires_at > $5");
    expect(consume?.sql).toContain("tenant_id = $3");
    expect(consume?.sql).toContain("initiating_user_id = $4");
  });

  it("rejects replay after the first successful consume", async () => {
    const { pool } = fakePool();
    const attempt = await persistAttempt(pool);
    const consume = () => inTenant(pool, repository => consumeMetaOAuthAttempt(repository, {
      stateHash: attempt.stateHash,
      provider: attempt.provider,
      binding: { tenantId, initiatingUserId: userId },
      now: new Date(now.getTime() + 1000)
    }));

    expect(await consume()).not.toBeNull();
    expect(await consume()).toBeNull();
  });

  it("rejects an expired transaction", async () => {
    const { pool } = fakePool();
    const attempt = await persistAttempt(pool);

    const result = await inTenant(pool, repository => consumeMetaOAuthAttempt(repository, {
      stateHash: attempt.stateHash,
      provider: attempt.provider,
      binding: { tenantId, initiatingUserId: userId },
      now: new Date(attempt.expiresAt.getTime() + 1)
    }));

    expect(result).toBeNull();
  });

  it("rejects a provider mismatch without consuming the transaction", async () => {
    const { pool } = fakePool();
    const attempt = await persistAttempt(pool);

    const mismatched = await inTenant(pool, repository => consumeMetaOAuthAttempt(repository, {
      stateHash: attempt.stateHash,
      provider: "messenger_api",
      binding: { tenantId, initiatingUserId: userId },
      now: new Date(now.getTime() + 1000)
    }));
    const valid = await inTenant(pool, repository => consumeMetaOAuthAttempt(repository, {
      stateHash: attempt.stateHash,
      provider: attempt.provider,
      binding: { tenantId, initiatingUserId: userId },
      now: new Date(now.getTime() + 1000)
    }));

    expect(mismatched).toBeNull();
    expect(valid).not.toBeNull();
  });

  it("rejects a repository used outside an authenticated tenant transaction", () => {
    expect(() => createPostgresMetaOAuthTransactionRepository({
      query: async () => [],
    })).toThrow();
  });
});
