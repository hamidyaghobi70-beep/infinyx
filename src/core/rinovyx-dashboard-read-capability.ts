import type { AuthenticatedPrincipal } from "./authenticated-principal.js";
import type { CoreModule } from "./contracts.js";
import type { TenantTransaction } from "../persistence/tenant-transaction.js";
import { getTenantTransactionContext } from "../persistence/tenant-transaction.js";

export interface RinovyxDashboardStore {
  readonly timezone: string;
  readonly currency_code: string | null;
  readonly currency_minor_unit_exponent: number | null;
}
export interface RinovyxDashboardCustomers {
  readonly active_leads: number;
  readonly active_customers: number;
  readonly new_records_30d: number;
}
export interface RinovyxDashboardProducts { readonly active_products: number; }
export interface RinovyxDashboardOrders {
  readonly draft_orders: number;
  readonly confirmed_orders: number;
  readonly fulfilled_orders: number;
  readonly cancelled_orders: number;
}
export interface RinovyxDashboardCurrencyTotal {
  readonly currency_code: string;
  readonly currency_minor_unit_exponent: number;
  readonly order_count: number;
  readonly total_minor_units: string;
}
export interface RinovyxDashboardFollowUps {
  readonly open_follow_ups: number;
  readonly overdue_follow_ups: number;
  readonly due_next_7_days: number;
}
export interface RinovyxDashboardRecentOrder {
  readonly order_id: string;
  readonly status: "draft" | "confirmed" | "fulfilled" | "cancelled";
  readonly currency_code: string;
  readonly currency_minor_unit_exponent: number;
  readonly total_minor_units: string;
  readonly created_at: Date | string;
}
export interface RinovyxDashboardDueFollowUp {
  readonly follow_up_id: string;
  readonly customer_id: string;
  readonly customer_name: string;
  readonly title: string;
  readonly due_at: Date | string;
}
export interface RinovyxDashboardLeadCohort {
  readonly leads_created_last_30_days: number;
  readonly converted_from_last_30_days: number;
}
export interface RinovyxDashboardCampaignFunnel {
  readonly campaign_id: string;
  readonly name: string;
  readonly channel: string;
  readonly lead_count: number;
  readonly converted_count: number;
  readonly conversion_rate_percent: number | string;
}
export interface RinovyxDashboardSnapshot {
  readonly store: RinovyxDashboardStore | null;
  readonly customers: RinovyxDashboardCustomers;
  readonly products: RinovyxDashboardProducts;
  readonly orders: RinovyxDashboardOrders;
  readonly currencyTotals: readonly RinovyxDashboardCurrencyTotal[];
  readonly followUps: RinovyxDashboardFollowUps;
  readonly recentOrders: readonly RinovyxDashboardRecentOrder[];
  readonly dueFollowUps: readonly RinovyxDashboardDueFollowUp[];
  readonly leadCohort: RinovyxDashboardLeadCohort;
  readonly campaignFunnel: readonly RinovyxDashboardCampaignFunnel[];
}
export interface RinovyxDashboardReadCapabilityPort {
  readSnapshot(transaction: TenantTransaction, principal: AuthenticatedPrincipal): Promise<RinovyxDashboardSnapshot>;
}
export class RinovyxDashboardReadCapabilityUnavailableError extends Error {
  constructor() {
    super("RINOVYX dashboard read capability is not running.");
    this.name = "RinovyxDashboardReadCapabilityUnavailableError";
  }
}

function verifiedTenant(transaction: TenantTransaction, principal: AuthenticatedPrincipal): string {
  return getTenantTransactionContext(transaction, principal).tenantId;
}

export function createRinovyxDashboardReadCapability(): {
  readonly module: CoreModule;
  readonly port: RinovyxDashboardReadCapabilityPort;
} {
  let active = false;
  const assertActive = () => {
    if (!active) throw new RinovyxDashboardReadCapabilityUnavailableError();
  };
  const portImplementation: RinovyxDashboardReadCapabilityPort = {
    async readSnapshot(transaction, principal) {
      assertActive();
      const tenantId = verifiedTenant(transaction, principal);
      const [
        storeRows, customerRows, productRows, orderRows, currencyRows,
        followUpRows, recentOrderRows, dueRows, leadCohortRows, campaignFunnelRows
      ] = await Promise.all([
        transaction.query<RinovyxDashboardStore>(
          "SELECT timezone, currency_code, currency_minor_unit_exponent FROM tenants WHERE id = $1",
          [tenantId]
        ),
        transaction.query<RinovyxDashboardCustomers>(
          `SELECT
             count(*) FILTER (WHERE record_type = 'lead')::int AS active_leads,
             count(*) FILTER (WHERE record_type = 'customer')::int AS active_customers,
             count(*) FILTER (WHERE created_at >= now() - interval '30 days')::int AS new_records_30d
           FROM customers WHERE tenant_id = $1 AND archived_at IS NULL`,
          [tenantId]
        ),
        transaction.query<RinovyxDashboardProducts>(
          "SELECT count(*)::int AS active_products FROM products WHERE tenant_id = $1 AND archived_at IS NULL",
          [tenantId]
        ),
        transaction.query<RinovyxDashboardOrders>(
          `SELECT
             count(*) FILTER (WHERE status = 'draft')::int AS draft_orders,
             count(*) FILTER (WHERE status = 'confirmed')::int AS confirmed_orders,
             count(*) FILTER (WHERE status = 'fulfilled')::int AS fulfilled_orders,
             count(*) FILTER (WHERE status = 'cancelled')::int AS cancelled_orders
           FROM orders WHERE tenant_id = $1`,
          [tenantId]
        ),
        transaction.query<RinovyxDashboardCurrencyTotal>(
          `SELECT currency_code, currency_minor_unit_exponent,
                  count(*)::int AS order_count,
                  sum(total_minor_units::numeric)::text AS total_minor_units
             FROM orders
            WHERE tenant_id = $1 AND status IN ('confirmed', 'fulfilled')
            GROUP BY currency_code, currency_minor_unit_exponent
            ORDER BY currency_code`,
          [tenantId]
        ),
        transaction.query<RinovyxDashboardFollowUps>(
          `SELECT
             count(*)::int AS open_follow_ups,
             count(*) FILTER (WHERE due_at < now())::int AS overdue_follow_ups,
             count(*) FILTER (WHERE due_at >= now() AND due_at < now() + interval '7 days')::int AS due_next_7_days
           FROM customer_follow_ups WHERE tenant_id = $1 AND status = 'open'`,
          [tenantId]
        ),
        transaction.query<RinovyxDashboardRecentOrder>(
          `SELECT order_id::text AS order_id, status, currency_code, currency_minor_unit_exponent,
                  total_minor_units::text AS total_minor_units, created_at
             FROM orders WHERE tenant_id = $1
            ORDER BY created_at DESC, order_id DESC LIMIT 8`,
          [tenantId]
        ),
        transaction.query<RinovyxDashboardDueFollowUp>(
          `SELECT f.follow_up_id::text AS follow_up_id, f.customer_id::text AS customer_id,
                  c.name AS customer_name, f.title, f.due_at
             FROM customer_follow_ups f
             JOIN customers c ON c.tenant_id = f.tenant_id AND c.customer_id = f.customer_id
            WHERE f.tenant_id = $1 AND f.status = 'open'
            ORDER BY f.due_at ASC, f.follow_up_id ASC LIMIT 8`,
          [tenantId]
        ),
        transaction.query<RinovyxDashboardLeadCohort>(
          `SELECT
             count(*) FILTER (WHERE created_at >= now() - interval '30 days'
               AND (record_type = 'lead' OR converted_at IS NOT NULL))::int AS leads_created_last_30_days,
             count(*) FILTER (WHERE created_at >= now() - interval '30 days'
               AND converted_at IS NOT NULL)::int AS converted_from_last_30_days
           FROM customers
          WHERE tenant_id = $1 AND archived_at IS NULL`,
          [tenantId]
        ),
        transaction.query<RinovyxDashboardCampaignFunnel>(
          `SELECT mc.campaign_id::text AS campaign_id, mc.name, mc.channel,
                  count(c.customer_id) FILTER (
                    WHERE c.record_type = 'lead' OR c.converted_at IS NOT NULL
                  )::int AS lead_count,
                  count(c.customer_id) FILTER (WHERE c.converted_at IS NOT NULL)::int AS converted_count,
                  CASE WHEN count(c.customer_id) FILTER (
                    WHERE c.record_type = 'lead' OR c.converted_at IS NOT NULL
                  ) = 0 THEN 0
                  ELSE round(
                    100.0 * count(c.customer_id) FILTER (WHERE c.converted_at IS NOT NULL) /
                    count(c.customer_id) FILTER (
                      WHERE c.record_type = 'lead' OR c.converted_at IS NOT NULL
                    ), 1
                  )::numeric END AS conversion_rate_percent
             FROM marketing_campaigns mc
             LEFT JOIN customers c
               ON c.tenant_id = mc.tenant_id AND c.campaign_id = mc.campaign_id
              AND c.archived_at IS NULL
            WHERE mc.tenant_id = $1
            GROUP BY mc.campaign_id, mc.name, mc.channel, mc.created_at
            ORDER BY mc.created_at DESC, mc.campaign_id DESC
            LIMIT 20`,
          [tenantId]
        )
      ]);
      return {
        store: storeRows[0] ?? null,
        customers: customerRows[0] ?? { active_leads: 0, active_customers: 0, new_records_30d: 0 },
        products: productRows[0] ?? { active_products: 0 },
        orders: orderRows[0] ?? { draft_orders: 0, confirmed_orders: 0, fulfilled_orders: 0, cancelled_orders: 0 },
        currencyTotals: currencyRows,
        followUps: followUpRows[0] ?? { open_follow_ups: 0, overdue_follow_ups: 0, due_next_7_days: 0 },
        recentOrders: recentOrderRows,
        dueFollowUps: dueRows,
        leadCohort: leadCohortRows[0] ?? { leads_created_last_30_days: 0, converted_from_last_30_days: 0 },
        campaignFunnel: campaignFunnelRows
      };
    }
  };
  const port = Object.freeze(portImplementation);
  const module: CoreModule = Object.freeze({
    id: "rinovyx-dashboard-read-operations",
    version: "1.0.0",
    start: async () => { active = true; },
    stop: async () => { active = false; }
  });
  return Object.freeze({ module, port });
}
