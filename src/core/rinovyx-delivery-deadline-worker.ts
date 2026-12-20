import type { Logger } from "pino";
import type { Pool } from "pg";
import type { CoreModule, ModuleContext } from "./contracts.js";

export interface RinovyxDeliveryDeadlineWorkerOptions {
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
 * Lifecycle-managed database deadline worker. Multiple app replicas are safe:
 * the SQL worker claims orders with FOR UPDATE SKIP LOCKED and is idempotent.
 */
export function createRinovyxDeliveryDeadlineWorkerModule(
  pool: Pick<Pool, "query">,
  logger: Pick<Logger, "info" | "error">,
  options: RinovyxDeliveryDeadlineWorkerOptions = {}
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
          "SELECT public.rinovyx_auto_confirm_expired_delivery_windows($1::integer) AS processed",
          [batchSize]
        );
        const processed = result.rows[0]?.processed ?? 0;
        if (processed > 0) {
          logger.info({ processed }, "RINOVYX delivery response deadlines auto-confirmed");
        }

        // Re-run eligible accounting settlements on every worker cycle. The
        // workflow transition trigger posts immediately; this durable scan is
        // the recovery path for transiently blocked or interrupted work.
        const settlementResult = await pool.query<{ processed: number }>(
          "SELECT public.rinovyx_process_pending_commission_settlements($1::integer) AS processed",
          [batchSize]
        );
        const settlements = settlementResult.rows[0]?.processed ?? 0;
        if (settlements > 0) {
          logger.info({ settlements }, "RINOVYX automated commission settlements posted");
        }
      } catch (error) {
        logger.error({ err: error }, "RINOVYX delivery deadline worker batch failed");
      } finally {
        running = undefined;
        schedule();
      }
    })();
    await running;
  };

  return Object.freeze({
    id: "rinovyx-delivery-deadline-worker",
    version: "1.0.0",
    dependencies: ["rinovyx-postgres-pool"],
    initialize: async (_context: ModuleContext): Promise<void> => {
      const result = await pool.query<{
        available: boolean;
        can_execute: boolean;
        settlement_available: boolean;
        settlement_can_execute: boolean;
      }>(
        `SELECT
           to_regprocedure('public.rinovyx_auto_confirm_expired_delivery_windows(integer)') IS NOT NULL AS available,
           has_function_privilege(
             current_user,
             'public.rinovyx_auto_confirm_expired_delivery_windows(integer)',
             'EXECUTE'
           ) AS can_execute,
           to_regprocedure('public.rinovyx_process_pending_commission_settlements(integer)') IS NOT NULL AS settlement_available,
           has_function_privilege(
             current_user,
             'public.rinovyx_process_pending_commission_settlements(integer)',
             'EXECUTE'
           ) AS settlement_can_execute`
      );
      if (result.rows[0]?.available !== true) {
        throw new Error("RINOVYX delivery deadline worker migration is not installed.");
      }
      if (result.rows[0]?.can_execute !== true) {
        throw new Error("RINOVYX delivery deadline worker function is not executable by the database role.");
      }
      if (result.rows[0]?.settlement_available !== true || result.rows[0]?.settlement_can_execute !== true) {
        throw new Error("RINOVYX automated accounting settlement function is unavailable to the database role.");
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
