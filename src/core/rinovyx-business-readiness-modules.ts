import type { Pool } from "pg";
import type { CoreModule, ModuleContext } from "./contracts.js";

type ReadinessPool = Pick<Pool, "query">;

interface CapabilityGroup {
  readonly id: string;
  readonly version: string;
  readonly dependencies: readonly string[];
  readonly tables: readonly string[];
}

/**
 * Registers lifecycle gates for the existing RINOVYX business capabilities.
 *
 * These modules deliberately do not own domain rules or duplicate route logic.
 * During Core initialization they verify that the minimum required relations
 * exist in the public schema. This is a schema-presence check only: it does not
 * prove runtime grants, RLS authorization, or tenant-scoped data access. A
 * successful start emits a process-local readiness notification; PostgreSQL
 * remains the source of truth.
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
      tables: ["orders", "order_items", "rinovyx_order_payment_receipts"]
    },
    {
      id: "rinovyx-finance-trust",
      version: "1.0.0",
      dependencies: ["rinovyx-order-fulfillment"],
      tables: [
        "rinovyx_store_commission_rate_rules",
        "rinovyx_commission_assessments",
        "rinovyx_financial_ledger",
        "rinovyx_commission_disputes",
        "rinovyx_commission_adjustments"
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
    },
    start: async (context: ModuleContext) => {
      await context.events.publish("rinovyx.core.capability.ready", {
        moduleId: group.id,
        version: group.version
      });
    }
  })));
}
