import type { Pool } from "pg";

const REQUIRED_RINOVYX_TABLES = Object.freeze([
  "tenants",
  "tenant_memberships",
  "users",
  "user_account_security",
  "user_external_identities",
  "web_sessions",
  "web_login_transactions",
  "security_audit_events",
  "tenant_membership_audit_events",
  "tenant_invitation_audit_events",
  "api_rate_limit_counters",
  "products",
  "customers",
  "customer_follow_ups",
  "orders",
  "rinovyx_public_order_receipt_confirmations",
  "rinovyx_delivery_confirmation_workflows",
  "rinovyx_delivery_confirmation_events",
  "rinovyx_order_payment_receipts",
  "rinovyx_commission_suspension_outbox",
  "order_items",
  "marketing_campaigns",
  "rinovyx_growth_links",
  "rinovyx_growth_attribution_events",
  "rinovyx_store_commission_rate_rules",
  "rinovyx_commission_assessments",
  "rinovyx_daily_settlement_statements",
  "rinovyx_daily_settlement_items",
  "rinovyx_settlement_payment_submissions",
  "rinovyx_financial_ledger",
  "rinovyx_merchant_service_suspensions",
  "rinovyx_commission_disputes",
  "rinovyx_commission_adjustments",
  "rinovyx_daily_settlement_adjustment_allocations",
  "platform_staff_accounts",
  "platform_roles",
  "platform_role_permissions",
  "platform_staff_role_assignments",
  "rinovyx_ai_provider_budget_policy",
  "rinovyx_ai_provider_usage_reservations",
  "rinovyx_ai_provider_usage_events",
  "rinovyx_ai_provider_cost_observations",
  "rinovyx_agentic_engine_operations",
  "rinovyx_agentic_engine_operation_events",
  "rinovyx_agentic_engine_quota_policies",
  "rinovyx_agentic_engine_quota_usage",
  "rinovyx_agentic_api_keys",
  "rinovyx_agentic_api_key_events"
] as const);

export class RinovyxSchemaReadinessError extends Error {
  readonly missingTables: readonly string[];

  constructor(missingTables: readonly string[]) {
    super("Required RINOVYX PostgreSQL schema is incomplete: " + missingTables.join(", "));
    this.name = "RinovyxSchemaReadinessError";
    this.missingTables = Object.freeze([...missingTables]);
  }
}

/**
 * Fail before opening the HTTP listener when PostgreSQL is reachable but the
 * complete private-pilot identity, seller, marketing, settlement, suspension,
 * dispute, adjustment and platform-finance schema is not migrated.
 *
 * This checks table presence only. It does not prove grants, RLS policies,
 * schema equivalence, backup readiness or production data correctness.
 */
export async function assertRinovyxSchemaReady(
  pool: Pick<Pool, "query">
): Promise<void> {
  const result = await pool.query<{ table_name: string; present: boolean }>(
    `SELECT required.table_name,
            to_regclass(format('%I.%I', 'public', required.table_name)) IS NOT NULL AS present
       FROM unnest($1::text[]) AS required(table_name)
      ORDER BY required.table_name`,
    [[...REQUIRED_RINOVYX_TABLES]]
  );
  const missing = result.rows
    .filter(row => row.present !== true)
    .map(row => row.table_name);
  if (missing.length > 0) throw new RinovyxSchemaReadinessError(missing);
}
