import type { TenantTransaction } from "../persistence/tenant-transaction.js";

/** Raised when a tenant attempts a new commercial operation during an active suspension. */
export class MerchantServiceSuspendedError extends Error {
  constructor() {
    super("RINOVYX merchant commercial operations are suspended.");
    this.name = "MerchantServiceSuspendedError";
  }
}

/**
 * Serialize new commercial operations against suspension start and reactivation.
 * Call inside the same tenant transaction as the protected write.
 */
export async function assertMerchantCommercialOperationsNotSuspended(
  tx: TenantTransaction,
  tenantId: string
): Promise<void> {
  await tx.query(
    "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
    ["rinovyx-service:" + tenantId]
  );
  const active = await tx.query<{ suspension_id: string }>(
    `SELECT suspension_id::text AS suspension_id
       FROM rinovyx_merchant_service_suspensions
      WHERE tenant_id = $1 AND lifted_at IS NULL
      LIMIT 1`,
    [tenantId]
  );
  if (active[0]) throw new MerchantServiceSuspendedError();
}

/** Backward-compatible name for existing growth-service call sites. */
export const assertMerchantGrowthServicesNotSuspended = assertMerchantCommercialOperationsNotSuspended;
