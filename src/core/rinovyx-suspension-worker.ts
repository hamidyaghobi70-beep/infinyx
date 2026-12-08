import type { Pool } from "pg";

export interface RinovyxSuspensionSweepSummary {
  readonly checked_count: number;
  readonly suspended_count: number;
  readonly extended_count: number;
  readonly skipped_count: number;
  readonly failed_count: number;
  readonly checked_at: string;
}

/**
 * Execute one idempotent sweep using one database transaction per tenant.
 * Scheduling is external; the one-shot worker should run every minute.
 */
export async function runRinovyxSuspensionSweep(
  pool: Pick<Pool, "query">
): Promise<RinovyxSuspensionSweepSummary> {
  const candidates = await pool.query<{ tenant_id: string }>(
    "SELECT tenant_id FROM public.list_rinovyx_suspension_tenant_ids()"
  );
  const tenantIds = [...new Set(candidates.rows.map(row => row.tenant_id))];
  let suspended_count = 0;
  let extended_count = 0;
  let skipped_count = 0;
  let failed_count = 0;

  for (const tenantId of tenantIds) {
    const hasControlCharacter = typeof tenantId === "string" &&
      [...tenantId].some(character => {
        const code = character.charCodeAt(0);
        return code <= 0x1f || (code >= 0x7f && code <= 0x9f);
      });
    if (typeof tenantId !== "string" || tenantId.length < 1 || tenantId.length > 256 ||
        hasControlCharacter) {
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
    checked_count: tenantIds.length,
    suspended_count,
    extended_count,
    skipped_count,
    failed_count,
    checked_at: new Date().toISOString()
  });
}
