import type { Logger } from "pino";
import type { Pool } from "pg";
import type { CoreModule, ModuleContext } from "./contracts.js";

export interface RinovyxFinancialSettlementWorkerOptions {
  readonly intervalMs?: number;
  readonly batchSize?: number;
}

const DEFAULT_INTERVAL_MS = 30_000;
const DEFAULT_BATCH_SIZE = 100;

function boundedInteger(value: number | undefined, fallback: number, min: number, max: number, name: string): number {
  const resolved = value ?? fallback;
  if (!Number.isSafeInteger(resolved) || resolved < min || resolved > max) {
    throw new TypeError(`${name} must be an integer between ${min} and ${max}.`);
  }
  return resolved;
}

/**
 * Isolated recovery worker for already-terminal delivery workflows whose
 * commission settlement was not posted. It must use a dedicated login role
 * that is a member of rinovyx_financial_worker, never the ordinary app role.
 */
export function createRinovyxFinancialSettlementWorkerModule(
  pool: Pick<Pool, "query">,
  logger: Pick<Logger, "info" | "error">,
  options: RinovyxFinancialSettlementWorkerOptions = {}
): CoreModule {
  const intervalMs = boundedInteger(options.intervalMs, DEFAULT_INTERVAL_MS, 1_000, 300_000, "intervalMs");
  const batchSize = boundedInteger(options.batchSize, DEFAULT_BATCH_SIZE, 1, 500, "batchSize");
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | undefined;
  let stopped = true;

  const schedule = (): void => {
    if (stopped) return;
    timer = setTimeout(() => { void runBatch(); }, intervalMs);
    timer.unref?.();
  };

  const runBatch = async (): Promise<void> => {
    if (stopped || running) return running;
    running = (async () => {
      try {
        const result = await pool.query<{ processed: number }>(
          "SELECT public.rinovyx_process_pending_commission_settlements($1::integer) AS processed",
          [batchSize]
        );
        const processed = result.rows[0]?.processed ?? 0;
        if (processed > 0) {
          logger.info({ processed }, "RINOVYX pending commission settlements recovered");
        }
      } catch (error) {
        logger.error({ err: error }, "RINOVYX financial settlement recovery batch failed");
      } finally {
        running = undefined;
        schedule();
      }
    })();
    await running;
  };

  return Object.freeze({
    id: "rinovyx-financial-settlement-worker",
    version: "1.0.0",
    dependencies: ["rinovyx-postgres-pool", "rinovyx-financial-worker-postgres-pool"],
    initialize: async (_context: ModuleContext): Promise<void> => {
      const result = await pool.query<{
        available: boolean;
        can_execute: boolean;
        worker_member: boolean;
        is_login: boolean;
        is_superuser: boolean;
        bypass_rls: boolean;
        is_app_role: boolean;
      }>(
        `SELECT
           to_regprocedure('public.rinovyx_process_pending_commission_settlements(integer)') IS NOT NULL AS available,
           has_function_privilege(current_user,
             'public.rinovyx_process_pending_commission_settlements(integer)', 'EXECUTE') AS can_execute,
           pg_has_role(current_user, 'rinovyx_financial_worker', 'MEMBER') AS worker_member,
           role.rolcanlogin AS is_login,
           role.rolsuper AS is_superuser,
           role.rolbypassrls AS bypass_rls,
           current_user = 'infinyx_app' AS is_app_role
         FROM pg_catalog.pg_roles role
        WHERE role.rolname = current_user`
      );
      const row = result.rows[0];
      if (!row?.available) {
        throw new Error("RINOVYX financial settlement recovery migration is not installed.");
      }
      if (!row.can_execute || !row.worker_member || !row.is_login ||
          row.is_superuser || row.bypass_rls || row.is_app_role) {
        throw new Error("RINOVYX financial worker database identity is not isolated or authorized.");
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
