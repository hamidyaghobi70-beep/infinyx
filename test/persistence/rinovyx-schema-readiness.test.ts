import { describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import {
  assertRinovyxSchemaReady,
  RinovyxSchemaReadinessError
} from "../../src/persistence/rinovyx-schema-readiness.js";

const requiredTables = [
  "tenants", "tenant_memberships", "users", "user_account_security",
  "user_external_identities", "web_sessions", "web_login_transactions",
  "security_audit_events", "tenant_membership_audit_events",
  "tenant_invitation_audit_events", "api_rate_limit_counters", "products",
  "customers", "customer_follow_ups", "orders",
  "rinovyx_public_order_receipt_confirmations",
  "rinovyx_delivery_confirmation_workflows", "rinovyx_delivery_confirmation_events",
  "rinovyx_order_payment_receipts", "order_items", "rinovyx_deposit_order_snapshots",
  "rinovyx_deposit_ledger_events", "rinovyx_buyer_wallets",
  "rinovyx_buyer_wallet_ledger_entries", "rinovyx_buyer_wallet_reservations",
  "rinovyx_buyer_wallet_reservation_events", "rinovyx_platform_wallet_accounts",
  "rinovyx_platform_wallet_journal_batches", "rinovyx_platform_wallet_journal_lines",
  "rinovyx_buyer_order_account_links", "rinovyx_buyer_wallet_credit_approvals",
  "rinovyx_buyer_wallet_remedy_elections", "rinovyx_buyer_saved_products",
  "rinovyx_buyer_saved_sellers", "rinovyx_buyer_growth_preferences",
  "rinovyx_buyer_interest_categories", "rinovyx_buyer_saved_searches", "marketing_campaigns", "rinovyx_growth_links",
  "rinovyx_growth_attribution_events", "platform_staff_accounts", "platform_roles",
  "platform_role_permissions", "platform_staff_role_assignments",
  "rinovyx_seller_identity_verifications", "rinovyx_ai_provider_budget_policy",
  "rinovyx_ai_provider_usage_reservations", "rinovyx_ai_provider_usage_events",
  "rinovyx_ai_provider_cost_observations", "rinovyx_agentic_engine_operations",
  "rinovyx_agentic_engine_operation_events", "rinovyx_agentic_engine_quota_policies",
  "rinovyx_agentic_engine_quota_usage", "rinovyx_agentic_api_keys",
  "rinovyx_agentic_api_key_events"
];
const requiredFunctions = [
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
  "public.rinovyx_get_buyer_growth_preferences()",
  "public.rinovyx_set_buyer_growth_preferences(boolean,text[])",
  "public.rinovyx_list_buyer_saved_searches(integer)",
  "public.rinovyx_save_buyer_search(text,text)",
  "public.rinovyx_delete_buyer_saved_search(uuid)"
];

function fakePool(
  missingTables: readonly string[] = [],
  missingFunctions: readonly string[] = []
): Pick<Pool, "query"> {
  return {
    query: vi.fn(async (sql: string, values?: unknown[]) => {
      const names = values?.[0] as string[];
      const missing = sql.includes("to_regprocedure") ? missingFunctions : missingTables;
      const key = sql.includes("to_regprocedure") ? "function_signature" : "table_name";
      return {
        rows: [...names].sort().map(name => ({ [key]: name, present: !missing.includes(name) })),
        rowCount: names.length
      };
    })
  } as unknown as Pick<Pool, "query">;
}

describe("RINOVYX PostgreSQL schema readiness", () => {
  it("accepts a database with the full private-pilot table and function inventory", async () => {
    await expect(assertRinovyxSchemaReady(fakePool())).resolves.toBeUndefined();
  });

  it("fails closed and identifies missing required tables before the listener starts", async () => {
    await expect(assertRinovyxSchemaReady(fakePool([
      "web_sessions", "rinovyx_buyer_wallet_reservations"
    ]))).rejects.toMatchObject({
      name: "RinovyxSchemaReadinessError",
      missingTables: ["rinovyx_buyer_wallet_reservations", "web_sessions"],
      missingFunctions: []
    });
  });

  it("fails closed when a required buyer wallet or saved-item function is missing", async () => {
    await expect(assertRinovyxSchemaReady(fakePool([], [
      "public.rinovyx_list_buyer_saved_items(integer)",
      "public.rinovyx_get_buyer_wallet_summary()"
    ]))).rejects.toMatchObject({
      name: "RinovyxSchemaReadinessError",
      missingTables: [],
      missingFunctions: [
        "public.rinovyx_get_buyer_wallet_summary()",
        "public.rinovyx_list_buyer_saved_items(integer)"
      ]
    });
  });

  it("uses parameterized table and function inventories rather than interpolating identifiers", async () => {
    const pool = fakePool();
    await assertRinovyxSchemaReady(pool);
    const query = vi.mocked(pool.query);
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[0]?.[0]).toContain("to_regclass");
    expect(query.mock.calls[1]?.[0]).toContain("to_regprocedure");
    const tables = query.mock.calls[0]?.[1]?.[0] as string[];
    const functions = query.mock.calls[1]?.[1]?.[0] as string[];
    expect(tables).toContain("rinovyx_buyer_wallets");
    expect(tables).toContain("rinovyx_buyer_saved_products");
    expect(tables).toContain("rinovyx_buyer_saved_searches");
    expect(tables).toContain("rinovyx_buyer_growth_preferences");
    expect(tables).toContain("rinovyx_platform_wallet_journal_batches");
    expect(tables).toContain("orders");
    expect(tables).toContain("rinovyx_growth_links");
    expect(tables).toContain("platform_staff_accounts");
    expect(tables).not.toContain("rinovyx_merchant_service_suspensions");
    expect(tables).not.toContain("rinovyx_commission_assessments");
    expect(tables).not.toContain("rinovyx_daily_settlement_statements");
    expect(tables).not.toContain("rinovyx_settlement_payment_submissions");
    expect(tables).not.toContain("session_refresh_reservations");
    expect(functions).toContain("public.rinovyx_get_buyer_wallet_summary()");
    expect(functions).toContain("public.rinovyx_claim_public_order_for_buyer(uuid,bytea)");
    expect(functions).toContain("public.rinovyx_list_buyer_saved_items(integer)");
    expect(functions).toContain("public.rinovyx_get_buyer_fee_checkout_quote(uuid)");
    expect(functions).toContain("public.rinovyx_release_expired_buyer_wallet_reservations(integer)");
    expect(functions).toContain("public.rinovyx_set_buyer_growth_preferences(boolean,text[])");
    expect(functions).toContain("public.rinovyx_save_buyer_search(text,text)");
  });

  it("exposes a typed readiness error with immutable missing-object lists", () => {
    const error = new RinovyxSchemaReadinessError(["orders"], ["public.rinovyx_get_buyer_wallet_summary()"]);
    expect(error).toBeInstanceOf(Error);
    expect(error.missingTables).toEqual(["orders"]);
    expect(error.missingFunctions).toEqual(["public.rinovyx_get_buyer_wallet_summary()"]);
    expect(Object.isFrozen(error.missingTables)).toBe(true);
    expect(Object.isFrozen(error.missingFunctions)).toBe(true);
    expect(error.message).toContain("orders");
    expect(error.message).toContain("rinovyx_get_buyer_wallet_summary");
  });
});
