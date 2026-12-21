import { createHmac, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import type { Options } from "express-rate-limit";
import { PostgresRateLimitStore } from "../../src/persistence/postgres-rate-limit-store.js";

const connectionString = process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const suite = connectionString ? describe : describe.skip;
const createdKeys: string[] = [];
const rateLimitHashKey = Buffer.alloc(32, 23);
let pool: Pool;

function makeStore(windowMs = 60_000) {
  const store = new PostgresRateLimitStore(pool, rateLimitHashKey);
  store.init({ windowMs } as Options);
  return store;
}

function keyHash(key: string, prefix = "infinyx-api"): Buffer {
  return createHmac("sha256", rateLimitHashKey).update(prefix, "utf8").update("\0").update(key, "utf8").digest();
}

suite("PostgreSQL shared rate-limit store integration", () => {
  beforeAll(async () => {
    pool = new Pool({ connectionString });
  });

  afterAll(async () => {
    for (const key of createdKeys) {
      await pool.query(
        "DELETE FROM api_rate_limit_counters WHERE key_hash = $1",
        [keyHash(key)]
      );
    }
    await pool.end();
  });

  it("grants only the delete and column-read privileges required for bounded expiry cleanup", async () => {
    const result = await pool.query<{
      can_delete: boolean;
      can_read_key_hash: boolean;
      can_read_total_hits: boolean;
      can_read_reset_at: boolean;
      can_insert_key_hash: boolean;
      can_insert_total_hits: boolean;
      can_insert_reset_at: boolean;
      can_update_total_hits: boolean;
      can_update_reset_at: boolean;
      can_update_updated_at: boolean;
    }>(
      `SELECT
         has_table_privilege('infinyx_app', 'public.api_rate_limit_counters', 'DELETE') AS can_delete,
         has_column_privilege('infinyx_app', 'public.api_rate_limit_counters', 'key_hash', 'SELECT') AS can_read_key_hash,
         has_column_privilege('infinyx_app', 'public.api_rate_limit_counters', 'total_hits', 'SELECT') AS can_read_total_hits,
         has_column_privilege('infinyx_app', 'public.api_rate_limit_counters', 'reset_at', 'SELECT') AS can_read_reset_at,
         has_column_privilege('infinyx_app', 'public.api_rate_limit_counters', 'key_hash', 'INSERT') AS can_insert_key_hash,
         has_column_privilege('infinyx_app', 'public.api_rate_limit_counters', 'total_hits', 'INSERT') AS can_insert_total_hits,
         has_column_privilege('infinyx_app', 'public.api_rate_limit_counters', 'reset_at', 'INSERT') AS can_insert_reset_at,
         has_column_privilege('infinyx_app', 'public.api_rate_limit_counters', 'total_hits', 'UPDATE') AS can_update_total_hits,
         has_column_privilege('infinyx_app', 'public.api_rate_limit_counters', 'reset_at', 'UPDATE') AS can_update_reset_at,
         has_column_privilege('infinyx_app', 'public.api_rate_limit_counters', 'updated_at', 'UPDATE') AS can_update_updated_at`
    );
    expect(result.rows[0]).toEqual({
      can_delete: true,
      can_read_key_hash: true,
      can_read_total_hits: true,
      can_read_reset_at: true,
      can_insert_key_hash: true,
      can_insert_total_hits: true,
      can_insert_reset_at: true,
      can_update_total_hits: true,
      can_update_reset_at: true,
      can_update_updated_at: true
    });
  });

  it("shares atomic counters across store instances and supports decrement/reset", async () => {
    const key = `rate-limit-${randomUUID()}`;
    createdKeys.push(key);
    const first = makeStore();
    const second = makeStore();

    await expect(first.increment(key)).resolves.toMatchObject({ totalHits: 1 });
    await expect(second.increment(key)).resolves.toMatchObject({ totalHits: 2 });
    await expect(first.get(key)).resolves.toMatchObject({ totalHits: 2 });

    const concurrent = await Promise.all(
      Array.from({ length: 20 }, (_, index) => (index % 2 ? first : second).increment(key))
    );
    expect(concurrent.map(value => value.totalHits).sort((a, b) => a - b))
      .toEqual(Array.from({ length: 20 }, (_, index) => index + 3));
    await expect(first.get(key)).resolves.toMatchObject({ totalHits: 22 });

    await second.decrement(key);
    await expect(first.get(key)).resolves.toMatchObject({ totalHits: 21 });
    await first.resetKey(key);
    await expect(second.get(key)).resolves.toBeUndefined();
  });

  it("isolates counters across namespaces while sharing counters within a namespace", async () => {
    const key = `shared-client-${randomUUID()}`;
    const defaultStore = makeStore();
    const companionStore = new PostgresRateLimitStore(pool, rateLimitHashKey, "rinovyx-companion");
    companionStore.init({ windowMs: 60_000 } as Options);

    await expect(defaultStore.increment(key)).resolves.toMatchObject({ totalHits: 1 });
    await expect(defaultStore.increment(key)).resolves.toMatchObject({ totalHits: 2 });
    await expect(companionStore.increment(key)).resolves.toMatchObject({ totalHits: 1 });
    await expect(companionStore.increment(key)).resolves.toMatchObject({ totalHits: 2 });
    await expect(defaultStore.get(key)).resolves.toMatchObject({ totalHits: 2 });
    await expect(companionStore.get(key)).resolves.toMatchObject({ totalHits: 2 });

    await pool.query("DELETE FROM api_rate_limit_counters WHERE key_hash = ANY($1::bytea[])", [
      [keyHash(key), keyHash(key, "rinovyx-companion")]
    ]);
  });

  it("starts a fresh window after expiry and removes stale rows in bounded cleanup", async () => {
    const expiredKey = `expired-rate-limit-${randomUUID()}`;
    const activeKey = `active-rate-limit-${randomUUID()}`;
    createdKeys.push(expiredKey, activeKey);
    await pool.query(
      `INSERT INTO api_rate_limit_counters (key_hash, total_hits, reset_at)
       VALUES ($1, 17, statement_timestamp() - interval '1 second')`,
      [keyHash(expiredKey)]
    );

    const store = makeStore(5_000);
    const result = await store.increment(activeKey);
    expect(result.totalHits).toBe(1);
    expect(result.resetTime?.getTime()).toBeGreaterThan(Date.now());

    const expired = await pool.query(
      "SELECT key_hash FROM api_rate_limit_counters WHERE key_hash = $1",
      [keyHash(expiredKey)]
    );
    expect(expired.rowCount).toBe(0);
  });

  it("rejects unsafe windows and oversized keys", async () => {
    expect(() => makeStore(0)).toThrow(TypeError);
    const store = makeStore();
    await expect(store.increment("x".repeat(1025))).rejects.toThrow();
  });
});
