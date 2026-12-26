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
  "order_items",
  "rinovyx_deposit_order_snapshots",
  "rinovyx_deposit_ledger_events",
  "rinovyx_buyer_wallets",
  "rinovyx_buyer_wallet_ledger_entries",
  "rinovyx_buyer_wallet_reservations",
  "rinovyx_buyer_wallet_reservation_events",
  "rinovyx_platform_wallet_accounts",
  "rinovyx_platform_wallet_journal_batches",
  "rinovyx_platform_wallet_journal_lines",
  "rinovyx_buyer_order_account_links",
  "rinovyx_buyer_wallet_credit_approvals",
  "rinovyx_buyer_wallet_remedy_elections",
  "rinovyx_buyer_saved_products",
  "rinovyx_buyer_saved_sellers",
  "rinovyx_buyer_growth_preferences",
  "rinovyx_buyer_interest_categories",
  "rinovyx_buyer_saved_searches",
  "marketing_campaigns",
  "rinovyx_growth_links",
  "rinovyx_growth_attribution_events",
  "platform_staff_accounts",
  "platform_roles",
  "platform_role_permissions",
  "platform_staff_role_assignments",
  "rinovyx_seller_identity_verifications",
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

const REQUIRED_RINOVYX_FUNCTIONS = Object.freeze([
  "public.rinovyx_get_buyer_wallet_summary()",
  "public.rinovyx_list_buyer_wallet_entries(integer)",
  "public.rinovyx_list_buyer_wallet_credit_offers()",
  "public.rinovyx_get_buyer_fee_checkout_quote(uuid)",
  "public.rinovyx_claim_public_order_for_buyer(uuid,bytea)",
  "public.rinovyx_list_buyer_saved_items(integer)",
  "public.rinovyx_save_buyer_product(uuid)",
  "public.rinovyx_unsave_buyer_product(uuid)",
  "public.rinovyx_save_buyer_seller(text)",
  "public.rinovyx_unsave_buyer_seller(text)",
  "public.rinovyx_release_expired_buyer_wallet_reservations(integer)",
  "public.rinovyx_get_buyer_growth_preferences()",
  "public.rinovyx_set_buyer_growth_preferences(boolean,text[])",
  "public.rinovyx_list_buyer_saved_searches(integer)",
  "public.rinovyx_save_buyer_search(text,text)",
  "public.rinovyx_delete_buyer_saved_search(uuid)"
] as const);

export class RinovyxSchemaReadinessError extends Error {
  readonly missingTables: readonly string[];
  readonly missingFunctions: readonly string[];

  constructor(missingTables: readonly string[], missingFunctions: readonly string[] = []) {
    const details = [
      ...(missingTables.length ? ["tables: " + missingTables.join(", ")] : []),
      ...(missingFunctions.length ? ["functions: " + missingFunctions.join(", ")] : [])
    ];
    super("Required RINOVYX PostgreSQL schema is incomplete: " + details.join("; "));
    this.name = "RinovyxSchemaReadinessError";
    this.missingTables = Object.freeze([...missingTables]);
    this.missingFunctions = Object.freeze([...missingFunctions]);
  }
}

/**
 * Fail before opening the HTTP listener when PostgreSQL is reachable but the
 * complete private-pilot identity, seller, buyer wallet, marketplace and
 * platform-finance schema is not migrated.
 *
 * This checks required object presence only. It does not prove grants, RLS
 * policies, schema equivalence, backup readiness or production data correctness.
 */
export async function assertRinovyxSchemaReady(
  pool: Pick<Pool, "query">
): Promise<void> {
  const tables = await pool.query<{ table_name: string; present: boolean }>(
    `SELECT required.table_name,
            to_regclass(format('%I.%I', 'public', required.table_name)) IS NOT NULL AS present
       FROM unnest($1::text[]) AS required(table_name)
      ORDER BY required.table_name`,
    [[...REQUIRED_RINOVYX_TABLES]]
  );
  const missingTables = tables.rows
    .filter(row => row.present !== true)
    .map(row => row.table_name);

  const functions = await pool.query<{ function_signature: string; present: boolean }>(
    `SELECT required.function_signature,
            to_regprocedure(required.function_signature) IS NOT NULL AS present
       FROM unnest($1::text[]) AS required(function_signature)
      ORDER BY required.function_signature`,
    [[...REQUIRED_RINOVYX_FUNCTIONS]]
  );
  const missingFunctions = functions.rows
    .filter(row => row.present !== true)
    .map(row => row.function_signature);

  if (missingTables.length > 0 || missingFunctions.length > 0) {
    throw new RinovyxSchemaReadinessError(missingTables, missingFunctions);
  }
}
