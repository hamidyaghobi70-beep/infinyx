import type { Pool } from "pg";

export interface RinovyxSuspensionSweepSummary {
  readonly settlement_jobs_checked_count: number;
  readonly settlement_statements_closed_count: number;
  readonly settlement_jobs_failed_count: number;
  readonly suspension_tenants_checked_count: number;
  /** Backward-compatible alias for suspension_tenants_checked_count. */
  readonly checked_count: number;
  readonly suspended_count: number;
  readonly extended_count: number;
  readonly skipped_count: number;
  readonly failed_count: number;
  readonly checked_at: string;
}

interface SettlementJob {
  readonly tenant_id: string;
  readonly settlement_date: string;
}

function validTenantId(tenantId: unknown): tenantId is string {
  if (typeof tenantId !== "string" || tenantId.length < 1 || tenantId.length > 256) return false;
  return ![...tenantId].some(character => {
    const code = character.charCodeAt(0);
    return code <= 0x1f || (code >= 0x7f && code <= 0x9f);
  });
}

/**
 * Close every due Tehran calendar-day statement first, then evaluate overdue
 * balances for suspension. Each database function call is one atomic
 * tenant/date transaction; failures are isolated and retried next run.
 */
export async function runRinovyxSuspensionSweep(
  pool: Pick<Pool, "query">
): Promise<RinovyxSuspensionSweepSummary> {
  const jobs = await pool.query<SettlementJob>(
    "SELECT tenant_id, settlement_date::text AS settlement_date " +
    "FROM public.list_rinovyx_due_settlement_jobs()"
  );
  let settlement_statements_closed_count = 0;
  let settlement_jobs_failed_count = 0;

  for (const job of jobs.rows) {
    if (!validTenantId(job.tenant_id) ||
        typeof job.settlement_date !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/u.test(job.settlement_date)) {
      settlement_jobs_failed_count += 1;
      continue;
    }
    try {
      const result = await pool.query<{ result: unknown }>(
        "SELECT public.process_rinovyx_due_settlement($1, $2::date) AS result",
        [job.tenant_id, job.settlement_date]
      );
      const value = result.rows[0]?.result;
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        settlement_jobs_failed_count += 1;
        continue;
      }
      const closedCount = (value as Record<string, unknown>).closed_count;
      const kind = (value as Record<string, unknown>).kind;
      if (kind !== "closed" && kind !== "skipped" && kind !== "not_due") {
        settlement_jobs_failed_count += 1;
        continue;
      }
      if (typeof closedCount === "number" && Number.isSafeInteger(closedCount) && closedCount >= 0) {
        settlement_statements_closed_count += closedCount;
      } else {
        settlement_jobs_failed_count += 1;
      }
    } catch {
      settlement_jobs_failed_count += 1;
    }
  }

  // The candidate function also blocks a tenant if any past payable assessment
  // still lacks its closed statement, preventing partial-close suspension.
  const candidates = await pool.query<{ tenant_id: string }>(
    "SELECT tenant_id FROM public.list_rinovyx_suspension_tenant_ids()"
  );
  const tenantIds = [...new Set(candidates.rows.map(row => row.tenant_id))];
  let suspended_count = 0;
  let extended_count = 0;
  let skipped_count = 0;
  let failed_count = 0;

  for (const tenantId of tenantIds) {
    if (!validTenantId(tenantId)) {
      failed_count += 1;
      continue;
    }
    try {
      const result = await pool.query<{ result: unknown }>(
        "SELECT public.process_rinovyx_due_suspension($1) AS result",
        [tenantId]
      );
      const value = result.rows[0]?.result;
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        failed_count += 1;
        continue;
      }
      const kind = (value as Record<string, unknown>).kind;
      if (kind === "suspended") suspended_count += 1;
      else if (kind === "extended") extended_count += 1;
      else if (kind === "skipped") skipped_count += 1;
      else failed_count += 1;
    } catch {
      // One tenant's failed transaction must not prevent other tenants from
      // being processed. The next scheduled sweep retries the failed tenant.
      failed_count += 1;
    }
  }

  return Object.freeze({
    settlement_jobs_checked_count: jobs.rows.length,
    settlement_statements_closed_count,
    settlement_jobs_failed_count,
    suspension_tenants_checked_count: tenantIds.length,
    checked_count: tenantIds.length,
    suspended_count,
    extended_count,
    skipped_count,
    failed_count: failed_count + settlement_jobs_failed_count,
    checked_at: new Date().toISOString()
  });
}
