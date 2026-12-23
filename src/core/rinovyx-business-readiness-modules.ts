import type { Pool } from "pg";
import type { CoreModule } from "./contracts.js";

type ReadinessPool = Pick<Pool, "query">;

interface CapabilityGroup {
  readonly id: string;
  readonly version: string;
  readonly dependencies: readonly string[];
  readonly tables: readonly string[];
  readonly functions?: readonly string[];
}

/**
 * Registers lifecycle gates for the existing RINOVYX business capabilities.
 *
 * These modules deliberately do not own domain rules or duplicate route logic.
 * During Core initialization they verify that the minimum required relations
 * and critical database functions exist in the public schema. This is a
 * schema-presence check only: it does not prove runtime grants, RLS
 * authorization, or tenant-scoped data access.
 * Runtime readiness notifications are emitted by the host only after the
 * complete Core Engine has entered its running state; PostgreSQL remains the
 * source of truth.
 */
export function createRinovyxBusinessReadinessModules(
  pool: ReadinessPool
): readonly CoreModule[] {
  const groups: readonly CapabilityGroup[] = [
    {
      id: "rinovyx-seller-store",
      version: "1.0.0",
      dependencies: ["rinovyx-postgres-pool"],
      tables: ["tenants", "tenant_memberships"]
    },
    {
      id: "rinovyx-product-catalogue",
      version: "1.0.0",
      dependencies: ["rinovyx-seller-store"],
      tables: ["products", "customers"]
    },
    {
      id: "rinovyx-order-fulfillment",
      version: "1.0.0",
      dependencies: ["rinovyx-product-catalogue"],
      tables: [
        "orders",
        "order_items",
        "rinovyx_order_payment_receipts",
        "rinovyx_order_financial_snapshots",
        "rinovyx_order_fulfillment_events",
        "rinovyx_private_buyer_contacts"
      ],
      functions: [
        "public.rinovyx_get_storefront_buyer_contact_ciphertext(text,uuid)",
        "public.rinovyx_get_storefront_buyer_shipping_details_ciphertext(text,uuid)",
        "public.rinovyx_submit_encrypted_direct_settlement_order_intent(text,text,text,text,text,jsonb,text,text,text,boolean)",
        "public.rinovyx_submit_encrypted_direct_settlement_order_intent(text,text,text,text,text,text,text,jsonb,text,text,text,boolean)",
        "public.rinovyx_submit_encrypted_direct_settlement_order_intent(text,text,text,text,text,text,text,jsonb,text,text,text,boolean,text)"
      ]
    },
    {
      id: "rinovyx-finance-trust",
      version: "1.0.0",
      dependencies: ["rinovyx-order-fulfillment"],
      tables: [
        "rinovyx_financial_accounts",
        "rinovyx_financial_journal_batches",
        "rinovyx_financial_journal_lines",
        "rinovyx_financial_outbox",
        "rinovyx_deposit_declaration_reviews",
        "rinovyx_refund_beneficiary_confirmations",
        "rinovyx_refund_bank_evidence_reviews"
      ]
    },
    {
      id: "rinovyx-marketing-growth",
      version: "1.0.0",
      dependencies: ["rinovyx-product-catalogue"],
      tables: [
        "marketing_campaigns",
        "rinovyx_growth_links",
        "rinovyx_growth_attribution_events"
      ]
    }
  ];

  return Object.freeze(groups.map((group): CoreModule => ({
    id: group.id,
    version: group.version,
    dependencies: group.dependencies,
    initialize: async () => {
      for (const table of group.tables) {
        // Identifiers are static constants above, never request-derived.
        // to_regclass checks schema presence without requiring SELECT grants,
        // bypassing RLS, or reading tenant-owned rows.
        const result = await pool.query(
          "SELECT to_regclass($1) IS NOT NULL AS present",
          ["public." + table]
        );
        if (result.rows[0]?.present !== true) {
          throw new Error("Required RINOVYX schema relation is missing: public." + table);
        }
      }
      for (const signature of group.functions ?? []) {
        // to_regprocedure checks the exact overload without executing it.
        const result = await pool.query(
          "SELECT to_regprocedure($1) IS NOT NULL AS present",
          [signature]
        );
        if (result.rows[0]?.present !== true) {
          throw new Error("Required RINOVYX database function is missing: " + signature);
        }
      }
    }
  })));
}
