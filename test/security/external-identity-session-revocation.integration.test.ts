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

  it("keeps revocation completion helpers behind a dedicated least-privilege executor", async () => {
    const runtime = await appPool.query<{
      current_user: string;
      identity_completion_execute: boolean;
      account_completion_execute: boolean;
      identity_failure_execute: boolean;
      account_failure_execute: boolean;
    }>(`
      SELECT current_user,
             has_function_privilege(current_user,
               'public.complete_identity_session_revocation(uuid,uuid)', 'EXECUTE') AS identity_completion_execute,
             has_function_privilege(current_user,
               'public.complete_user_account_session_revocation(uuid,uuid)', 'EXECUTE') AS account_completion_execute,
             has_function_privilege(current_user,
               'public.record_identity_session_revocation_failure(uuid,uuid)', 'EXECUTE') AS identity_failure_execute,
             has_function_privilege(current_user,
               'public.record_user_account_session_revocation_failure(uuid,uuid)', 'EXECUTE') AS account_failure_execute
    `);
    expect(runtime.rows[0]?.identity_completion_execute).toBe(false);
    expect(runtime.rows[0]?.account_completion_execute).toBe(false);
    expect(runtime.rows[0]?.identity_failure_execute).toBe(false);
    expect(runtime.rows[0]?.account_failure_execute).toBe(false);

    const functions = await adminPool.query<{
      proname: string;
      owner: string;
      app_execute: boolean;
      executor_execute: boolean;
      worker_execute: boolean;
    }>(`
      SELECT p.proname,
             pg_get_userbyid(p.proowner) AS owner,
             has_function_privilege('infinyx_app', p.oid, 'EXECUTE') AS app_execute,
             has_function_privilege('infinyx_session_revocation_executor', p.oid, 'EXECUTE') AS executor_execute,
             has_function_privilege('infinyx_session_revocation_worker', p.oid, 'EXECUTE') AS worker_execute
        FROM pg_catalog.pg_proc p
       WHERE p.oid IN (
         'public.complete_identity_session_revocation(uuid,uuid)'::regprocedure,
         'public.complete_user_account_session_revocation(uuid,uuid)'::regprocedure,
         'public.record_identity_session_revocation_failure(uuid,uuid)'::regprocedure,
         'public.record_user_account_session_revocation_failure(uuid,uuid)'::regprocedure
       )
       ORDER BY p.proname
    `);
    expect(functions.rows).toEqual([
      {
        proname: "complete_identity_session_revocation",
        owner: "infinyx_session_revocation_executor",
        app_execute: false,
        executor_execute: true,
        worker_execute: true
      },
      {
        proname: "complete_user_account_session_revocation",
        owner: "infinyx_session_revocation_executor",
        app_execute: false,
        executor_execute: true,
        worker_execute: true
      },
      {
        proname: "record_identity_session_revocation_failure",
        owner: "infinyx_session_revocation_executor",
        app_execute: false,
        executor_execute: true,
        worker_execute: true
      },
      {
        proname: "record_user_account_session_revocation_failure",
        owner: "infinyx_session_revocation_executor",
        app_execute: false,
        executor_execute: true,
        worker_execute: true
      }
    ]);

    const role = await adminPool.query<{
      can_login: boolean;
      noinherit: boolean;
      is_superuser: boolean;
      can_create_db: boolean;
      can_create_role: boolean;
      can_replicate: boolean;
      bypasses_rls: boolean;
      has_create_schema: boolean;
      inherits_app: boolean;
      inherits_migration_login: boolean;
    }>(`
      SELECT r.rolcanlogin AS can_login,
             r.rolsuper AS is_superuser,
             r.rolcreatedb AS can_create_db,
             r.rolcreaterole AS can_create_role,
             r.rolreplication AS can_replicate,
             r.rolbypassrls AS bypasses_rls,
             NOT r.rolinherit AS noinherit,
             has_schema_privilege(r.rolname, 'public', 'CREATE') AS has_create_schema,
             pg_has_role(r.rolname, 'infinyx_app', 'USAGE') AS inherits_app,
             CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'rinovyx_app')
               THEN pg_has_role(r.rolname, 'rinovyx_app', 'USAGE') ELSE false END AS inherits_migration_login
        FROM pg_catalog.pg_roles r
       WHERE r.rolname = 'infinyx_session_revocation_executor'
    `);
    expect(role.rows[0]).toEqual({
      can_login: false,
      is_superuser: false,
      can_create_db: false,
      can_create_role: false,
      can_replicate: false,
      bypasses_rls: false,
      noinherit: true,
      has_create_schema: false,
      inherits_app: false,
      inherits_migration_login: false
    });

    const workerRole = await adminPool.query<{
      can_login: boolean;
      noinherit: boolean;
      is_superuser: boolean;
      can_create_db: boolean;
      can_create_role: boolean;
      can_replicate: boolean;
      bypasses_rls: boolean;
      has_create_schema: boolean;
      inherits_app: boolean;
      inherits_executor: boolean;
      has_role_memberships: boolean;
    }>(`
      SELECT r.rolcanlogin AS can_login,
             NOT r.rolinherit AS noinherit,
             r.rolsuper AS is_superuser,
             r.rolcreatedb AS can_create_db,
             r.rolcreaterole AS can_create_role,
             r.rolreplication AS can_replicate,
             r.rolbypassrls AS bypasses_rls,
             has_schema_privilege(r.rolname, 'public', 'CREATE') AS has_create_schema,
             pg_has_role(r.rolname, 'infinyx_app', 'USAGE') AS inherits_app,
             pg_has_role(r.rolname, 'infinyx_session_revocation_executor', 'USAGE') AS inherits_executor,
             EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member=r.oid OR m.roleid=r.oid) AS has_role_memberships
        FROM pg_catalog.pg_roles r
       WHERE r.rolname = 'infinyx_session_revocation_worker'
    `);
    expect(workerRole.rows[0]).toEqual({
      can_login: true,
      noinherit: true,
      is_superuser: false,
      can_create_db: false,
      can_create_role: false,
      can_replicate: false,
      bypasses_rls: false,
      has_create_schema: false,
      inherits_app: false,
      inherits_executor: false,
      has_role_memberships: false
    });

    const grants = await adminPool.query<{
      web_sessions_table_select: boolean;
      web_sessions_table_update: boolean;
      web_sessions_user_id_select: boolean;
      web_sessions_revoked_at_select: boolean;
      web_sessions_revoked_at_update: boolean;
      identity_outbox_table_select: boolean;
      identity_outbox_table_update: boolean;
      identity_outbox_requested_at_select: boolean;
      identity_outbox_attempts_select: boolean;
      identity_outbox_completed_at_update: boolean;
      account_outbox_table_select: boolean;
      account_outbox_table_update: boolean;
      account_outbox_requested_at_select: boolean;
      account_outbox_attempts_select: boolean;
      account_outbox_completed_at_update: boolean;
      worker_identity_table_select: boolean;
      worker_identity_table_update: boolean;
      worker_identity_outbox_id_select: boolean;
      worker_identity_user_id_select: boolean;
      worker_identity_completed_at_select: boolean;
      worker_identity_requested_at_select: boolean;
      worker_identity_attempts_select: boolean;
      worker_identity_attempts_update: boolean;
      worker_identity_last_error_update: boolean;
      worker_identity_completed_at_update: boolean;
      worker_account_table_select: boolean;
      worker_account_table_update: boolean;
      worker_account_outbox_id_select: boolean;
      worker_account_user_id_select: boolean;
      worker_account_completed_at_select: boolean;
      worker_account_requested_at_select: boolean;
      worker_account_attempts_select: boolean;
      worker_account_attempts_update: boolean;
      worker_account_last_error_update: boolean;
      worker_account_completed_at_update: boolean;
      worker_web_sessions_select: boolean;
      worker_web_sessions_update: boolean;
      worker_any_table_privileges: boolean;
      worker_any_sequence_privileges: boolean;
    }>(`
      SELECT
        has_table_privilege('infinyx_session_revocation_executor','public.web_sessions','SELECT') AS web_sessions_table_select,
        has_table_privilege('infinyx_session_revocation_executor','public.web_sessions','UPDATE') AS web_sessions_table_update,
        has_column_privilege('infinyx_session_revocation_executor','public.web_sessions','user_id','SELECT') AS web_sessions_user_id_select,
        has_column_privilege('infinyx_session_revocation_executor','public.web_sessions','revoked_at','SELECT') AS web_sessions_revoked_at_select,
        has_column_privilege('infinyx_session_revocation_executor','public.web_sessions','revoked_at','UPDATE') AS web_sessions_revoked_at_update,
        has_table_privilege('infinyx_session_revocation_executor','public.identity_session_revocation_outbox','SELECT') AS identity_outbox_table_select,
        has_table_privilege('infinyx_session_revocation_executor','public.identity_session_revocation_outbox','UPDATE') AS identity_outbox_table_update,
        has_column_privilege('infinyx_session_revocation_executor','public.identity_session_revocation_outbox','requested_at','SELECT') AS identity_outbox_requested_at_select,
        has_column_privilege('infinyx_session_revocation_executor','public.identity_session_revocation_outbox','attempts','SELECT') AS identity_outbox_attempts_select,
        has_column_privilege('infinyx_session_revocation_executor','public.identity_session_revocation_outbox','completed_at','UPDATE') AS identity_outbox_completed_at_update,
        has_table_privilege('infinyx_session_revocation_executor','public.user_account_session_revocation_outbox','SELECT') AS account_outbox_table_select,
        has_table_privilege('infinyx_session_revocation_executor','public.user_account_session_revocation_outbox','UPDATE') AS account_outbox_table_update,
        has_column_privilege('infinyx_session_revocation_executor','public.user_account_session_revocation_outbox','requested_at','SELECT') AS account_outbox_requested_at_select,
        has_column_privilege('infinyx_session_revocation_executor','public.user_account_session_revocation_outbox','attempts','SELECT') AS account_outbox_attempts_select,
        has_column_privilege('infinyx_session_revocation_executor','public.user_account_session_revocation_outbox','completed_at','UPDATE') AS account_outbox_completed_at_update,
        has_table_privilege('infinyx_session_revocation_worker','public.identity_session_revocation_outbox','SELECT') AS worker_identity_table_select,
        has_table_privilege('infinyx_session_revocation_worker','public.identity_session_revocation_outbox','UPDATE') AS worker_identity_table_update,
        has_column_privilege('infinyx_session_revocation_worker','public.identity_session_revocation_outbox','outbox_id','SELECT') AS worker_identity_outbox_id_select,
        has_column_privilege('infinyx_session_revocation_worker','public.identity_session_revocation_outbox','user_id','SELECT') AS worker_identity_user_id_select,
        has_column_privilege('infinyx_session_revocation_worker','public.identity_session_revocation_outbox','completed_at','SELECT') AS worker_identity_completed_at_select,
        has_column_privilege('infinyx_session_revocation_worker','public.identity_session_revocation_outbox','requested_at','SELECT') AS worker_identity_requested_at_select,
        has_column_privilege('infinyx_session_revocation_worker','public.identity_session_revocation_outbox','attempts','SELECT') AS worker_identity_attempts_select,
        has_column_privilege('infinyx_session_revocation_worker','public.identity_session_revocation_outbox','attempts','UPDATE') AS worker_identity_attempts_update,
        has_column_privilege('infinyx_session_revocation_worker','public.identity_session_revocation_outbox','last_error_code','UPDATE') AS worker_identity_last_error_update,
        has_column_privilege('infinyx_session_revocation_worker','public.identity_session_revocation_outbox','completed_at','UPDATE') AS worker_identity_completed_at_update,
        has_table_privilege('infinyx_session_revocation_worker','public.user_account_session_revocation_outbox','SELECT') AS worker_account_table_select,
        has_table_privilege('infinyx_session_revocation_worker','public.user_account_session_revocation_outbox','UPDATE') AS worker_account_table_update,
        has_column_privilege('infinyx_session_revocation_worker','public.user_account_session_revocation_outbox','outbox_id','SELECT') AS worker_account_outbox_id_select,
        has_column_privilege('infinyx_session_revocation_worker','public.user_account_session_revocation_outbox','user_id','SELECT') AS worker_account_user_id_select,
        has_column_privilege('infinyx_session_revocation_worker','public.user_account_session_revocation_outbox','completed_at','SELECT') AS worker_account_completed_at_select,
        has_column_privilege('infinyx_session_revocation_worker','public.user_account_session_revocation_outbox','requested_at','SELECT') AS worker_account_requested_at_select,
        has_column_privilege('infinyx_session_revocation_worker','public.user_account_session_revocation_outbox','attempts','SELECT') AS worker_account_attempts_select,
        has_column_privilege('infinyx_session_revocation_worker','public.user_account_session_revocation_outbox','attempts','UPDATE') AS worker_account_attempts_update,
        has_column_privilege('infinyx_session_revocation_worker','public.user_account_session_revocation_outbox','last_error_code','UPDATE') AS worker_account_last_error_update,
        has_column_privilege('infinyx_session_revocation_worker','public.user_account_session_revocation_outbox','completed_at','UPDATE') AS worker_account_completed_at_update,
        has_table_privilege('infinyx_session_revocation_worker','public.web_sessions','SELECT') AS worker_web_sessions_select,
        has_table_privilege('infinyx_session_revocation_worker','public.web_sessions','UPDATE') AS worker_web_sessions_update,
        EXISTS (SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
                 WHERE n.nspname='public' AND c.relkind IN ('r','p') AND
                   (has_table_privilege('infinyx_session_revocation_worker',c.oid,'SELECT')
                    OR has_table_privilege('infinyx_session_revocation_worker',c.oid,'INSERT')
                    OR has_table_privilege('infinyx_session_revocation_worker',c.oid,'UPDATE')
                    OR has_table_privilege('infinyx_session_revocation_worker',c.oid,'DELETE')
                    OR has_table_privilege('infinyx_session_revocation_worker',c.oid,'TRUNCATE')
                    OR has_table_privilege('infinyx_session_revocation_worker',c.oid,'REFERENCES')
                    OR has_table_privilege('infinyx_session_revocation_worker',c.oid,'TRIGGER'))) AS worker_any_table_privileges,
        EXISTS (SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
                 WHERE n.nspname='public' AND c.relkind='S' AND
                   (has_sequence_privilege('infinyx_session_revocation_worker',c.oid,'USAGE')
                    OR has_sequence_privilege('infinyx_session_revocation_worker',c.oid,'SELECT')
                    OR has_sequence_privilege('infinyx_session_revocation_worker',c.oid,'UPDATE'))) AS worker_any_sequence_privileges
    `);
    expect(grants.rows[0]).toEqual({
      web_sessions_table_select: false,
      web_sessions_table_update: false,
      web_sessions_user_id_select: true,
      web_sessions_revoked_at_select: true,
      web_sessions_revoked_at_update: true,
      identity_outbox_table_select: false,
      identity_outbox_table_update: false,
      identity_outbox_requested_at_select: true,
      identity_outbox_attempts_select: true,
      identity_outbox_completed_at_update: true,
      account_outbox_table_select: false,
      account_outbox_table_update: false,
      account_outbox_requested_at_select: true,
      account_outbox_attempts_select: true,
      account_outbox_completed_at_update: true,
      worker_identity_table_select: false,
      worker_identity_table_update: false,
      worker_identity_outbox_id_select: true,
      worker_identity_user_id_select: true,
      worker_identity_completed_at_select: true,
      worker_identity_requested_at_select: true,
      worker_identity_attempts_select: true,
      worker_identity_attempts_update: false,
      worker_identity_last_error_update: false,
      worker_identity_completed_at_update: false,
      worker_account_table_select: false,
      worker_account_table_update: false,
      worker_account_outbox_id_select: true,
      worker_account_user_id_select: true,
      worker_account_completed_at_select: true,
      worker_account_requested_at_select: true,
      worker_account_attempts_select: true,
      worker_account_attempts_update: false,
      worker_account_last_error_update: false,
      worker_account_completed_at_update: false,
      worker_web_sessions_select: false,
      worker_web_sessions_update: false,
      worker_any_table_privileges: false,
      worker_any_sequence_privileges: false
    });
  });

  it("executes both revocation completion routines only through the dedicated executor", async () => {
    const userId = randomUUID();
    const issuer = `https://executor-revocation-${randomUUID()}.example.test`;
    const subject = `subject-${randomUUID()}`;
    const session = newSession(userId, issuer, subject);
    const store = new PostgresWebSessionStore(appPool, encryptionKey);
    const workerClient = await adminPool.connect();

    try {
      await adminPool.query("INSERT INTO users (id) VALUES ($1::uuid)", [userId]);
      await adminPool.query(
        "INSERT INTO user_external_identities (user_id, issuer, subject) VALUES ($1::uuid, $2, $3)",
        [userId, issuer, subject]
      );
      await store.create(session);

      const identityAudit = await adminPool.query<{ event_id: string }>(
        `INSERT INTO identity_security_audit_events
           (actor_user_id, event_type, reason_code, correlation_id)
         VALUES ($1::uuid, 'external_identity.link_succeeded', 'integration_test', $2::uuid)
         RETURNING event_id::text`,
        [userId, randomUUID()]
      );
      const identityOutbox = await adminPool.query<{ outbox_id: string }>(
        `INSERT INTO identity_session_revocation_outbox (user_id, audit_event_id)
         VALUES ($1::uuid, $2::uuid)
         RETURNING outbox_id::text`,
        [userId, identityAudit.rows[0]!.event_id]
      );

      await adminPool.query(
        `UPDATE user_account_security
            SET status = 'suspended',
                version = version + 1,
                updated_at = GREATEST(clock_timestamp(), updated_at + interval '1 microsecond'),
                status_changed_by = $2::uuid,
                status_change_reason = 'integration_test',
                status_change_correlation_id = $3::uuid
          WHERE user_id = $1::uuid`,
        [userId, userId, randomUUID()]
      );
      const accountOutbox = await adminPool.query<{ outbox_id: string }>(
        `SELECT outbox_id::text FROM user_account_session_revocation_outbox
          WHERE user_id = $1::uuid AND completed_at IS NULL`,
        [userId]
      );
      expect(accountOutbox.rows).toHaveLength(1);

      await workerClient.query("BEGIN");
      await workerClient.query("SET LOCAL ROLE infinyx_session_revocation_worker");
      const identityWork = await workerClient.query<{ outbox_id: string; user_id: string }>(
        `SELECT outbox_id::text, user_id::text
           FROM public.identity_session_revocation_outbox
          WHERE outbox_id = $1::uuid AND user_id = $2::uuid AND completed_at IS NULL`,
        [identityOutbox.rows[0]!.outbox_id, userId]
      );
      const accountWork = await workerClient.query<{ outbox_id: string; user_id: string }>(
        `SELECT outbox_id::text, user_id::text
           FROM public.user_account_session_revocation_outbox
          WHERE outbox_id = $1::uuid AND user_id = $2::uuid AND completed_at IS NULL`,
        [accountOutbox.rows[0]!.outbox_id, userId]
      );
      expect(identityWork.rows).toHaveLength(1);
      expect(accountWork.rows).toHaveLength(1);
      const identityFailureRecorded = await workerClient.query<{ recorded: boolean }>(
        "SELECT public.record_identity_session_revocation_failure($1::uuid, $2::uuid) AS recorded",
        [identityWork.rows[0]!.outbox_id, identityWork.rows[0]!.user_id]
      );
      const accountFailureRecorded = await workerClient.query<{ recorded: boolean }>(
        "SELECT public.record_user_account_session_revocation_failure($1::uuid, $2::uuid) AS recorded",
        [accountWork.rows[0]!.outbox_id, accountWork.rows[0]!.user_id]
      );
      expect(identityFailureRecorded.rows[0]?.recorded).toBe(true);
      expect(accountFailureRecorded.rows[0]?.recorded).toBe(true);
      const identityResult = await workerClient.query<{ completed: boolean }>(
        "SELECT public.complete_identity_session_revocation($1::uuid, $2::uuid) AS completed",
        [identityWork.rows[0]!.outbox_id, identityWork.rows[0]!.user_id]
      );
      const accountResult = await workerClient.query<{ completed: boolean }>(
        "SELECT public.complete_user_account_session_revocation($1::uuid, $2::uuid) AS completed",
        [accountWork.rows[0]!.outbox_id, accountWork.rows[0]!.user_id]
      );
      expect(identityResult.rows[0]?.completed).toBe(true);
      expect(accountResult.rows[0]?.completed).toBe(true);
      await workerClient.query("COMMIT");

      const persisted = await adminPool.query<{
        revoked_at: Date | null;
        identity_completed_at: Date | null;
        identity_attempts: number;
        account_completed_at: Date | null;
        account_attempts: number;
        account_last_error_code: string | null;
      }>(
        `SELECT session.revoked_at,
                identity.completed_at AS identity_completed_at,
                identity.attempts AS identity_attempts,
                identity.last_error_code AS identity_last_error_code,
                account.completed_at AS account_completed_at,
                account.attempts AS account_attempts,
                account.last_error_code AS account_last_error_code
           FROM web_sessions session
           JOIN identity_session_revocation_outbox identity ON identity.user_id = session.user_id
           JOIN user_account_session_revocation_outbox account ON account.user_id = session.user_id
          WHERE session.session_id_hash = $1`,
        [hashOpaqueSecret(session.sessionId)]
      );
      expect(persisted.rows).toHaveLength(1);
      expect(persisted.rows[0]?.revoked_at).not.toBeNull();
      expect(persisted.rows[0]?.identity_completed_at).not.toBeNull();
      expect(persisted.rows[0]?.identity_attempts).toBe(2);
      expect(persisted.rows[0]?.identity_last_error_code).toBeNull();
      expect(persisted.rows[0]?.account_completed_at).not.toBeNull();
      expect(persisted.rows[0]?.account_attempts).toBe(2);
      expect(persisted.rows[0]?.account_last_error_code).toBeNull();
    } catch (error) {
      try { await workerClient.query("ROLLBACK"); } catch { /* preserve original failure */ }
      throw error;
    } finally {
      workerClient.release();
      await adminPool.query("DELETE FROM web_sessions WHERE user_id = $1::uuid", [userId]);
    }
  }, 15_000);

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

  it("keeps a successful Step-up on the same session when Logout queues behind its committed update", async () => {
    const userId = randomUUID();
    const issuer = `https://step-up-logout-wins-${randomUUID()}.example.test`;
    const subject = `subject-${randomUUID()}`;
    const session = newSession(userId, issuer, subject);
    const identity = { userId, issuer, subject };
    let signalUpdateApplied!: () => void;
    let releaseUpdate!: () => void;
    const updateApplied = new Promise<void>(resolve => { signalUpdateApplied = resolve; });
    const updateGate = new Promise<void>(resolve => { releaseUpdate = resolve; });
    let pendingStepUp: Promise<boolean> | undefined;
    let pendingLogout: Promise<void> | undefined;
    let logoutClient: Awaited<ReturnType<typeof appPool.connect>> | undefined;

    try {
      await adminPool.query("INSERT INTO users (id) VALUES ($1::uuid)", [userId]);
      await adminPool.query(
        "INSERT INTO user_external_identities (user_id, issuer, subject) VALUES ($1::uuid, $2, $3)",
        [userId, issuer, subject]
      );
      await new PostgresWebSessionStore(appPool, encryptionKey).create(session);
      const initial = await adminPool.query<{ encrypted_token_bundle: Buffer; session_id_hash: Buffer }>(
        "SELECT encrypted_token_bundle, session_id_hash FROM web_sessions WHERE session_id_hash = $1",
        [hashOpaqueSecret(session.sessionId)]
      );
      expect(initial.rows).toHaveLength(1);

      // Hold the Step-up UPDATE open after PostgreSQL applies it. Logout uses
      // a second checked-out connection and must wait for that row lock.
      const gatedPool = {
        query: async (queryText: string, values?: unknown[]) => {
          if (queryText.includes("SET encrypted_token_bundle = $2")) {
            const client = await appPool.connect();
            let transactionOpen = false;
            try {
              await client.query("BEGIN");
              transactionOpen = true;
              const result = await client.query(queryText, values as unknown[] | undefined);
              signalUpdateApplied();
              await updateGate;
              await client.query("COMMIT");
              transactionOpen = false;
              return result;
            } finally {
              if (transactionOpen) {
                try { await client.query("ROLLBACK"); } catch { /* preserve test result */ }
              }
              client.release();
            }
          }
          return appPool.query(queryText, values as unknown[] | undefined);
        }
      } as unknown as typeof appPool;
      const stepUpStore = new PostgresWebSessionStore(gatedPool, encryptionKey);
      pendingStepUp = stepUpStore.upgradeMfaAssurance(session.sessionId, identity, {
        accessToken: "step-up-access-token",
        accessTokenExpiresAt: Date.now() + 300_000,
        mfaAssurance: { acr: "urn:test:mfa", amr: ["pwd", "otp"], authTime: Math.floor(Date.now() / 1000) }
      });
      await updateApplied;

      logoutClient = await appPool.connect();
      const logoutPool = {
        query: (queryText: string, values?: unknown[]) =>
          logoutClient!.query(queryText, values as unknown[] | undefined)
      } as unknown as typeof appPool;
      pendingLogout = new PostgresWebSessionStore(logoutPool, encryptionKey).revoke(session.sessionId);

      let logoutWaitingForStepUp = false;
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const waiting = await adminPool.query<{ wait_event_type: string | null }>(
          "SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1",
          [logoutClient.processID]
        );
        if (waiting.rows[0]?.wait_event_type === "Lock") {
          logoutWaitingForStepUp = true;
          break;
        }
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      expect(logoutWaitingForStepUp).toBe(true);

      releaseUpdate();
      await expect(pendingStepUp!).resolves.toBe(true);
      await expect(pendingLogout!).resolves.toBeUndefined();

      const final = await adminPool.query<{
        encrypted_token_bundle: Buffer;
        session_id_hash: Buffer;
        revoked_at: Date | null;
      }>(
        "SELECT encrypted_token_bundle, session_id_hash, revoked_at FROM web_sessions WHERE user_id = $1::uuid",
        [userId]
      );
      expect(final.rows).toHaveLength(1);
      expect(final.rows[0]?.session_id_hash).toEqual(initial.rows[0]?.session_id_hash);
      expect(final.rows[0]?.encrypted_token_bundle).not.toEqual(initial.rows[0]?.encrypted_token_bundle);
      expect(final.rows[0]?.revoked_at).not.toBeNull();
      await expect(new PostgresWebSessionStore(appPool, encryptionKey).findActive(session.sessionId)).resolves.toBeNull();
    } finally {
      releaseUpdate?.();
      await Promise.allSettled([pendingStepUp, pendingLogout].filter(Boolean) as Promise<unknown>[]);
      logoutClient?.release();
      await adminPool.query("DELETE FROM web_sessions WHERE user_id = $1::uuid", [userId]);
    }
  }, 15_000);

  it("rejects Step-up when Logout commits first while the Step-up UPDATE is waiting", async () => {
    const userId = randomUUID();
    const issuer = `https://logout-step-up-wins-${randomUUID()}.example.test`;
    const subject = `subject-${randomUUID()}`;
    const session = newSession(userId, issuer, subject);
    const identity = { userId, issuer, subject };
    const blocker = await adminPool.connect();
    const stepUpClient = await appPool.connect();
    let blockerOpen = false;
    let pendingStepUp: Promise<boolean> | undefined;

    try {
      await adminPool.query("INSERT INTO users (id) VALUES ($1::uuid)", [userId]);
      await adminPool.query(
        "INSERT INTO user_external_identities (user_id, issuer, subject) VALUES ($1::uuid, $2, $3)",
        [userId, issuer, subject]
      );
      await new PostgresWebSessionStore(appPool, encryptionKey).create(session);
      const initial = await adminPool.query<{ encrypted_token_bundle: Buffer; session_id_hash: Buffer }>(
        "SELECT encrypted_token_bundle, session_id_hash FROM web_sessions WHERE session_id_hash = $1",
        [hashOpaqueSecret(session.sessionId)]
      );
      expect(initial.rows).toHaveLength(1);

      await blocker.query("BEGIN");
      blockerOpen = true;
      await blocker.query(
        "SELECT session_id_hash FROM web_sessions WHERE session_id_hash = $1 FOR UPDATE",
        [hashOpaqueSecret(session.sessionId)]
      );

      const stepUpPool = {
        query: (queryText: string, values?: unknown[]) =>
          stepUpClient.query(queryText, values as unknown[] | undefined)
      } as unknown as typeof appPool;
      pendingStepUp = new PostgresWebSessionStore(stepUpPool, encryptionKey).upgradeMfaAssurance(
        session.sessionId,
        identity,
        {
          accessToken: "must-not-be-persisted",
          accessTokenExpiresAt: Date.now() + 300_000,
          mfaAssurance: { acr: "urn:test:mfa", amr: ["pwd", "otp"], authTime: Math.floor(Date.now() / 1000) }
        }
      );

      let stepUpWaitingForLogout = false;
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const waiting = await adminPool.query<{ wait_event_type: string | null }>(
          "SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1",
          [stepUpClient.processID]
        );
        if (waiting.rows[0]?.wait_event_type === "Lock") {
          stepUpWaitingForLogout = true;
          break;
        }
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      expect(stepUpWaitingForLogout).toBe(true);

      await blocker.query(
        "UPDATE web_sessions SET revoked_at = $2, refresh_attempt_id = NULL WHERE session_id_hash = $1 AND revoked_at IS NULL",
        [hashOpaqueSecret(session.sessionId), new Date()]
      );
      await blocker.query("COMMIT");
      blockerOpen = false;

      await expect(pendingStepUp!).resolves.toBe(false);
      const final = await adminPool.query<{
        encrypted_token_bundle: Buffer;
        session_id_hash: Buffer;
        revoked_at: Date | null;
      }>(
        "SELECT encrypted_token_bundle, session_id_hash, revoked_at FROM web_sessions WHERE user_id = $1::uuid",
        [userId]
      );
      expect(final.rows).toHaveLength(1);
      expect(final.rows[0]?.session_id_hash).toEqual(initial.rows[0]?.session_id_hash);
      expect(final.rows[0]?.encrypted_token_bundle).toEqual(initial.rows[0]?.encrypted_token_bundle);
      expect(final.rows[0]?.revoked_at).not.toBeNull();
      await expect(new PostgresWebSessionStore(appPool, encryptionKey).findActive(session.sessionId)).resolves.toBeNull();
    } finally {
      if (blockerOpen) {
        try { await blocker.query("ROLLBACK"); } catch { /* preserve test result */ }
      }
      await Promise.allSettled([pendingStepUp].filter(Boolean) as Promise<unknown>[]);
      stepUpClient.release();
      blocker.release();
      await adminPool.query("DELETE FROM web_sessions WHERE user_id = $1::uuid", [userId]);
    }
  }, 15_000);

});
