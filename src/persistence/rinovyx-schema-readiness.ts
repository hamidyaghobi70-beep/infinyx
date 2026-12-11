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
  "rinovyx_product_images",
  "customers",
  "customer_follow_ups",
  "orders",
  "order_items",
  "marketing_campaigns",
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
  "platform_finance_mfa_signing_keys",
  "platform_finance_mfa_assertion_uses",
  "rinovyx_meta_oauth_transactions",
  "rinovyx_meta_provider_connections"
] as const);

const REQUIRED_RINOVYX_FUNCTIONS = Object.freeze([
  "public.rinovyx_transition_product_image_scan(text,uuid,character varying)",
  "public.rinovyx_buyer_checkout_status(bytea)",
  "public.rinovyx_buyer_record_clean_receipt(bytea,uuid,character varying,character,character varying,bigint,uuid)",
  "public.platform_check_permission(uuid,text)",
  "public.platform_record_authorization_denial(uuid,text,text)",
  "public.platform_finance_mfa_signature_matches(bytea,bytea)",
  "public.platform_finance_mfa_verify_assertion(text,text,uuid,text,text,uuid)",
  "public.platform_verify_payment(uuid,uuid,text,text)",
  "public.platform_reject_payment(uuid,uuid,text,text,text)",
  "public.platform_list_payment_submissions(uuid,text,text)",
  "public.platform_get_payment_submission(uuid,uuid,text,text)",
  "public.platform_list_settlements(uuid,text,text)",
  "public.platform_list_seller_payment_instructions(uuid,text,text)",
  "public.platform_review_seller_payment_instruction(uuid,uuid,text,text,text,text)",
  "public.platform_list_buyer_payment_receipts(uuid,text,text)",
  "public.platform_get_buyer_receipt_content_ref(uuid,uuid,text,text)",
  "public.platform_review_buyer_payment_receipt(uuid,uuid,text,text,uuid,text,text)"
] as const);

const REQUIRED_RINOVYX_ROLES = Object.freeze([
  "infinyx_rinovyx_media_executor",
  "infinyx_rinovyx_buyer_executor",
  "infinyx_platform_finance_executor",
  "infinyx_platform_finance_api"
] as const);

export class RinovyxSchemaReadinessError extends Error {
  readonly missingTables: readonly string[];
  readonly missingFunctions: readonly string[];
  readonly missingRoles: readonly string[];

  constructor(
    missingTables: readonly string[],
    missingFunctions: readonly string[] = [],
    missingRoles: readonly string[] = []
  ) {
    const missing = [
      ...missingTables,
      ...missingFunctions.map(name => "function:" + name),
      ...missingRoles.map(name => "role:" + name)
    ];
    super("Required RINOVYX PostgreSQL schema is incomplete: " + missing.join(", "));
    this.name = "RinovyxSchemaReadinessError";
    this.missingTables = Object.freeze([...missingTables]);
    this.missingFunctions = Object.freeze([...missingFunctions]);
    this.missingRoles = Object.freeze([...missingRoles]);
  }
}

/**
 * Fail before opening the HTTP listener when PostgreSQL is reachable but the
 * required RINOVYX tables, private-media functions and restricted executor
 * roles have not all been migrated. This does not prove grants, RLS policies,
 * backup readiness or production data correctness.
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

  const roles = await pool.query<{ role_name: string; present: boolean }>(
    `SELECT required.role_name,
            EXISTS (SELECT 1 FROM pg_catalog.pg_roles role WHERE role.rolname = required.role_name) AS present
       FROM unnest($1::text[]) AS required(role_name)
      ORDER BY required.role_name`,
    [[...REQUIRED_RINOVYX_ROLES]]
  );
  const missingRoles = roles.rows
    .filter(row => row.present !== true)
    .map(row => row.role_name);

  if (missingTables.length || missingFunctions.length || missingRoles.length) {
    throw new RinovyxSchemaReadinessError(missingTables, missingFunctions, missingRoles);
  }
}
