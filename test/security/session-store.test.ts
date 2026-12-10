import { describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import {
  createCsrfToken,
  createOpaqueSessionId,
  decryptSessionTokenBundle,
  encryptSessionTokenBundle,
  hashOpaqueSecret
} from "../../src/web/session-crypto.js";
import { PostgresWebSessionStore } from "../../src/web/session-store.js";
import type { SessionRefreshEvent } from "../../src/web/session-refresh-observer.js";

const key = Buffer.alloc(32, 23);
const userId = "10000000-0000-4000-8000-000000000001";
const issuer = "https://identity.infinyx.test";
const now = new Date("2026-11-27T00:00:00.000Z");

function sessionRow(expiry: number, refreshToken?: string) {
  const csrfToken = createCsrfToken();
  return {
    user_id: userId,
    issuer,
    subject: "subject-1",
    csrf_token_hash: Buffer.alloc(32, 1),
    encrypted_token_bundle: encryptSessionTokenBundle({
      accessToken: "old-access-token",
      ...(refreshToken === undefined ? {} : { refreshToken }),
      accessTokenExpiresAt: expiry,
      csrfToken
    }, key),
    idle_expires_at: new Date(now.getTime() + 1_800_000),
    absolute_expires_at: new Date(now.getTime() + 28_800_000)
  };
}

function fakePool(row: ReturnType<typeof sessionRow>) {
  let stored = { ...row, refresh_attempt_id: null as string | null, revoked_at: null as Date | null };
  const calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
  let beforeBundleUpdate: (() => void) | undefined;
  const query = vi.fn(async (sql: string, values?: readonly unknown[]) => {
    calls.push({ sql, values });
    if (sql.includes("SELECT user_id::text AS user_id")) {
      const accessTokenLookup = sql.includes("refresh_attempt_id");
      const blocked = stored.revoked_at !== null ||
        (accessTokenLookup && stored.refresh_attempt_id !== null);
      return { rows: blocked ? [] : [stored], rowCount: blocked ? 0 : 1 };
    }
    if (sql.includes("SET last_seen_at =")) {
      const touchedAt = values?.[1] as Date;
      const nextIdleExpiry = values?.[2] as Date;
      if (stored.revoked_at !== null || touchedAt >= stored.idle_expires_at ||
          touchedAt >= stored.absolute_expires_at) return { rows: [], rowCount: 0 };
      stored.idle_expires_at = new Date(Math.min(nextIdleExpiry.getTime(), stored.absolute_expires_at.getTime()));
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes("SET refresh_attempt_id =")) {
      if (stored.refresh_attempt_id || stored.revoked_at ||
          !stored.encrypted_token_bundle.equals(values?.[2] as Buffer)) return { rows: [], rowCount: 0 };
      stored.refresh_attempt_id = values?.[1] as string;
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes("SET encrypted_token_bundle") && sql.includes("AND user_id = $4::uuid")) {
      beforeBundleUpdate?.();
      beforeBundleUpdate = undefined;
      const updatedAt = values?.[6] as Date;
      if (stored.revoked_at !== null || stored.refresh_attempt_id !== null ||
          !stored.encrypted_token_bundle.equals(values?.[2] as Buffer) ||
          stored.user_id !== values?.[3] || stored.issuer !== values?.[4] ||
          stored.subject !== values?.[5] ||
          updatedAt >= stored.idle_expires_at || updatedAt >= stored.absolute_expires_at) {
        return { rows: [], rowCount: 0 };
      }
      stored = { ...stored, encrypted_token_bundle: values?.[1] as Buffer };
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes("SET encrypted_token_bundle")) {
      const updatedAt = (values?.[3] as Date).getTime();
      if (updatedAt >= stored.idle_expires_at.getTime() ||
          updatedAt >= stored.absolute_expires_at.getTime() ||
          stored.refresh_attempt_id !== values?.[1]) return { rows: [], rowCount: 0 };
      stored = { ...stored, encrypted_token_bundle: values?.[2] as Buffer, refresh_attempt_id: null };
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes("SET revoked_at")) {
      stored.revoked_at = values?.[2] as Date ?? values?.[1] as Date;
      stored.refresh_attempt_id = null;
      return { rows: [], rowCount: 1 };
    }
    return { rows: [], rowCount: null };
  });
  const pool = { query } as unknown as Pool;
  return {
    pool, calls, query,
    beforeNextBundleUpdate(callback: () => void) { beforeBundleUpdate = callback; },
    get stored() { return stored; }
  };
}


describe("verified session binding", () => {
  it("returns only a digest of the opaque session cookie for assertion binding", async () => {
    const sessionId = createOpaqueSessionId();
    const fake = fakePool(sessionRow(now.getTime() + 300_000));
    const store = new PostgresWebSessionStore(fake.pool, key, () => now);

    const session = await store.findActive(sessionId);
    expect(session?.sessionBindingDigest).toBe(hashOpaqueSecret(sessionId).toString("base64url"));
    expect(JSON.stringify(session)).not.toContain(sessionId);
  });
});

describe("atomic MFA assurance upgrade", () => {
  it("updates the existing session in place and preserves its CSRF and refresh credentials", async () => {
    const row = sessionRow(now.getTime() + 300_000, "existing-refresh-token");
    const original = decryptSessionTokenBundle(row.encrypted_token_bundle, key);
    const fake = fakePool(row);
    const store = new PostgresWebSessionStore(fake.pool, key, () => now);
    const assurance = {
      authTime: Math.floor(now.getTime() / 1000),
      acr: "urn:rinovyx:loa:2",
      amr: ["pwd", "otp"]
    };

    await expect(store.upgradeMfaAssurance(
      createOpaqueSessionId(),
      { userId, issuer, subject: "subject-1" },
      {
        accessToken: "step-up-access-token",
        accessTokenExpiresAt: now.getTime() + 600_000,
        mfaAssurance: assurance
      }
    )).resolves.toBe(true);

    const updated = decryptSessionTokenBundle(fake.stored.encrypted_token_bundle, key);
    expect(updated).toMatchObject({
      accessToken: "step-up-access-token",
      refreshToken: "existing-refresh-token",
      csrfToken: original.csrfToken,
      mfaAssurance: assurance
    });
    const update = fake.calls.find(call => call.sql.includes("AND user_id = $4::uuid"));
    expect(update?.sql).toContain("encrypted_token_bundle = $3");
    expect(update?.sql).toContain("revoked_at IS NULL");
    expect(update?.sql).toContain("refresh_attempt_id IS NULL");
  });

  it("rejects an assurance upgrade if logout revokes the session before the conditional update", async () => {
    const fake = fakePool(sessionRow(now.getTime() + 300_000, "existing-refresh-token"));
    const store = new PostgresWebSessionStore(fake.pool, key, () => now);
    fake.beforeNextBundleUpdate(() => { fake.stored.revoked_at = now; });

    await expect(store.upgradeMfaAssurance(
      createOpaqueSessionId(),
      { userId, issuer, subject: "subject-1" },
      {
        accessToken: "step-up-access-token",
        accessTokenExpiresAt: now.getTime() + 600_000,
        mfaAssurance: {
          authTime: Math.floor(now.getTime() / 1000),
          acr: "urn:rinovyx:loa:2",
          amr: ["pwd", "otp"]
        }
      }
    )).resolves.toBe(false);
    expect(decryptSessionTokenBundle(fake.stored.encrypted_token_bundle, key).accessToken)
      .toBe("old-access-token");
  });
});

describe("secret-free session refresh observability", () => {
  it("emits lifecycle events without exposing session or token identifiers", async () => {
    const fake = fakePool(sessionRow(now.getTime() - 1, "private-refresh-token"));
    const events: SessionRefreshEvent[] = [];
    const observer = { onEvent: (event: SessionRefreshEvent) => events.push(event) };
    const store = new PostgresWebSessionStore(fake.pool, key, () => now, observer);

    await expect(store.getUsableAccessToken(createOpaqueSessionId(), async () => ({
      accessToken: "private-access-token",
      refreshToken: "private-rotated-token",
      accessTokenExpiresAt: now.getTime() + 300_000
    }))).resolves.toBe("private-access-token");

    expect(events).toEqual(["reservation_claimed", "persistence_succeeded"]);
    const serialized = JSON.stringify(events);
    expect(serialized).not.toContain("private-refresh-token");
    expect(serialized).not.toContain("private-access-token");
    expect(serialized).not.toContain("private-rotated-token");
  });

  it("does not let a failing observer alter refresh behavior", async () => {
    const fake = fakePool(sessionRow(now.getTime() - 1, "private-refresh-token"));
    const observer = { onEvent: vi.fn(() => { throw new Error("telemetry unavailable"); }) };
    const store = new PostgresWebSessionStore(fake.pool, key, () => now, observer);

    await expect(store.getUsableAccessToken(createOpaqueSessionId(), async () => ({
      accessToken: "rotated-access-token",
      accessTokenExpiresAt: now.getTime() + 300_000
    }))).resolves.toBe("rotated-access-token");
    expect(observer.onEvent).toHaveBeenCalledWith("reservation_claimed");
    expect(observer.onEvent).toHaveBeenCalledWith("persistence_succeeded");
  });

  it("reports provider failure without forwarding provider error details", async () => {
    const fake = fakePool(sessionRow(now.getTime() - 1, "private-refresh-token"));
    const events: SessionRefreshEvent[] = [];
    const store = new PostgresWebSessionStore(fake.pool, key, () => now, {
      onEvent: event => events.push(event)
    });

    await expect(store.getUsableAccessToken(createOpaqueSessionId(), async () => {
      throw new Error("sensitive provider response");
    })).resolves.toBeNull();

    expect(events).toEqual(["reservation_claimed", "provider_failed"]);
    expect(JSON.stringify(events)).not.toContain("sensitive provider response");
  });

  it("reports rejected provider responses through a fixed event", async () => {
    const fake = fakePool(sessionRow(now.getTime() - 1, "private-refresh-token"));
    const events: SessionRefreshEvent[] = [];
    const store = new PostgresWebSessionStore(fake.pool, key, () => now, {
      onEvent: event => events.push(event)
    });

    await expect(store.getUsableAccessToken(createOpaqueSessionId(), async () => ({
      accessToken: "",
      refreshToken: "private-rotated-token",
      accessTokenExpiresAt: now.getTime() + 300_000
    }))).resolves.toBeNull();

    expect(events).toEqual(["reservation_claimed", "provider_response_rejected"]);
    expect(JSON.stringify(events)).not.toContain("private-refresh-token");
    expect(JSON.stringify(events)).not.toContain("private-rotated-token");
  });

  it("reports a final persistence compare-and-set conflict", async () => {
    const fake = fakePool(sessionRow(now.getTime() - 1, "private-refresh-token"));
    const events: SessionRefreshEvent[] = [];
    const store = new PostgresWebSessionStore(fake.pool, key, () => now, {
      onEvent: event => events.push(event)
    });

    await expect(store.getUsableAccessToken(createOpaqueSessionId(), async () => {
      fake.stored.refresh_attempt_id = "00000000-0000-4000-8000-000000000099";
      return {
        accessToken: "private-access-token",
        refreshToken: "private-rotated-token",
        accessTokenExpiresAt: now.getTime() + 300_000
      };
    })).resolves.toBeNull();

    expect(events).toEqual(["reservation_claimed", "persistence_conflict"]);
    expect(JSON.stringify(events)).not.toContain("private-refresh-token");
    expect(JSON.stringify(events)).not.toContain("private-access-token");
  });
});

describe("serialized web-session access-token refresh", () => {
  it("serializes refresh without holding a transaction or row lock, preserving CSRF", async () => {
    const row = sessionRow(now.getTime() + 10_000, "old-refresh-token");
    const csrfToken = decryptSessionTokenBundle(row.encrypted_token_bundle, key).csrfToken;
    const fake = fakePool(row);
    const store = new PostgresWebSessionStore(fake.pool, key, () => now);
    const refresh = vi.fn(async (refreshToken: string) => {
      expect(refreshToken).toBe("old-refresh-token");
      expect(fake.calls.some(call => call.sql === "BEGIN")).toBe(false);
      expect(fake.calls.some(call => call.sql.includes("FOR UPDATE"))).toBe(false);
      return {
        accessToken: "new-access-token",
        refreshToken: "rotated-refresh-token",
        accessTokenExpiresAt: now.getTime() + 300_000
      };
    });

    const accessToken = await store.getUsableAccessToken(createOpaqueSessionId(), refresh);
    expect(accessToken).toBe("new-access-token");
    expect(refresh).toHaveBeenCalledOnce();
    expect(fake.calls.some(call => call.sql.includes("SET refresh_attempt_id ="))).toBe(true);
    expect(fake.calls.some(call => call.sql.includes("refresh_attempt_id = NULL"))).toBe(true);
    expect(fake.calls.some(call => call.sql === "BEGIN")).toBe(false);
    expect(fake.calls.find(call => call.sql.includes("SELECT user_id::text AS user_id"))?.sql)
      .toContain("user_external_identity_lifecycle");
    expect(fake.calls.some(call => call.sql.includes("identity_session_revocation_outbox"))).toBe(true);
    const updated = decryptSessionTokenBundle(fake.stored.encrypted_token_bundle, key);
    expect(updated).toMatchObject({
      accessToken: "new-access-token",
      refreshToken: "rotated-refresh-token",
      csrfToken
    });
  });

  it("allows only one provider call while a durable reservation is pending", async () => {
    const fake = fakePool(sessionRow(now.getTime() - 1, "single-use-refresh-token"));
    const store = new PostgresWebSessionStore(fake.pool, key, () => now);
    const sessionId = createOpaqueSessionId();
    let signalStarted!: () => void;
    let finishRefresh!: () => void;
    const started = new Promise<void>(resolve => { signalStarted = resolve; });
    const gate = new Promise<void>(resolve => { finishRefresh = resolve; });
    const refresh = vi.fn(async () => {
      signalStarted();
      await gate;
      return {
        accessToken: "rotated-access-token",
        refreshToken: "rotated-refresh-token",
        accessTokenExpiresAt: now.getTime() + 300_000
      };
    });

    const first = store.getUsableAccessToken(sessionId, refresh);
    await started;
    const second = await store.getUsableAccessToken(sessionId, refresh);
    expect(second).toBeNull();
    expect(refresh).toHaveBeenCalledOnce();
    finishRefresh();
    await expect(first).resolves.toBe("rotated-access-token");
    expect(fake.stored.refresh_attempt_id).toBeNull();
  });

  it("does not persist refreshed credentials if the session expires during the provider request", async () => {
    let clock = new Date(now);
    const row = sessionRow(clock.getTime() + 10_000, "refresh-token");
    row.idle_expires_at = new Date(clock.getTime() + 1_000);
    const fake = fakePool(row);
    const store = new PostgresWebSessionStore(fake.pool, key, () => new Date(clock));
    const refresh = vi.fn(async () => {
      clock = new Date(clock.getTime() + 2_000);
      return {
        accessToken: "late-access-token",
        refreshToken: "late-rotated-token",
        accessTokenExpiresAt: clock.getTime() + 300_000
      };
    });

    expect(await store.getUsableAccessToken(createOpaqueSessionId(), refresh)).toBeNull();
    expect(refresh).toHaveBeenCalledOnce();
    expect(decryptSessionTokenBundle(fake.stored.encrypted_token_bundle, key).accessToken)
      .toBe("old-access-token");
  });

  it("returns an access token that is not near expiry without refreshing", async () => {
    const fake = fakePool(sessionRow(now.getTime() + 180_000, "refresh-token"));
    const store = new PostgresWebSessionStore(fake.pool, key, () => now);
    const refresh = vi.fn();
    expect(await store.getUsableAccessToken(createOpaqueSessionId(), refresh)).toBe("old-access-token");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("revokes an expired session when no refresh token is available", async () => {
    const fake = fakePool(sessionRow(now.getTime() - 1, undefined));
    const store = new PostgresWebSessionStore(fake.pool, key, () => now);
    const refresh = vi.fn();
    expect(await store.getUsableAccessToken(createOpaqueSessionId(), refresh)).toBeNull();
    expect(refresh).not.toHaveBeenCalled();
    expect(fake.calls.some(call => call.sql.includes("SET revoked_at"))).toBe(true);
  });

  it("revokes the session when refresh fails rather than returning an expired token", async () => {
    const fake = fakePool(sessionRow(now.getTime() - 1, "expired-refresh-token"));
    const store = new PostgresWebSessionStore(fake.pool, key, () => now);
    const refresh = vi.fn(async () => { throw new Error("provider details must not escape"); });
    expect(await store.getUsableAccessToken(createOpaqueSessionId(), refresh)).toBeNull();
    expect(fake.calls.some(call => call.sql.includes("SET revoked_at"))).toBe(true);
    expect(fake.calls.at(-1)?.sql).toContain("SET revoked_at");
    expect(fake.stored.refresh_attempt_id).toBeNull();
  });

  it("revokes and clears the reservation when the provider returns an invalid response", async () => {
    const fake = fakePool(sessionRow(now.getTime() - 1, "single-use-refresh-token"));
    const store = new PostgresWebSessionStore(fake.pool, key, () => now);
    const refresh = vi.fn(async () => ({
      accessToken: "",
      refreshToken: "rotated-token",
      accessTokenExpiresAt: now.getTime() + 300_000
    }));

    expect(await store.getUsableAccessToken(createOpaqueSessionId(), refresh)).toBeNull();
    expect(refresh).toHaveBeenCalledOnce();
    expect(fake.stored.revoked_at).toEqual(now);
    expect(fake.stored.refresh_attempt_id).toBeNull();
    expect(fake.calls.at(-1)?.sql).toContain("refresh_attempt_id = $2");
  });

  it("clears a pending reservation on explicit revoke and rejects the late provider response", async () => {
    const fake = fakePool(sessionRow(now.getTime() - 1, "single-use-refresh-token"));
    const store = new PostgresWebSessionStore(fake.pool, key, () => now);
    const sessionId = createOpaqueSessionId();
    let signalStarted!: () => void;
    let finishRefresh!: () => void;
    const started = new Promise<void>(resolve => { signalStarted = resolve; });
    const gate = new Promise<void>(resolve => { finishRefresh = resolve; });
    const refresh = vi.fn(async () => {
      signalStarted();
      await gate;
      return {
        accessToken: "must-not-be-persisted",
        refreshToken: "rotated-token",
        accessTokenExpiresAt: now.getTime() + 300_000
      };
    });

    const pending = store.getUsableAccessToken(sessionId, refresh);
    await started;
    await store.revoke(sessionId);
    expect(fake.stored.revoked_at).toEqual(now);
    expect(fake.stored.refresh_attempt_id).toBeNull();

    finishRefresh();
    await expect(pending).resolves.toBeNull();
    expect(refresh).toHaveBeenCalledOnce();
    expect(decryptSessionTokenBundle(fake.stored.encrypted_token_bundle, key).accessToken)
      .toBe("old-access-token");
  });

  it("does not persist credentials when the final reservation compare-and-set conflicts", async () => {
    const fake = fakePool(sessionRow(now.getTime() - 1, "single-use-refresh-token"));
    const store = new PostgresWebSessionStore(fake.pool, key, () => now);
    const originalBundle = Buffer.from(fake.stored.encrypted_token_bundle);
    const refresh = vi.fn(async () => {
      fake.stored.refresh_attempt_id = "00000000-0000-4000-8000-000000000099";
      return {
        accessToken: "must-not-be-persisted",
        refreshToken: "rotated-token",
        accessTokenExpiresAt: now.getTime() + 300_000
      };
    });

    expect(await store.getUsableAccessToken(createOpaqueSessionId(), refresh)).toBeNull();
    expect(refresh).toHaveBeenCalledOnce();
    expect(fake.stored.encrypted_token_bundle.equals(originalBundle)).toBe(true);
    expect(fake.stored.refresh_attempt_id).toBe("00000000-0000-4000-8000-000000000099");
  });

  it("fails closed for malformed session identifiers", async () => {
    const fake = fakePool(sessionRow(now.getTime() + 100_000, "refresh-token"));
    const store = new PostgresWebSessionStore(fake.pool, key, () => now);
    expect(await store.getUsableAccessToken("invalid", vi.fn())).toBeNull();
    expect(fake.query).not.toHaveBeenCalled();
  });

  it("fails closed when the account is inactive or has pending revocation", async () => {
    const calls: string[] = [];
    const pool = {
      query: vi.fn(async (sql: string) => {
        calls.push(sql);
        return { rows: [], rowCount: 0 };
      })
    } as unknown as Pool;
    const store = new PostgresWebSessionStore(pool, key, () => now);
    const sessionId = createOpaqueSessionId();

    await expect(store.findActive(sessionId)).resolves.toBeNull();
    await expect(store.touch(sessionId, new Date(now.getTime() + 60_000))).resolves.toBe(false);

    expect(calls).toHaveLength(2);
    for (const sql of calls) {
      expect(sql).toContain("user_account_security");
      expect(sql).toContain("user_external_identities");
      expect(sql).toContain("user_external_identity_lifecycle");
      expect(sql).toContain("lifecycle.status = 'active'");
      expect(sql).toContain("identity_lifecycle_version");
      expect(sql).toContain("user_session_security_generation_matches");
      expect(sql).toContain("user_account_session_revocation_outbox");
      expect(sql).toContain("account_security.status = 'active'");
      expect(sql).not.toContain("refresh_attempt_id IS NULL");
    }
  });

  it("keeps a session active and touchable while a durable refresh reservation is pending", async () => {
    const fake = fakePool(sessionRow(now.getTime() - 1, "single-use-refresh-token"));
    const store = new PostgresWebSessionStore(fake.pool, key, () => now);
    fake.stored.refresh_attempt_id = "4c4d8c1b-1e8f-4aab-9b61-40a6a32caa41";

    await expect(store.findActive(createOpaqueSessionId())).resolves.toMatchObject({
      userId,
      issuer,
      subject: "subject-1"
    });
    await expect(store.touch(
      createOpaqueSessionId(),
      new Date(now.getTime() + 1_800_000)
    )).resolves.toBe(true);

    expect(fake.stored.refresh_attempt_id).toBe("4c4d8c1b-1e8f-4aab-9b61-40a6a32caa41");
  });

  it("discards the pooled client when session creation rollback fails", async () => {
    const rollbackError = new Error("rollback connection failure");
    const queries: string[] = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql);
        if (sql === "ROLLBACK") throw rollbackError;
        if (sql === "BEGIN") return { rows: [], rowCount: null };
        if (sql.includes("lock_active_external_identity_lifecycle")) {
          return { rows: [], rowCount: 0 };
        }
        return { rows: [], rowCount: 0 };
      }),
      release: vi.fn()
    };
    const pool = { connect: vi.fn(async () => client) } as unknown as Pool;
    const store = new PostgresWebSessionStore(pool, key, () => now);

    await expect(store.create({
      sessionId: createOpaqueSessionId(),
      csrfToken: createCsrfToken(),
      userId,
      issuer,
      subject: "subject-1",
      tokenBundle: { accessToken: "access-token", accessTokenExpiresAt: now.getTime() + 300_000 },
      idleExpiresAt: new Date(now.getTime() + 1_800_000),
      absoluteExpiresAt: new Date(now.getTime() + 28_800_000)
    })).rejects.toThrow("Web session operation failed");

    expect(queries).toContain("ROLLBACK");
    expect(client.release).toHaveBeenCalledOnce();
    expect(client.release).toHaveBeenCalledWith(rollbackError);
  });

  it("fails closed when the requested external identity is not active", async () => {
    const queries: string[] = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql);
        if (sql === "BEGIN" || sql === "ROLLBACK") return { rows: [], rowCount: null };
        if (sql.includes("lock_active_external_identity_lifecycle")) {
          expect(sql).toContain("lock_active_external_identity_lifecycle");
          return { rows: [], rowCount: 0 };
        }
        return { rows: [], rowCount: 0 };
      }),
      release: vi.fn()
    };
    const pool = { connect: vi.fn(async () => client) } as unknown as Pool;
    const store = new PostgresWebSessionStore(pool, key, () => now);

    await expect(store.create({
      sessionId: createOpaqueSessionId(),
      csrfToken: createCsrfToken(),
      userId,
      issuer,
      subject: "subject-1",
      tokenBundle: { accessToken: "access-token", accessTokenExpiresAt: now.getTime() + 300_000 },
      idleExpiresAt: new Date(now.getTime() + 1_800_000),
      absoluteExpiresAt: new Date(now.getTime() + 28_800_000)
    })).rejects.toThrow("Web session operation failed");

    expect(queries).toContain("BEGIN");
    expect(queries).toContain("ROLLBACK");
    expect(client.release).toHaveBeenCalledOnce();
  });



});
