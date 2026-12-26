import type { Logger } from "pino";
import type { Pool } from "pg";
import type { CoreModule, ModuleContext } from "./contracts.js";

export interface SessionRevocationWorkerOptions {
  readonly intervalMs?: number;
  readonly batchSize?: number;
}

const DEFAULT_INTERVAL_MS = 30_000;
const DEFAULT_BATCH_SIZE = 50;
const DEFAULT_MAX_ATTEMPTS = 8;

function safeSqlState(error: unknown): string {
  if (typeof error !== "object" || error === null || !("code" in error)) return "unknown";
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" && /^[0-9A-Z]{5}$/u.test(code) ? code : "unknown";
}

function boundedInteger(value: number | undefined, fallback: number, min: number, max: number, name: string): number {
  const resolved = value ?? fallback;
  if (!Number.isSafeInteger(resolved) || resolved < min || resolved > max) {
    throw new TypeError(`${name} must be an integer between ${min} and ${max}.`);
  }
  return resolved;
}

interface RevocationCandidate {
  readonly outbox_id: string;
  readonly user_id: string;
}

interface BatchResult {
  readonly completed: number;
  readonly failed: number;
  readonly skipped: number;
  readonly exhausted: number;
}

/**
 * Completes identity/account session-revocation outboxes using a dedicated
 * login role. The login can read only pending outbox metadata and invoke
 * narrowly scoped SECURITY DEFINER routines. It cannot update outboxes or
 * read web sessions directly.
 */
export function createSessionRevocationWorkerModule(
  pool: Pick<Pool, "query">,
  logger: Pick<Logger, "info" | "error">,
  options: SessionRevocationWorkerOptions = {}
): CoreModule {
  const intervalMs = boundedInteger(options.intervalMs, DEFAULT_INTERVAL_MS, 1_000, 300_000, "intervalMs");
  const batchSize = boundedInteger(options.batchSize, DEFAULT_BATCH_SIZE, 1, 200, "batchSize");
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | undefined;
  let stopped = true;
  let lastExhaustedState = "0:0";

  const processQueue = async (
    table: "identity_session_revocation_outbox" | "user_account_session_revocation_outbox",
    completionFunction: "complete_identity_session_revocation" | "complete_user_account_session_revocation",
    failureFunction: "record_identity_session_revocation_failure" | "record_user_account_session_revocation_failure"
  ): Promise<BatchResult> => {
    const candidates = await pool.query<RevocationCandidate>(
      `SELECT outbox_id::text, user_id::text
         FROM public.${table}
        WHERE completed_at IS NULL AND attempts < $1
        ORDER BY requested_at, outbox_id
        LIMIT $2`,
      [DEFAULT_MAX_ATTEMPTS, batchSize]
    );
    let completed = 0;
    let failed = 0;
    let skipped = 0;

    for (const candidate of candidates.rows) {
      try {
        const result = await pool.query<{ completed: boolean }>(
          `SELECT public.${completionFunction}($1::uuid, $2::uuid) AS completed`,
          [candidate.outbox_id, candidate.user_id]
        );
        if (result.rows[0]?.completed === true) completed++;
        else skipped++;
      } catch (error) {
        failed++;
        try {
          await pool.query(
            `SELECT public.${failureFunction}($1::uuid, $2::uuid) AS recorded`,
            [candidate.outbox_id, candidate.user_id]
          );
        } catch (recordError) {
          logger.error({ sqlState: safeSqlState(recordError), outboxId: candidate.outbox_id },
            "RINOVYX session revocation retry metadata could not be persisted");
        }
        logger.error({ sqlState: safeSqlState(error), outboxId: candidate.outbox_id },
          "RINOVYX session revocation completion failed");
      }
    }

    const exhaustedResult = await pool.query<{ count: number | string }>(
      `SELECT count(*)::int AS count
         FROM public.${table}
        WHERE completed_at IS NULL AND attempts >= $1`,
      [DEFAULT_MAX_ATTEMPTS]
    );
    return {
      completed,
      failed,
      skipped,
      exhausted: Number(exhaustedResult.rows[0]?.count ?? 0)
    };
  };

  const schedule = (): void => {
    if (stopped) return;
    timer = setTimeout(() => { void runBatch(); }, intervalMs);
    timer.unref?.();
  };

  const runBatch = async (): Promise<void> => {
    if (stopped) return;
    if (running) {
      await running;
      return;
    }
    const currentRun = (async () => {
      try {
        const identity = await processQueue(
          "identity_session_revocation_outbox",
          "complete_identity_session_revocation",
          "record_identity_session_revocation_failure"
        );
        const account = await processQueue(
          "user_account_session_revocation_outbox",
          "complete_user_account_session_revocation",
          "record_user_account_session_revocation_failure"
        );
        const completed = identity.completed + account.completed;
        const failed = identity.failed + account.failed;
        const skipped = identity.skipped + account.skipped;
        const exhausted = identity.exhausted + account.exhausted;
        const exhaustedState = `${identity.exhausted}:${account.exhausted}`;
        if (completed > 0 || failed > 0 || skipped > 0) {
          logger.info({ completed, failed, skipped },
            "RINOVYX session revocation batch processed");
        }
        if (exhausted > 0 && exhaustedState !== lastExhaustedState) {
          logger.error({
            identityExhausted: identity.exhausted,
            accountExhausted: account.exhausted,
            maxAttempts: DEFAULT_MAX_ATTEMPTS
          }, "RINOVYX session revocation outbox rows exhausted retries and require operator review");
        }
        lastExhaustedState = exhaustedState;
      } catch (error) {
        logger.error({ sqlState: safeSqlState(error) }, "RINOVYX session revocation batch failed");
      } finally {
        running = undefined;
        schedule();
      }
    })();
    running = currentRun;
    await currentRun;
  };

  return Object.freeze({
    id: "rinovyx-session-revocation-worker",
    version: "1.0.0",
    dependencies: ["rinovyx-session-revocation-worker-postgres-pool"],
    initialize: async (_context: ModuleContext): Promise<void> => {
      const result = await pool.query<{
        role_name: string;
        identity_function_available: boolean;
        identity_function_execute: boolean;
        account_function_available: boolean;
        account_function_execute: boolean;
        identity_failure_function_available: boolean;
        identity_failure_function_execute: boolean;
        account_failure_function_available: boolean;
        account_failure_function_execute: boolean;
        can_login: boolean;
        noinherit: boolean;
        is_superuser: boolean;
        can_create_db: boolean;
        can_create_role: boolean;
        can_replicate: boolean;
        bypass_rls: boolean;
        has_create_schema: boolean;
        is_app_role: boolean;
        is_executor_member: boolean;
        has_role_memberships: boolean;
        has_any_table_privileges: boolean;
        has_any_sequence_privileges: boolean;
        identity_table_select: boolean;
        identity_table_update: boolean;
        identity_outbox_id_select: boolean;
        identity_user_id_select: boolean;
        identity_requested_at_select: boolean;
        identity_attempts_select: boolean;
        identity_completed_at_select: boolean;
        identity_attempts_update: boolean;
        identity_last_error_update: boolean;
        identity_completed_at_update: boolean;
        account_table_select: boolean;
        account_table_update: boolean;
        account_outbox_id_select: boolean;
        account_user_id_select: boolean;
        account_requested_at_select: boolean;
        account_attempts_select: boolean;
        account_completed_at_select: boolean;
        account_attempts_update: boolean;
        account_last_error_update: boolean;
        account_completed_at_update: boolean;
        web_sessions_select: boolean;
        web_sessions_update: boolean;
      }>(
        `SELECT current_user AS role_name,
          to_regprocedure('public.complete_identity_session_revocation(uuid,uuid)') IS NOT NULL AS identity_function_available,
          has_function_privilege(current_user,'public.complete_identity_session_revocation(uuid,uuid)','EXECUTE') AS identity_function_execute,
          to_regprocedure('public.complete_user_account_session_revocation(uuid,uuid)') IS NOT NULL AS account_function_available,
          has_function_privilege(current_user,'public.complete_user_account_session_revocation(uuid,uuid)','EXECUTE') AS account_function_execute,
          to_regprocedure('public.record_identity_session_revocation_failure(uuid,uuid)') IS NOT NULL AS identity_failure_function_available,
          has_function_privilege(current_user,'public.record_identity_session_revocation_failure(uuid,uuid)','EXECUTE') AS identity_failure_function_execute,
          to_regprocedure('public.record_user_account_session_revocation_failure(uuid,uuid)') IS NOT NULL AS account_failure_function_available,
          has_function_privilege(current_user,'public.record_user_account_session_revocation_failure(uuid,uuid)','EXECUTE') AS account_failure_function_execute,
          role.rolcanlogin AS can_login, NOT role.rolinherit AS noinherit,
          role.rolsuper AS is_superuser, role.rolcreatedb AS can_create_db,
          role.rolcreaterole AS can_create_role, role.rolreplication AS can_replicate,
          role.rolbypassrls AS bypass_rls,
          has_schema_privilege(current_user,'public','CREATE') AS has_create_schema,
          pg_has_role(current_user,'infinyx_app','MEMBER') AS is_app_role,
          pg_has_role(current_user,'infinyx_session_revocation_executor','MEMBER') AS is_executor_member,
          EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member=role.oid OR m.roleid=role.oid) AS has_role_memberships,
          EXISTS (SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
                   WHERE n.nspname='public' AND c.relkind IN ('r','p') AND
                     (has_table_privilege(current_user,c.oid,'SELECT') OR has_table_privilege(current_user,c.oid,'INSERT')
                      OR has_table_privilege(current_user,c.oid,'UPDATE') OR has_table_privilege(current_user,c.oid,'DELETE')
                      OR has_table_privilege(current_user,c.oid,'TRUNCATE') OR has_table_privilege(current_user,c.oid,'REFERENCES')
                      OR has_table_privilege(current_user,c.oid,'TRIGGER'))) AS has_any_table_privileges,
          EXISTS (SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
                   WHERE n.nspname='public' AND c.relkind='S' AND
                     (has_sequence_privilege(current_user,c.oid,'USAGE') OR has_sequence_privilege(current_user,c.oid,'SELECT')
                      OR has_sequence_privilege(current_user,c.oid,'UPDATE'))) AS has_any_sequence_privileges,
          has_table_privilege(current_user,'public.identity_session_revocation_outbox','SELECT') AS identity_table_select,
          has_table_privilege(current_user,'public.identity_session_revocation_outbox','UPDATE') AS identity_table_update,
          has_column_privilege(current_user,'public.identity_session_revocation_outbox','outbox_id','SELECT') AS identity_outbox_id_select,
          has_column_privilege(current_user,'public.identity_session_revocation_outbox','user_id','SELECT') AS identity_user_id_select,
          has_column_privilege(current_user,'public.identity_session_revocation_outbox','requested_at','SELECT') AS identity_requested_at_select,
          has_column_privilege(current_user,'public.identity_session_revocation_outbox','attempts','SELECT') AS identity_attempts_select,
          has_column_privilege(current_user,'public.identity_session_revocation_outbox','completed_at','SELECT') AS identity_completed_at_select,
          has_column_privilege(current_user,'public.identity_session_revocation_outbox','attempts','UPDATE') AS identity_attempts_update,
          has_column_privilege(current_user,'public.identity_session_revocation_outbox','last_error_code','UPDATE') AS identity_last_error_update,
          has_column_privilege(current_user,'public.identity_session_revocation_outbox','completed_at','UPDATE') AS identity_completed_at_update,
          has_table_privilege(current_user,'public.user_account_session_revocation_outbox','SELECT') AS account_table_select,
          has_table_privilege(current_user,'public.user_account_session_revocation_outbox','UPDATE') AS account_table_update,
          has_column_privilege(current_user,'public.user_account_session_revocation_outbox','outbox_id','SELECT') AS account_outbox_id_select,
          has_column_privilege(current_user,'public.user_account_session_revocation_outbox','user_id','SELECT') AS account_user_id_select,
          has_column_privilege(current_user,'public.user_account_session_revocation_outbox','requested_at','SELECT') AS account_requested_at_select,
          has_column_privilege(current_user,'public.user_account_session_revocation_outbox','attempts','SELECT') AS account_attempts_select,
          has_column_privilege(current_user,'public.user_account_session_revocation_outbox','completed_at','SELECT') AS account_completed_at_select,
          has_column_privilege(current_user,'public.user_account_session_revocation_outbox','attempts','UPDATE') AS account_attempts_update,
          has_column_privilege(current_user,'public.user_account_session_revocation_outbox','last_error_code','UPDATE') AS account_last_error_update,
          has_column_privilege(current_user,'public.user_account_session_revocation_outbox','completed_at','UPDATE') AS account_completed_at_update,
          has_table_privilege(current_user,'public.web_sessions','SELECT') AS web_sessions_select,
          has_table_privilege(current_user,'public.web_sessions','UPDATE') AS web_sessions_update
         FROM pg_catalog.pg_roles role
        WHERE role.rolname=current_user`
      );
      const row = result.rows[0];
      if (!row || row.role_name !== "infinyx_session_revocation_worker" ||
          row.identity_function_available !== true || row.identity_function_execute !== true ||
          row.account_function_available !== true || row.account_function_execute !== true ||
          row.identity_failure_function_available !== true || row.identity_failure_function_execute !== true ||
          row.account_failure_function_available !== true || row.account_failure_function_execute !== true ||
          row.can_login !== true || row.noinherit !== true || row.is_superuser !== false ||
          row.can_create_db !== false || row.can_create_role !== false ||
          row.can_replicate !== false || row.bypass_rls !== false ||
          row.has_create_schema !== false || row.is_app_role !== false ||
          row.is_executor_member !== false || row.has_role_memberships !== false ||
          row.has_any_table_privileges !== false || row.has_any_sequence_privileges !== false ||
          row.identity_table_select !== false || row.identity_table_update !== false ||
          row.identity_outbox_id_select !== true || row.identity_user_id_select !== true ||
          row.identity_requested_at_select !== true || row.identity_attempts_select !== true ||
          row.identity_completed_at_select !== true || row.identity_attempts_update !== false || row.identity_last_error_update !== false ||
          row.identity_completed_at_update !== false ||
          row.account_table_select !== false || row.account_table_update !== false ||
          row.account_outbox_id_select !== true || row.account_user_id_select !== true ||
          row.account_requested_at_select !== true || row.account_attempts_select !== true ||
          row.account_completed_at_select !== true || row.account_attempts_update !== false || row.account_last_error_update !== false ||
          row.account_completed_at_update !== false ||
          row.web_sessions_select !== false || row.web_sessions_update !== false) {
        throw new Error("RINOVYX session revocation worker requires its dedicated non-superuser, non-RLS-bypass login and exact outbox-only grants.");
      }
    },
    start: async (_context: ModuleContext): Promise<void> => {
      stopped = false;
      await runBatch();
    },
    stop: async (_context: ModuleContext): Promise<void> => {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      await running;
    }
  });
}
