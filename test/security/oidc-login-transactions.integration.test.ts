import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPostgresPool } from "../../src/persistence/postgres-pool.js";
import { hashOpaqueSecret } from "../../src/web/session-crypto.js";
import { PostgresOidcLoginTransactionStore } from "../../src/web/oidc-login-transactions.js";

const databaseUrl = process.env.INFINYX_TEST_DATABASE_URL;
const integrationDescribe = databaseUrl ? describe : describe.skip;
const encryptionKey = Buffer.alloc(32, 83);

integrationDescribe("PostgreSQL OIDC login transactions under the runtime role", () => {
  let appPool: ReturnType<typeof createPostgresPool>;
  let adminPool: ReturnType<typeof createPostgresPool>;

  beforeAll(() => {
    appPool = createPostgresPool({
      DATABASE_URL: databaseUrl!, DATABASE_SSL: "disable",
      NODE_ENV: "test", DATABASE_POOL_MAX: "3", DATABASE_CONNECTION_TIMEOUT_MS: "5000",
      DATABASE_IDLE_TIMEOUT_MS: "1000", DATABASE_STATEMENT_TIMEOUT_MS: "5000"
    });
    adminPool = createPostgresPool({
      DATABASE_URL: process.env.DATABASE_URL!, DATABASE_SSL: "disable",
      NODE_ENV: "test", DATABASE_POOL_MAX: "2", DATABASE_CONNECTION_TIMEOUT_MS: "5000",
      DATABASE_IDLE_TIMEOUT_MS: "1000", DATABASE_STATEMENT_TIMEOUT_MS: "5000"
    });
  });

  afterAll(async () => {
    if (appPool) await appPool.end();
    if (adminPool) await adminPool.end();
  });

  it("creates, atomically consumes once, and purges expired OIDC state using rinovyx_runtime", async () => {
    const identity = await appPool.query<{ role_name: string }>("SELECT current_user AS role_name");
    expect(identity.rows[0]?.role_name).toBe("rinovyx_runtime");

    const state = randomBytes(32).toString("base64url");
    const binding = randomBytes(32).toString("base64url");
    const verifier = randomBytes(32).toString("base64url");
    const nonce = randomBytes(32).toString("base64url");
    const expiredState = randomBytes(32).toString("base64url");
    let now = new Date();
    const store = new PostgresOidcLoginTransactionStore(appPool, encryptionKey, () => new Date(now));

    try {
      await store.create(state, binding, { codeVerifier: verifier, nonce }, new Date(now.getTime() + 60_000));
      await expect(store.consume(state, randomBytes(32).toString("base64url"))).resolves.toBeNull();
      await expect(store.consume(state, binding)).resolves.toEqual({
        codeVerifier: verifier,
        nonce
      });
      await expect(store.consume(state, binding)).resolves.toBeNull();

      const expiredBinding = randomBytes(32).toString("base64url");
      await store.create(
        expiredState,
        expiredBinding,
        { codeVerifier: verifier, nonce },
        new Date(now.getTime() + 60_000)
      );
      now = new Date(now.getTime() + 120_000);
      await expect(store.purgeExpired()).resolves.toBeGreaterThanOrEqual(1);

      const persisted = await adminPool.query(
        "SELECT 1 FROM public.web_login_transactions WHERE state_hash = $1",
        [hashOpaqueSecret(expiredState)]
      );
      expect(persisted.rowCount).toBe(0);
    } finally {
      await adminPool.query(
        "DELETE FROM public.web_login_transactions WHERE state_hash = $1 OR state_hash = $2",
        [hashOpaqueSecret(state), hashOpaqueSecret(expiredState)]
      );
    }
  });
});
