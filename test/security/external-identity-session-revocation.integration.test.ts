import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPostgresPool } from "../../src/persistence/postgres-pool.js";
import { createCsrfToken, createOpaqueSessionId, hashOpaqueSecret } from "../../src/web/session-crypto.js";
import { PostgresWebSessionStore } from "../../src/web/session-store.js";

const databaseUrl = process.env.INFINYX_TEST_DATABASE_URL;
const integrationDescribe = databaseUrl ? describe : describe.skip;
const encryptionKey = Buffer.alloc(32, 61);

function newSession(userId: string, issuer: string, subject: string, expiresAt = Date.now() + 300_000, refreshToken?: string) {
  const now = Date.now();
  return {
    sessionId: createOpaqueSessionId(),
    csrfToken: createCsrfToken(),
    userId,
    issuer,
    subject,
    tokenBundle: {
      accessToken: "integration-access-token",
      ...(refreshToken === undefined ? {} : { refreshToken }),
      accessTokenExpiresAt: expiresAt
    },
    idleExpiresAt: new Date(now + 1_800_000),
    absoluteExpiresAt: new Date(now + 28_800_000)
  };
}

integrationDescribe("PostgreSQL external-identity session revocation boundary", () => {
  let appPool: ReturnType<typeof createPostgresPool>;
  let adminPool: ReturnType<typeof createPostgresPool>;

  beforeAll(() => {
    appPool = createPostgresPool({
      DATABASE_URL: databaseUrl!, DATABASE_SSL: "disable",
      NODE_ENV: "test", DATABASE_POOL_MAX: "4", DATABASE_CONNECTION_TIMEOUT_MS: "5000",
      DATABASE_IDLE_TIMEOUT_MS: "1000", DATABASE_STATEMENT_TIMEOUT_MS: "5000"
    });
    adminPool = createPostgresPool({
      DATABASE_URL: process.env.DATABASE_URL!, DATABASE_SSL: "disable",
      NODE_ENV: "test", DATABASE_POOL_MAX: "4", DATABASE_CONNECTION_TIMEOUT_MS: "5000",
      DATABASE_IDLE_TIMEOUT_MS: "1000", DATABASE_STATEMENT_TIMEOUT_MS: "5000"
    });
  });

  afterAll(async () => {
    if (appPool) await appPool.end();
    if (adminPool) await adminPool.end();
  });

  it("does not expose the internal user-lock helper to the runtime database role", async () => {
    const privilege = await appPool.query<{ can_execute: boolean }>(
      "SELECT has_function_privilege(current_user, 'public.lock_user_session_security(uuid, uuid)', 'EXECUTE') AS can_execute"
    );
    expect(privilege.rows[0]?.can_execute).toBe(false);
  });

  it("revokes sessions on suspend and keeps them revoked after reactivation", async () => {
    const userId = randomUUID();
    const issuer = `https://lifecycle-${randomUUID()}.example.test`;
    const subject = `subject-${randomUUID()}`;
    const secondIssuer = `https://lifecycle-secondary-${randomUUID()}.example.test`;
    const secondSubject = `subject-${randomUUID()}`;
    const store = new PostgresWebSessionStore(appPool, encryptionKey);
    const first = newSession(userId, issuer, subject);
    const secondaryOld = newSession(userId, secondIssuer, secondSubject);
    let identityId: string | undefined;

    try {
      await adminPool.query("INSERT INTO users (id) VALUES ($1::uuid)", [userId]);
      const identity = await adminPool.query<{ identity_id: string }>(
        "INSERT INTO user_external_identities (user_id, issuer, subject) VALUES ($1::uuid, $2, $3) RETURNING identity_id::text",
        [userId, issuer, subject]
      );
      identityId = identity.rows[0]!.identity_id;
      await adminPool.query(
        "INSERT INTO user_external_identities (user_id, issuer, subject) VALUES ($1::uuid, $2, $3)",
        [userId, secondIssuer, secondSubject]
      );

      await store.create(first);
      await store.create(secondaryOld);
      await expect(store.findActive(first.sessionId)).resolves.not.toBeNull();
      await expect(store.findActive(secondaryOld.sessionId)).resolves.not.toBeNull();

      await adminPool.query(
        `UPDATE user_external_identity_lifecycle
            SET status = 'suspended',
                version = version + 1,
                updated_at = GREATEST(clock_timestamp(), updated_at + interval '1 microsecond'),
                status_changed_by = $2::uuid,
                status_change_reason = 'security_test',
                status_change_correlation_id = $3::uuid
          WHERE identity_id = $1::uuid`,
        [identityId, userId, randomUUID()]
      );

      const suspendedSession = await adminPool.query<{ revoked_at: Date | null; refresh_attempt_id: string | null }>(
        "SELECT revoked_at, refresh_attempt_id FROM web_sessions WHERE session_id_hash = $1",
        [hashOpaqueSecret(first.sessionId)]
      );
      expect(suspendedSession.rows[0]?.revoked_at).not.toBeNull();
      expect(suspendedSession.rows[0]?.refresh_attempt_id).toBeNull();
      await expect(store.findActive(first.sessionId)).resolves.toBeNull();
      await expect(store.findActive(secondaryOld.sessionId)).resolves.toBeNull();

      await adminPool.query(
        "UPDATE web_sessions SET revoked_at = NULL WHERE session_id_hash = $1",
        [hashOpaqueSecret(secondaryOld.sessionId)]
      );
      await expect(store.findActive(secondaryOld.sessionId)).resolves.toBeNull();

      await adminPool.query(
        `UPDATE user_external_identity_lifecycle
            SET status = 'active',
                version = version + 1,
                updated_at = GREATEST(clock_timestamp(), updated_at + interval '1 microsecond'),
                status_changed_by = $2::uuid,
                status_change_reason = 'security_test_reactivation',
                status_change_correlation_id = $3::uuid
          WHERE identity_id = $1::uuid`,
        [identityId, userId, randomUUID()]
      );

      await expect(store.findActive(first.sessionId)).resolves.toBeNull();

      // Even if a privileged repair accidentally clears revoked_at, the
      // lifecycle-version mismatch must keep the old session unusable.
      await adminPool.query(
        "UPDATE web_sessions SET revoked_at = NULL WHERE session_id_hash = $1",
        [hashOpaqueSecret(first.sessionId)]
      );
      await expect(store.findActive(first.sessionId)).resolves.toBeNull();

      const second = newSession(userId, issuer, subject);
      const secondaryFresh = newSession(userId, secondIssuer, secondSubject);
      await store.create(second);
      await store.create(secondaryFresh);
      await expect(store.findActive(second.sessionId)).resolves.not.toBeNull();
      await expect(store.findActive(secondaryFresh.sessionId)).resolves.not.toBeNull();
      await expect(store.findActive(first.sessionId)).resolves.toBeNull();
      await expect(store.findActive(secondaryOld.sessionId)).resolves.toBeNull();

      await adminPool.query(
        `UPDATE user_external_identity_lifecycle
            SET status = 'revoked',
                version = version + 1,
                updated_at = GREATEST(clock_timestamp(), updated_at + interval '1 microsecond'),
                status_changed_by = $2::uuid,
                status_change_reason = 'security_test_revocation',
                status_change_correlation_id = $3::uuid
          WHERE identity_id = $1::uuid`,
        [identityId, userId, randomUUID()]
      );
      await expect(store.findActive(second.sessionId)).resolves.toBeNull();
      await expect(store.findActive(secondaryFresh.sessionId)).resolves.toBeNull();

      await expect(adminPool.query(
        `UPDATE user_external_identity_lifecycle
            SET status = 'active',
                version = version + 1,
                updated_at = GREATEST(clock_timestamp(), updated_at + interval '1 microsecond'),
                status_changed_by = $2::uuid,
                status_change_reason = 'security_test_invalid_reactivation',
                status_change_correlation_id = $3::uuid
          WHERE identity_id = $1::uuid`,
        [identityId, userId, randomUUID()]
      )).rejects.toThrow();
    } finally {
      await adminPool.query("DELETE FROM web_sessions WHERE user_id = $1::uuid", [userId]);
    }
  }, 15_000);

  it("serializes a concurrent login attempt behind an uncommitted lifecycle suspension", async () => {
    const userId = randomUUID();
    const issuer = `https://lifecycle-race-${randomUUID()}.example.test`;
    const subject = `subject-${randomUUID()}`;
    const session = newSession(userId, issuer, subject);
    const blocker = await adminPool.connect();
    let transactionOpen = false;
    let identityId: string | undefined;

    try {
      await adminPool.query("INSERT INTO users (id) VALUES ($1::uuid)", [userId]);
      const identity = await adminPool.query<{ identity_id: string }>(
        "INSERT INTO user_external_identities (user_id, issuer, subject) VALUES ($1::uuid, $2, $3) RETURNING identity_id::text",
        [userId, issuer, subject]
      );
      identityId = identity.rows[0]!.identity_id;

      await blocker.query("BEGIN");
      transactionOpen = true;
      await blocker.query(
        `UPDATE user_external_identity_lifecycle
            SET status = 'suspended',
                version = version + 1,
                updated_at = GREATEST(clock_timestamp(), updated_at + interval '1 microsecond'),
                status_changed_by = $2::uuid,
                status_change_reason = 'security_race_test',
                status_change_correlation_id = $3::uuid
          WHERE identity_id = $1::uuid`,
        [identityId, userId, randomUUID()]
      );

      const loginAttempt = new PostgresWebSessionStore(appPool, encryptionKey).create(session);
      let loginBlockedOnLifecycleLock = false;
      for (let attempt = 0; attempt < 80; attempt += 1) {
        const waiting = await adminPool.query(
          `SELECT 1
             FROM pg_stat_activity
            WHERE pid <> pg_backend_pid()
              AND wait_event_type = 'Lock'
              AND query ILIKE '%lock_active_external_identity_lifecycle%'
            LIMIT 1`
        );
        if (waiting.rows.length === 1) {
          loginBlockedOnLifecycleLock = true;
          break;
        }
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      expect(loginBlockedOnLifecycleLock).toBe(true);

      await blocker.query("COMMIT");
      transactionOpen = false;

      await expect(loginAttempt).rejects.toThrow();
      const stored = await adminPool.query(
        "SELECT 1 FROM web_sessions WHERE session_id_hash = $1",
        [hashOpaqueSecret(session.sessionId)]
      );
      expect(stored.rows).toHaveLength(0);
    } finally {
      if (transactionOpen) {
        try { await blocker.query("ROLLBACK"); } catch { /* preserve test result */ }
      }
      blocker.release();
      await adminPool.query("DELETE FROM web_sessions WHERE user_id = $1::uuid", [userId]);
    }
  });

  it("rejects a touch queued behind an uncommitted lifecycle revocation", async () => {
    const userId = randomUUID();
    const issuer = `https://lifecycle-touch-race-${randomUUID()}.example.test`;
    const subject = `subject-${randomUUID()}`;
    const session = newSession(userId, issuer, subject);
    const store = new PostgresWebSessionStore(appPool, encryptionKey);
    const blocker = await adminPool.connect();
    let blockerOpen = false;
    let transitionPending: Promise<unknown> | undefined;
    let touchPending: Promise<boolean> | undefined;

    try {
      await adminPool.query("INSERT INTO users (id) VALUES ($1::uuid)", [userId]);
      const identity = await adminPool.query<{ identity_id: string }>(
        "INSERT INTO user_external_identities (user_id, issuer, subject) VALUES ($1::uuid, $2, $3) RETURNING identity_id::text",
        [userId, issuer, subject]
      );
      await store.create(session);
      const initialBundle = await adminPool.query<{ encrypted_token_bundle: Buffer }>(
        "SELECT encrypted_token_bundle FROM web_sessions WHERE session_id_hash = $1",
        [hashOpaqueSecret(session.sessionId)]
      );

      await blocker.query("BEGIN");
      blockerOpen = true;
      await blocker.query(
        "SELECT session_id_hash FROM web_sessions WHERE session_id_hash = $1 FOR UPDATE",
        [hashOpaqueSecret(session.sessionId)]
      );

      transitionPending = adminPool.query(
        `UPDATE user_external_identity_lifecycle
            SET status = 'suspended',
                version = version + 1,
                updated_at = GREATEST(clock_timestamp(), updated_at + interval '1 microsecond'),
                status_changed_by = $2::uuid,
                status_change_reason = 'security_test_touch_race',
                status_change_correlation_id = $3::uuid
          WHERE identity_id = $1::uuid`,
        [identity.rows[0]!.identity_id, userId, randomUUID()]
      ).then(() => null, error => error);

      let transitionWaiting = false;
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const waiting = await adminPool.query(
          `SELECT 1 FROM pg_stat_activity
            WHERE wait_event_type = 'Lock'
              AND query ILIKE 'UPDATE user_external_identity_lifecycle%'
            LIMIT 1`
        );
        if (waiting.rows.length === 1) {
          transitionWaiting = true;
          break;
        }
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      expect(transitionWaiting).toBe(true);

      touchPending = store.touch(session.sessionId, new Date(Date.now() + 120_000));
      let touchWaiting = false;
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const waiting = await adminPool.query(
          `SELECT 1 FROM pg_stat_activity
            WHERE wait_event_type = 'Lock'
              AND query ILIKE 'UPDATE web_sessions%SET last_seen_at%'
            LIMIT 1`
        );
        if (waiting.rows.length === 1) {
          touchWaiting = true;
          break;
        }
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      expect(touchWaiting).toBe(true);

      await blocker.query("COMMIT");
      blockerOpen = false;
      expect(await transitionPending).toBeNull();
      await expect(touchPending!).resolves.toBe(false);
      await expect(store.findActive(session.sessionId)).resolves.toBeNull();

      const stored = await adminPool.query<{ revoked_at: Date | null }>(
        "SELECT revoked_at FROM web_sessions WHERE session_id_hash = $1",
        [hashOpaqueSecret(session.sessionId)]
      );
      expect(stored.rows[0]?.revoked_at).not.toBeNull();
    } finally {
      if (blockerOpen) {
        try { await blocker.query("ROLLBACK"); } catch { /* preserve test result */ }
      }
      await Promise.allSettled([transitionPending, touchPending].filter(Boolean) as Promise<unknown>[]);
      blocker.release();
      await adminPool.query("DELETE FROM web_sessions WHERE user_id = $1::uuid", [userId]);
    }
  }, 15_000);

  it("does not reserve a provider refresh when lifecycle suspension wins the row-lock race", async () => {
    const userId = randomUUID();
    const issuer = `https://lifecycle-refresh-reservation-${randomUUID()}.example.test`;
    const subject = `subject-${randomUUID()}`;
    const session = newSession(userId, issuer, subject, Date.now() - 1, "single-use-refresh-token");
    const store = new PostgresWebSessionStore(appPool, encryptionKey);
    const blocker = await adminPool.connect();
    let blockerOpen = false;
    let transitionPending: Promise<unknown> | undefined;
    let refreshPending: Promise<string | null> | undefined;
    let providerCalled = false;

    try {
      await adminPool.query("INSERT INTO users (id) VALUES ($1::uuid)", [userId]);
      const identity = await adminPool.query<{ identity_id: string }>(
        "INSERT INTO user_external_identities (user_id, issuer, subject) VALUES ($1::uuid, $2, $3) RETURNING identity_id::text",
        [userId, issuer, subject]
      );
      await store.create(session);
      const initialBundle = await adminPool.query<{ encrypted_token_bundle: Buffer }>(
        "SELECT encrypted_token_bundle FROM web_sessions WHERE session_id_hash = $1",
        [hashOpaqueSecret(session.sessionId)]
      );

      await blocker.query("BEGIN");
      blockerOpen = true;
      await blocker.query(
        "SELECT session_id_hash FROM web_sessions WHERE session_id_hash = $1 FOR UPDATE",
        [hashOpaqueSecret(session.sessionId)]
      );

      transitionPending = adminPool.query(
        `UPDATE user_external_identity_lifecycle
            SET status = 'suspended',
                version = version + 1,
                updated_at = GREATEST(clock_timestamp(), updated_at + interval '1 microsecond'),
                status_changed_by = $2::uuid,
                status_change_reason = 'security_test_refresh_reservation_race',
                status_change_correlation_id = $3::uuid
          WHERE identity_id = $1::uuid`,
        [identity.rows[0]!.identity_id, userId, randomUUID()]
      ).then(() => null, error => error);

      let transitionWaiting = false;
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const waiting = await adminPool.query(
          `SELECT 1 FROM pg_stat_activity
            WHERE wait_event_type = 'Lock'
              AND query ILIKE 'UPDATE user_external_identity_lifecycle%'
            LIMIT 1`
        );
        if (waiting.rows.length === 1) {
          transitionWaiting = true;
          break;
        }
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      expect(transitionWaiting).toBe(true);

      refreshPending = store.getUsableAccessToken(session.sessionId, async () => {
        providerCalled = true;
        return {
          accessToken: "must-not-be-requested",
          refreshToken: "must-not-be-requested",
          accessTokenExpiresAt: Date.now() + 300_000
        };
      });

      let reservationWaiting = false;
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const waiting = await adminPool.query(
          `SELECT 1 FROM pg_stat_activity
            WHERE wait_event_type = 'Lock'
              AND query ILIKE '%SET refresh_attempt_id = $2%'
            LIMIT 1`
        );
        if (waiting.rows.length === 1) {
          reservationWaiting = true;
          break;
        }
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      expect(reservationWaiting).toBe(true);

      await blocker.query("COMMIT");
      blockerOpen = false;
      expect(await transitionPending).toBeNull();
      await expect(refreshPending).resolves.toBeNull();
      expect(providerCalled).toBe(false);

      const stored = await adminPool.query<{
        revoked_at: Date | null;
        refresh_attempt_id: string | null;
        encrypted_token_bundle: Buffer;
      }>(
        "SELECT revoked_at, refresh_attempt_id, encrypted_token_bundle FROM web_sessions WHERE session_id_hash = $1",
        [hashOpaqueSecret(session.sessionId)]
      );
      expect(stored.rows[0]?.revoked_at).not.toBeNull();
      expect(stored.rows[0]?.refresh_attempt_id).toBeNull();
      expect(stored.rows[0]?.encrypted_token_bundle).toEqual(initialBundle.rows[0]?.encrypted_token_bundle);
      await expect(store.findActive(session.sessionId)).resolves.toBeNull();
    } finally {
      if (blockerOpen) {
        try { await blocker.query("ROLLBACK"); } catch { /* preserve test result */ }
      }
      await Promise.allSettled([transitionPending, refreshPending].filter(Boolean) as Promise<unknown>[]);
      blocker.release();
      await adminPool.query("DELETE FROM web_sessions WHERE user_id = $1::uuid", [userId]);
    }
  }, 15_000);

  it("does not persist an in-flight provider refresh after lifecycle revocation", async () => {
    const userId = randomUUID();
    const issuer = `https://lifecycle-refresh-${randomUUID()}.example.test`;
    const subject = `subject-${randomUUID()}`;
    const session = newSession(userId, issuer, subject, Date.now() - 1, "single-use-refresh-token");
    let identityId: string | undefined;
    let signalRefreshStarted!: () => void;
    let finishRefresh!: () => void;
    const refreshStarted = new Promise<void>(resolve => { signalRefreshStarted = resolve; });
    const refreshGate = new Promise<void>(resolve => { finishRefresh = resolve; });

    try {
      await adminPool.query("INSERT INTO users (id) VALUES ($1::uuid)", [userId]);
      const identity = await adminPool.query<{ identity_id: string }>(
        "INSERT INTO user_external_identities (user_id, issuer, subject) VALUES ($1::uuid, $2, $3) RETURNING identity_id::text",
        [userId, issuer, subject]
      );
      identityId = identity.rows[0]!.identity_id;
      await new PostgresWebSessionStore(appPool, encryptionKey).create(session);

      const refreshStore = new PostgresWebSessionStore(appPool, encryptionKey);
      const pendingRefresh = refreshStore.getUsableAccessToken(session.sessionId, async () => {
        signalRefreshStarted();
        await refreshGate;
        return {
          accessToken: "must-not-be-persisted",
          refreshToken: "rotated-token-must-not-be-persisted",
          accessTokenExpiresAt: Date.now() + 300_000
        };
      });
      await refreshStarted;

      await adminPool.query(
        `UPDATE user_external_identity_lifecycle
            SET status = 'suspended',
                version = version + 1,
                updated_at = GREATEST(clock_timestamp(), updated_at + interval '1 microsecond'),
                status_changed_by = $2::uuid,
                status_change_reason = 'security_test_refresh',
                status_change_correlation_id = $3::uuid
          WHERE identity_id = $1::uuid`,
        [identityId, userId, randomUUID()]
      );

      const revoked = await adminPool.query<{ revoked_at: Date | null; refresh_attempt_id: string | null }>(
        "SELECT revoked_at, refresh_attempt_id FROM web_sessions WHERE user_id = $1::uuid",
        [userId]
      );
      expect(revoked.rows[0]?.revoked_at).not.toBeNull();
      expect(revoked.rows[0]?.refresh_attempt_id).toBeNull();

      finishRefresh();
      await expect(pendingRefresh).resolves.toBeNull();
    } finally {
      finishRefresh?.();
      await adminPool.query("DELETE FROM web_sessions WHERE user_id = $1::uuid", [userId]);
    }
  });

  it("serializes concurrent lifecycle transitions for two identities owned by the same user", async () => {
    const userId = randomUUID();
    const firstIssuer = `https://lifecycle-contention-a-${randomUUID()}.example.test`;
    const secondIssuer = `https://lifecycle-contention-b-${randomUUID()}.example.test`;
    const firstSubject = `subject-${randomUUID()}`;
    const secondSubject = `subject-${randomUUID()}`;
    const store = new PostgresWebSessionStore(appPool, encryptionKey);
    const firstSession = newSession(userId, firstIssuer, firstSubject);
    const secondSession = newSession(userId, secondIssuer, secondSubject);
    let firstIdentityId: string | undefined;
    let secondIdentityId: string | undefined;

    try {
      await adminPool.query("INSERT INTO users (id) VALUES ($1::uuid)", [userId]);
      const firstIdentity = await adminPool.query<{ identity_id: string }>(
        "INSERT INTO user_external_identities (user_id, issuer, subject) VALUES ($1::uuid, $2, $3) RETURNING identity_id::text",
        [userId, firstIssuer, firstSubject]
      );
      firstIdentityId = firstIdentity.rows[0]!.identity_id;
      const secondIdentity = await adminPool.query<{ identity_id: string }>(
        "INSERT INTO user_external_identities (user_id, issuer, subject) VALUES ($1::uuid, $2, $3) RETURNING identity_id::text",
        [userId, secondIssuer, secondSubject]
      );
      secondIdentityId = secondIdentity.rows[0]!.identity_id;

      await store.create(firstSession);
      await store.create(secondSession);
      const before = await adminPool.query<{ generation: number }>(
        "SELECT session_security_generation AS generation FROM users WHERE id = $1::uuid",
        [userId]
      );
      const initialGeneration = before.rows[0]?.generation;
      expect(initialGeneration).toBeGreaterThanOrEqual(1);

      const blocker = await adminPool.connect();
      const firstTransition = await adminPool.connect();
      const secondTransition = await adminPool.connect();
      const monitor = await adminPool.connect();
      let blockerOpen = false;
      let firstTransactionOpen = false;
      let secondTransactionOpen = false;
      let firstTransitionPending: Promise<unknown> | undefined;
      let secondTransitionPending: Promise<unknown> | undefined;

      const transitionSql = `UPDATE user_external_identity_lifecycle
          SET status = 'suspended',
              version = version + 1,
              updated_at = GREATEST(clock_timestamp(), updated_at + interval '1 microsecond'),
              status_changed_by = $2::uuid,
              status_change_reason = $3,
              status_change_correlation_id = $4::uuid
        WHERE identity_id = $1::uuid`;

      try {
        // Hold the shared user row first. Each transition can then acquire and
        // retain its own lifecycle-row lock while both wait at the user row.
        await blocker.query("BEGIN");
        blockerOpen = true;
        await blocker.query("SELECT id FROM users WHERE id = $1::uuid FOR UPDATE", [userId]);

        await firstTransition.query("BEGIN");
        firstTransactionOpen = true;
        firstTransitionPending = firstTransition.query(transitionSql, [
          firstIdentityId!, userId, "security_test_concurrent_identity_a", randomUUID()
        ]).then(() => null, error => error);

        await secondTransition.query("BEGIN");
        secondTransactionOpen = true;
        secondTransitionPending = secondTransition.query(transitionSql, [
          secondIdentityId!, userId, "security_test_concurrent_identity_b", randomUUID()
        ]).then(() => null, error => error);

        let bothTransitionsWaitingForUserLock = false;
        for (let attempt = 0; attempt < 100; attempt += 1) {
          const waiting = await monitor.query<{ waiting_count: number }>(
            `SELECT count(*)::integer AS waiting_count
               FROM pg_stat_activity
              WHERE pid IN ($1, $2)
                AND wait_event_type = 'Lock'`,
            [firstTransition.processID, secondTransition.processID]
          );
          if ((waiting.rows[0]?.waiting_count ?? 0) >= 2) {
            bothTransitionsWaitingForUserLock = true;
            break;
          }
          await new Promise(resolve => setTimeout(resolve, 25));
        }
        expect(bothTransitionsWaitingForUserLock).toBe(true);

        await blocker.query("COMMIT");
        blockerOpen = false;
        const firstOutcome = firstTransitionPending.then(error => ({ which: "first" as const, error }));
        const secondOutcome = secondTransitionPending.then(error => ({ which: "second" as const, error }));
        const firstCompleted = await Promise.race([firstOutcome, secondOutcome]);
        expect(firstCompleted.error).toBeNull();

        // The first UPDATE retains the shared user-row lock until its
        // transaction commits. Commit whichever transition completes first
        // before waiting for the other transition to finish.
        if (firstCompleted.which === "first") {
          await firstTransition.query("COMMIT");
          firstTransactionOpen = false;
          const secondCompleted = await secondOutcome;
          expect(secondCompleted.error).toBeNull();
          await secondTransition.query("COMMIT");
          secondTransactionOpen = false;
        } else {
          await secondTransition.query("COMMIT");
          secondTransactionOpen = false;
          const firstCompletedNext = await firstOutcome;
          expect(firstCompletedNext.error).toBeNull();
          await firstTransition.query("COMMIT");
          firstTransactionOpen = false;
        }
      } finally {
        if (blockerOpen) {
          try { await blocker.query("ROLLBACK"); } catch { /* preserve test result */ }
        }
        if (firstTransactionOpen) {
          try { await firstTransition.query("ROLLBACK"); } catch { /* preserve test result */ }
        }
        if (secondTransactionOpen) {
          try { await secondTransition.query("ROLLBACK"); } catch { /* preserve test result */ }
        }
        await Promise.allSettled([firstTransitionPending, secondTransitionPending].filter(Boolean) as Promise<unknown>[]);
        blocker.release();
        firstTransition.release();
        secondTransition.release();
        monitor.release();
      }

      const after = await adminPool.query<{ generation: number }>(
        "SELECT session_security_generation AS generation FROM users WHERE id = $1::uuid",
        [userId]
      );
      expect(after.rows[0]?.generation).toBe(initialGeneration! + 2);

      const sessions = await adminPool.query<{ session_id_hash: Buffer; revoked_at: Date | null }>(
        "SELECT session_id_hash, revoked_at FROM web_sessions WHERE user_id = $1::uuid",
        [userId]
      );
      expect(sessions.rows).toHaveLength(2);
      expect(sessions.rows.every(row => row.revoked_at !== null)).toBe(true);
      await expect(store.findActive(firstSession.sessionId)).resolves.toBeNull();
      await expect(store.findActive(secondSession.sessionId)).resolves.toBeNull();
      await expect(store.touch(firstSession.sessionId, new Date(Date.now() + 60_000))).resolves.toBe(false);
      await expect(store.touch(secondSession.sessionId, new Date(Date.now() + 60_000))).resolves.toBe(false);
    } finally {
      // Identity lifecycle and identity rows are immutable/restricted by
      // design; this suite runs against a disposable CI PostgreSQL database.
      await adminPool.query("DELETE FROM web_sessions WHERE user_id = $1::uuid", [userId]);
    }
  }, 15_000);

});
