import type { Logger } from "pino";
import type { Pool } from "pg";
import type { CoreModule, ModuleContext } from "./contracts.js";

export interface RinovyxWalletReservationExpiryWorkerOptions {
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
 * Releases expired internal buyer-wallet reservations and expires their
 * incomplete fee-checkout aggregates and flags stale cash declarations for
 * finance reconciliation. Database functions use deterministic order-to-
 * checkout locking and idempotent transitions; only the isolated
 * rinovyx_financial_worker role can execute them.
 * This worker never contacts a bank, PSP, gateway or external wallet.
 */
export function createRinovyxWalletReservationExpiryWorkerModule(
  pool: Pick<Pool, "query">,
  logger: Pick<Logger, "info" | "error">,
  options: RinovyxWalletReservationExpiryWorkerOptions = {}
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
        const result = await pool.query<{
          reservations_processed: number;
          checkouts_expired: number;
          stale_cash_checkouts_flagged: number;
        }>(
          `SELECT
             public.rinovyx_release_expired_buyer_wallet_reservations($1::integer) AS reservations_processed,
             public.rinovyx_expire_buyer_fee_checkouts($1::integer) AS checkouts_expired,
             public.rinovyx_flag_stale_buyer_fee_cash_checkouts($1::integer) AS stale_cash_checkouts_flagged`,
          [batchSize]
        );
        const reservationsProcessed = result.rows[0]?.reservations_processed ?? 0;
        const checkoutsExpired = result.rows[0]?.checkouts_expired ?? 0;
        const staleCashCheckoutsFlagged = result.rows[0]?.stale_cash_checkouts_flagged ?? 0;
        if (reservationsProcessed > 0 || checkoutsExpired > 0 || staleCashCheckoutsFlagged > 0) {
          logger.info(
            { reservationsProcessed, checkoutsExpired, staleCashCheckoutsFlagged },
            "RINOVYX buyer wallet expiry and fee cash reconciliation batch processed"
          );
        }
      } catch (error) {
        logger.error({ err: error }, "RINOVYX wallet reservation expiry batch failed");
      } finally {
        running = undefined;
        schedule();
      }
    })();
    await running;
  };

  return Object.freeze({
    id: "rinovyx-wallet-reservation-expiry-worker",
    version: "1.0.0",
    dependencies: ["rinovyx-financial-worker-postgres-pool"],
    initialize: async (_context: ModuleContext): Promise<void> => {
      const result = await pool.query<{
        function_available: boolean;
        can_execute: boolean;
        fee_checkout_function_available: boolean;
        can_expire_fee_checkouts: boolean;
        cash_timeout_function_available: boolean;
        can_flag_stale_cash_checkouts: boolean;
        worker_member: boolean;
        is_login: boolean;
        is_superuser: boolean;
        bypass_rls: boolean;
        is_app_role: boolean;
      }>(
        `SELECT
           to_regprocedure('public.rinovyx_release_expired_buyer_wallet_reservations(integer)') IS NOT NULL AS function_available,
           has_function_privilege(current_user,'public.rinovyx_release_expired_buyer_wallet_reservations(integer)','EXECUTE') AS can_execute,
           to_regprocedure('public.rinovyx_expire_buyer_fee_checkouts(integer)') IS NOT NULL AS fee_checkout_function_available,
           has_function_privilege(current_user,'public.rinovyx_expire_buyer_fee_checkouts(integer)','EXECUTE') AS can_expire_fee_checkouts,
           to_regprocedure('public.rinovyx_flag_stale_buyer_fee_cash_checkouts(integer)') IS NOT NULL AS cash_timeout_function_available,
           has_function_privilege(current_user,'public.rinovyx_flag_stale_buyer_fee_cash_checkouts(integer)','EXECUTE') AS can_flag_stale_cash_checkouts,
           pg_has_role(current_user,'rinovyx_financial_worker','MEMBER') AS worker_member,
           role.rolcanlogin AS is_login,
           role.rolsuper AS is_superuser,
           role.rolbypassrls AS bypass_rls,
           pg_has_role(current_user,'infinyx_app','MEMBER') AS is_app_role
         FROM pg_catalog.pg_roles role
        WHERE role.rolname=current_user`
      );
      const readiness = result.rows[0];
      if (!readiness || readiness.function_available !== true || readiness.can_execute !== true ||
          readiness.fee_checkout_function_available !== true || readiness.can_expire_fee_checkouts !== true ||
          readiness.cash_timeout_function_available !== true || readiness.can_flag_stale_cash_checkouts !== true ||
          readiness.worker_member !== true || readiness.is_login !== true ||
          readiness.is_superuser !== false || readiness.bypass_rls !== false ||
          readiness.is_app_role !== false) {
        throw new Error("RINOVYX wallet reservation expiry requires a dedicated non-superuser financial-worker login.");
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
