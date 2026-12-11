import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { createRinovyxMetaOAuthAttempt } from "./meta-oauth-transaction.js";
import {
  consumeMetaOAuthAttempt,
  persistMetaOAuthAttempt,
  type ConsumedMetaOAuthTransaction,
  type MetaOAuthTransactionRecord,
  type MetaOAuthTransactionRepository
} from "./meta-oauth-transaction-store.js";

class FakeRepository implements MetaOAuthTransactionRepository {
  readonly rows = new Map<string, MetaOAuthTransactionRecord & { consumed: boolean }>();
  async insert(record: MetaOAuthTransactionRecord): Promise<void> {
    const key = record.stateHash.toString("hex");
    if (this.rows.has(key)) throw new Error("duplicate");
    this.rows.set(key, { ...record, consumed: false });
  }
  async consume(input: {
    stateHash: Buffer; provider: "instagram_login" | "messenger_api";
    tenantId: string; initiatingUserId: string; now: Date;
  }): Promise<ConsumedMetaOAuthTransaction | null> {
    const key = input.stateHash.toString("hex");
    const row = this.rows.get(key);
    if (!row || row.consumed || row.expiresAt <= input.now ||
        row.provider !== input.provider || row.tenantId !== input.tenantId ||
        row.initiatingUserId !== input.initiatingUserId) return null;
    row.consumed = true;
    return {
      provider: row.provider, tenantId: row.tenantId,
      initiatingUserId: row.initiatingUserId,
      encryptedCodeVerifier: row.encryptedCodeVerifier,
      redirectUri: row.redirectUri, expiresAt: row.expiresAt
    };
  }
}

const now = new Date("2026-12-11T00:00:00.000Z");
const binding = { tenantId: "tenant-a", initiatingUserId: "user-a" };
const redirectUri = "https://app.example.test/api/integrations/meta/callback";

describe("Meta OAuth transaction store contract", () => {
  it("persists only the state digest and encrypted verifier", async () => {
    const repository = new FakeRepository();
    const attempt = createRinovyxMetaOAuthAttempt({
      provider: "instagram_login", ...binding, now
    });
    const encryptedVerifier = Buffer.from("ciphertext-not-plaintext");
    await persistMetaOAuthAttempt(repository, attempt, encryptedVerifier, redirectUri);
    const row = repository.rows.get(attempt.stateHash.toString("hex"))!;
    expect(row.stateHash.equals(Buffer.from(attempt.state, "utf8"))).toBe(false);
    expect(row.encryptedCodeVerifier.equals(Buffer.from(attempt.codeVerifier))).toBe(false);
    expect(row.consumed).toBe(false);
  });

  it("allows exactly one successful consume", async () => {
    const repository = new FakeRepository();
    const attempt = createRinovyxMetaOAuthAttempt({
      provider: "messenger_api", ...binding, now
    });
    await persistMetaOAuthAttempt(repository, attempt, Buffer.from("encrypted"), redirectUri);
    const request = {
      stateHash: attempt.stateHash, provider: attempt.provider,
      binding, now: new Date(now.getTime() + 1000)
    };
    const results = await Promise.all([
      consumeMetaOAuthAttempt(repository, request),
      consumeMetaOAuthAttempt(repository, request)
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(results.filter(value => value === null)).toHaveLength(1);
  });

  it("rejects tenant, user, provider and expiry mismatches", async () => {
    const repository = new FakeRepository();
    const attempt = createRinovyxMetaOAuthAttempt({
      provider: "instagram_login", ...binding, now
    });
    await persistMetaOAuthAttempt(repository, attempt, Buffer.from("encrypted"), redirectUri);
    const base = { stateHash: attempt.stateHash, provider: attempt.provider, binding, now };
    expect(await consumeMetaOAuthAttempt(repository, {
      ...base, binding: { ...binding, tenantId: "tenant-b" }
    })).toBeNull();
    expect(await consumeMetaOAuthAttempt(repository, {
      ...base, binding: { ...binding, initiatingUserId: "user-b" }
    })).toBeNull();
    expect(await consumeMetaOAuthAttempt(repository, {
      ...base, provider: "messenger_api"
    })).toBeNull();
    expect(await consumeMetaOAuthAttempt(repository, {
      ...base, now: new Date(attempt.expiresAt.getTime() + 1)
    })).toBeNull();
  });

  it("rejects non-HTTPS callback destinations", async () => {
    const repository = new FakeRepository();
    const attempt = createRinovyxMetaOAuthAttempt({
      provider: "instagram_login", ...binding, now
    });
    await expect(persistMetaOAuthAttempt(
      repository, attempt, Buffer.from("encrypted"),
      "http://app.example.test/callback"
    )).rejects.toThrow("Invalid Meta OAuth redirect URI.");
    expect(repository.rows.size).toBe(0);
  });

  it("does not accept an invalid state digest", async () => {
    const repository = new FakeRepository();
    await expect(consumeMetaOAuthAttempt(repository, {
      stateHash: createHash("sha256").update("x").digest().subarray(0, 16),
      provider: "instagram_login", binding, now
    })).rejects.toThrow("Invalid Meta OAuth consume request.");
  });
});
