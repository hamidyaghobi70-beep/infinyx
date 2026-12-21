import { randomUUID } from "node:crypto";
import {
  getTenantTransactionContext,
  type TenantTransaction
} from "../persistence/tenant-transaction.js";
import type { AuthenticatedPrincipal } from "./authenticated-principal.js";

export const RINOVYX_SELLER_ACTIVITY_ACTIONS = [
  "store.profile.updated",
  "storefront.configured",
  "storefront.published",
  "storefront.unpublished",
  "catalogue.product.created",
  "catalogue.product.updated",
  "catalogue.product.archived",
  "catalogue.product.restored",
  "order.created",
  "order.confirmed",
  "order.fulfilled"
] as const;

export type RinovyxSellerActivityAction =
  (typeof RINOVYX_SELLER_ACTIVITY_ACTIONS)[number];

export interface RinovyxSellerActivityEvidence {
  readonly activePanelDays: number;
  readonly lastActivityAt: string | null;
}

/**
 * Record only allowlisted, successful seller business actions. Call inside the
 * same authenticated tenant transaction as the business mutation; never for
 * page views, background jobs, public storefront traffic or failed requests.
 */
export async function recordRinovyxSellerActivity(
  transaction: TenantTransaction,
  principal: AuthenticatedPrincipal,
  action: RinovyxSellerActivityAction
): Promise<void> {
  const context = getTenantTransactionContext(transaction, principal);
  if (!(RINOVYX_SELLER_ACTIVITY_ACTIONS as readonly string[]).includes(action)) {
    throw new TypeError("Unsupported seller activity action.");
  }
  const rows = await transaction.query<{ event_id: string }>(
    `INSERT INTO public.rinovyx_seller_activity_events
       (event_id, tenant_id, actor_user_id, action_code)
     VALUES ($1::uuid, $2, $3::uuid, $4)
     RETURNING event_id`,
    [randomUUID(), context.tenantId, context.userId, action]
  );
  if (rows.length !== 1) throw new Error("Seller activity evidence was not recorded.");
}

/** Count distinct UTC dates; never use page views or mutable last_seen fields. */
export async function readRinovyxSellerActivityEvidence(
  transaction: TenantTransaction,
  principal: AuthenticatedPrincipal
): Promise<RinovyxSellerActivityEvidence> {
  const context = getTenantTransactionContext(transaction, principal);
  const rows = await transaction.query<{
    active_panel_days: number;
    last_activity_at: Date | string | null;
  }>(
    `SELECT count(DISTINCT (occurred_at AT TIME ZONE 'UTC')::date)::int AS active_panel_days,
            max(occurred_at) AS last_activity_at
       FROM public.rinovyx_seller_activity_events
      WHERE tenant_id = $1`,
    [context.tenantId]
  );
  const row = rows[0];
  if (!row || !Number.isSafeInteger(row.active_panel_days) || row.active_panel_days < 0) {
    throw new Error("Seller activity evidence is unavailable.");
  }
  return Object.freeze({
    activePanelDays: row.active_panel_days,
    lastActivityAt: row.last_activity_at === null
      ? null
      : new Date(row.last_activity_at).toISOString()
  });
}
