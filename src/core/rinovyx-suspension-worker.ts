import type { Pool } from "pg";

export interface RinovyxSuspensionSweepSummary {
  readonly checked_count: number;
  readonly suspended_count: number;
  readonly skipped_count: number;
  readonly failed_count: number;
  readonly checked_at: string;
}

/**
 * Execute one idempotent database-owned sweep.
 *
 * Scheduling is intentionally external to this function. A scheduler should
 * invoke the one-shot worker at a short fixed interval (recommended: 1 minute).
 * The database function owns cross-tenant RLS-safe processing and locking.
 */
export async function runRinovyxSuspensionSweep(
  pool: Pick<Pool, "query">
): Promise<RinovyxSuspensionSweepSummary> {
  const result = await pool.query<{ result: unknown }>(
    "SELECT public.process_rinovyx_due_suspensions() AS result"
  );
  const value = result.rows[0]?.result;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("RINOVYX suspension sweep returned an invalid result.");
  }

  const summary = value as Record<string, unknown>;
  const countFields = ["checked_count", "suspended_count", "skipped_count", "failed_count"] as const;
  for (const field of countFields) {
    if (!Number.isSafeInteger(summary[field]) || Number(summary[field]) < 0) {
      throw new Error("RINOVYX suspension sweep returned invalid counters.");
    }
  }
  if (typeof summary.checked_at !== "string" || Number.isNaN(Date.parse(summary.checked_at))) {
    throw new Error("RINOVYX suspension sweep returned an invalid timestamp.");
  }

  return Object.freeze({
    checked_count: Number(summary.checked_count),
    suspended_count: Number(summary.suspended_count),
    skipped_count: Number(summary.skipped_count),
    failed_count: Number(summary.failed_count),
    checked_at: summary.checked_at
  });
}
