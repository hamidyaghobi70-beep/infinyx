import { createHmac } from "node:crypto";
import type { Pool } from "pg";
import type { Options, Store, ClientRateLimitInfo } from "express-rate-limit";

interface CounterRow {
  total_hits: number;
  reset_at: Date | string;
}

const MAX_KEY_LENGTH = 1024;
const MAX_WINDOW_MS = 365 * 24 * 60 * 60 * 1000;
const CLEANUP_INTERVAL_MS = 60_000;
const CLEANUP_BATCH_SIZE = 500;

export class PostgresRateLimitStoreError extends Error {
  constructor() {
    super("PostgreSQL rate-limit store operation failed.");
    this.name = "PostgresRateLimitStoreError";
  }
}

/**
 * Shared fixed-window counter store for express-rate-limit.
 * Only keyed HMAC-SHA-256 digests are persisted; raw client identifiers are not stored.
 * Expired rows are removed in bounded batches on the first increment after
 * each cleanup interval. The caller owns the PostgreSQL pool lifecycle.
 */
export class PostgresRateLimitStore implements Store {
  private readonly keyHashSecret: Buffer;
  readonly localKeys = false;
  readonly prefix: string;

  private windowMs = 60_000;
  private nextCleanupAt = 0;
  private cleanupInFlight: Promise<void> | null = null;

  constructor(private readonly pool: Pool, keyHashSecret: Buffer, prefix = "infinyx-api") {
    if (!Buffer.isBuffer(keyHashSecret) || keyHashSecret.length !== 32) {
      throw new TypeError("Invalid rate-limit key hashing secret.");
    }
    if (typeof prefix !== "string" || !/^[a-z0-9-]{1,64}$/u.test(prefix)) {
      throw new TypeError("Invalid rate-limit namespace.");
    }
    this.keyHashSecret = Buffer.from(keyHashSecret);
    this.prefix = prefix;
  }

  init(options: Options): void {
    if (!Number.isSafeInteger(options.windowMs) ||
        options.windowMs < 1 || options.windowMs > MAX_WINDOW_MS) {
      throw new TypeError("Invalid PostgreSQL rate-limit window.");
    }
    this.windowMs = options.windowMs;
  }

  async increment(key: string): Promise<ClientRateLimitInfo> {
    const keyHash = hashKey(key, this.keyHashSecret, this.prefix);
    try {
      await this.cleanupExpiredIfDue();
      const result = await this.pool.query<CounterRow>(
        `INSERT INTO api_rate_limit_counters (key_hash, total_hits, reset_at)
         VALUES ($1, 1, statement_timestamp() + ($2::double precision * interval '1 millisecond'))
         ON CONFLICT (key_hash) DO UPDATE
           SET total_hits = CASE
                 WHEN api_rate_limit_counters.reset_at <= statement_timestamp() THEN 1
                 WHEN api_rate_limit_counters.total_hits >= 2147483647 THEN 2147483647
                 ELSE api_rate_limit_counters.total_hits + 1
               END,
               reset_at = CASE
                 WHEN api_rate_limit_counters.reset_at <= statement_timestamp() THEN EXCLUDED.reset_at
                 ELSE api_rate_limit_counters.reset_at
               END,
               updated_at = statement_timestamp()
         RETURNING total_hits, reset_at`,
        [keyHash, this.windowMs]
      );
      const row = result.rows[0];
      if (!row || !Number.isSafeInteger(row.total_hits) || row.total_hits < 1) {
        throw new PostgresRateLimitStoreError();
      }
      const resetTime = toDate(row.reset_at);
      return { totalHits: row.total_hits, resetTime };
    } catch {
      throw new PostgresRateLimitStoreError();
    }
  }

  async get(key: string): Promise<ClientRateLimitInfo | undefined> {
    const keyHash = hashKey(key, this.keyHashSecret, this.prefix);
    try {
      const result = await this.pool.query<CounterRow>(
        `SELECT total_hits, reset_at
           FROM api_rate_limit_counters
          WHERE key_hash = $1 AND reset_at > statement_timestamp()`,
        [keyHash]
      );
      const row = result.rows[0];
      if (!row) return undefined;
      if (!Number.isSafeInteger(row.total_hits) || row.total_hits < 0) {
        throw new PostgresRateLimitStoreError();
      }
      return { totalHits: row.total_hits, resetTime: toDate(row.reset_at) };
    } catch {
      throw new PostgresRateLimitStoreError();
    }
  }

  async decrement(key: string): Promise<void> {
    const keyHash = hashKey(key, this.keyHashSecret, this.prefix);
    try {
      await this.pool.query(
        `UPDATE api_rate_limit_counters
            SET total_hits = GREATEST(total_hits - 1, 0),
                updated_at = statement_timestamp()
          WHERE key_hash = $1 AND reset_at > statement_timestamp()`,
        [keyHash]
      );
    } catch {
      throw new PostgresRateLimitStoreError();
    }
  }

  async resetKey(key: string): Promise<void> {
    const keyHash = hashKey(key, this.keyHashSecret, this.prefix);
    try {
      await this.pool.query("DELETE FROM api_rate_limit_counters WHERE key_hash = $1", [keyHash]);
    } catch {
      throw new PostgresRateLimitStoreError();
    }
  }

  async resetAll(): Promise<void> {
    try {
      await this.pool.query("DELETE FROM api_rate_limit_counters");
    } catch {
      throw new PostgresRateLimitStoreError();
    }
  }

  private async cleanupExpiredIfDue(): Promise<void> {
    if (Date.now() < this.nextCleanupAt) return;
    if (!this.cleanupInFlight) {
      this.cleanupInFlight = this.pool.query(
        `WITH expired AS (
           SELECT key_hash
             FROM api_rate_limit_counters
            WHERE reset_at <= statement_timestamp()
            ORDER BY reset_at
            LIMIT $1
         )
         DELETE FROM api_rate_limit_counters AS counters
          USING expired
          WHERE counters.key_hash = expired.key_hash
            AND counters.reset_at <= statement_timestamp()`,
        [CLEANUP_BATCH_SIZE]
      ).then(() => {
        this.nextCleanupAt = Date.now() + CLEANUP_INTERVAL_MS;
      }).catch(() => {
        throw new PostgresRateLimitStoreError();
      }).finally(() => {
        this.cleanupInFlight = null;
      });
    }
    await this.cleanupInFlight;
  }
}

function hashKey(key: string, secret: Buffer, prefix: string): Buffer {
  if (typeof key !== "string" || key.length < 1 || key.length > MAX_KEY_LENGTH) {
    throw new PostgresRateLimitStoreError();
  }
  return createHmac("sha256", secret).update(prefix, "utf8").update("\0").update(key, "utf8").digest();
}

function toDate(value: Date | string): Date {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new PostgresRateLimitStoreError();
  return date;
}
