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
 * During Core initialization they verify that the runtime database identity can
 * read the minimum tables required by each capability. A successful start emits
 * a process-local readiness notification; PostgreSQL remains the source of truth.
 */
export function createRinovyxBusinessReadinessModules(
  pool: ReadinessPool
): readonly CoreModule[] {
  const groups: readonly CapabilityGroup[] = [
    {
      id: "rinovyx-seller-store",
      version: "1.0.0",
      dependencies: ["rinovyx-postgres-pool"],
      tables: ["tenants", "tenant_memberships", "users"]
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
        "rinovyx_ai_provider_usage_reservations",
        "rinovyx_ai_provider_usage_events",
        "rinovyx_agentic_engine_operations",
        "rinovyx_agentic_engine_operation_events"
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
        // LIMIT 0 verifies relation visibility and SELECT permission without
        // reading seller/customer records or creating database side effects.
        await pool.query("SELECT 1 FROM public." + table + " LIMIT 0");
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
