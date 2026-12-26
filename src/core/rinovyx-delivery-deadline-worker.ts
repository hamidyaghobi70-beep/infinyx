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
        response_available: boolean; response_can_execute: boolean;
      }>(
        `SELECT
           to_regprocedure('public.rinovyx_auto_confirm_expired_delivery_windows(integer)') IS NOT NULL AS response_available,
           has_function_privilege(
             current_user,
             'public.rinovyx_auto_confirm_expired_delivery_windows(integer)',
             'EXECUTE'
           ) AS response_can_execute`
      );
      if (result.rows[0]?.response_available !== true) {
        throw new Error("RINOVYX buyer response deadline migration is not installed.");
      }
      if (result.rows[0]?.response_can_execute !== true) {
        throw new Error("RINOVYX buyer response deadline function is not executable by the database role.");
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
