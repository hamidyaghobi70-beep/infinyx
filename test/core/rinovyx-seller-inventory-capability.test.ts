import { describe, expect, it } from "vitest";
import { CoreEngine } from "../../src/core/core-engine.js";
import {
  createRinovyxSellerStoreCapability,
  RinovyxSellerStoreCapabilityUnavailableError
} from "../../src/core/rinovyx-seller-store-capability.js";
import { createRinovyxBusinessReadinessModules } from "../../src/core/rinovyx-business-readiness-modules.js";
import { createTestPrincipal } from "../security/test-principal.js";
import {
  withTenantTransaction,
  type SqlQueryResult,
  type TenantSqlClient,
  type TenantSqlPool
} from "../../src/persistence/tenant-transaction.js";

const principal = await createTestPrincipal({
  issuer: "https://identity.infinyx.test",
  audience: "infinyx-api",
  subject: "seller-inventory-core-test",
  userId: "10000000-0000-4000-8000-000000000001",
  tenantId: "tenant-a"
});
const productId = "00000000-0000-4000-8000-000000000101";

function database(options: {
  archivedAt?: Date | null;
  hasActiveReservations?: boolean;
  stock?: number | null;
  status?: "active" | "out_of_stock" | "inactive";
} = {}) {
  const calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
  const client: TenantSqlClient = {
    async query<Row>(sql: string, values?: readonly unknown[]): Promise<SqlQueryResult<Row>> {
      calls.push({ sql, values });
      if (sql.includes("infinyx_get_current_tenant_membership")) {
        return { rows: [{
          membership_id: "00000000-0000-4000-8000-000000000010",
          role: "owner", status: "active", generation: 1, version: "1"
        } as Row], rowCount: 1 };
      }
      if (sql.includes("infinyx_get_active_merchant_suspension")) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes("SELECT stock_quantity, availability_status, archived_at") && sql.includes("FROM products")) {
        return { rows: [{
          stock_quantity: options.stock === undefined ? 4 : options.stock,
          availability_status: options.status ?? "active",
          archived_at: options.archivedAt ?? null
        } as Row], rowCount: 1 };
      }
      if (sql.includes("SELECT EXISTS") && sql.includes("rinovyx_order_stock_reservations")) {
        return { rows: [{ has_active_reservations: options.hasActiveReservations ?? false } as Row], rowCount: 1 };
      }
      if (sql.includes("UPDATE products") && sql.includes("RETURNING stock_quantity, availability_status")) {
        return { rows: [{
          stock_quantity: values?.[0] as number | null,
          availability_status: values?.[1] as "active" | "out_of_stock" | "inactive"
        } as Row], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    },
    release() {}
  };
  const pool: TenantSqlPool = { async connect() { return client; } };
  return { pool, calls };
}

function setupCore() {
  const core = new CoreEngine();
  const capability = createRinovyxSellerStoreCapability();
  core.register({ id: "rinovyx-postgres-pool", version: "1.0.0" });
  const readinessPool = { async query() { return { rows: [{ present: true }], rowCount: 1 }; } };
  for (const module of createRinovyxBusinessReadinessModules(readinessPool as never)) core.register(module);
  core.register(capability.module);
  return { core, capability };
}

describe("RINOVYX seller inventory Core capability", () => {
  it("fails closed outside the live Core lifecycle and reads only the transaction tenant", async () => {
    const { core, capability } = setupCore();
    const db = database();
    await expect(withTenantTransaction(db.pool, principal, "tenant-a", tx =>
      capability.port.readInventory(tx, principal, productId)
    )).rejects.toBeInstanceOf(RinovyxSellerStoreCapabilityUnavailableError);

    await core.initialize();
    await core.start();
    const inventory = await withTenantTransaction(db.pool, principal, "tenant-a", tx =>
      capability.port.readInventory(tx, principal, productId)
    );
    expect(inventory).toEqual({ stock_quantity: 4, availability_status: "active", archived_at: null });
    const query = db.calls.find(x => x.sql.includes("FROM products WHERE tenant_id = $1 AND product_id = $2::uuid"));
    expect(query?.values).toEqual(["tenant-a", productId]);
    await core.stop();
    await expect(withTenantTransaction(db.pool, principal, "tenant-a", tx =>
      capability.port.readInventory(tx, principal, productId)
    )).rejects.toBeInstanceOf(RinovyxSellerStoreCapabilityUnavailableError);
  });

  it("locks and updates inventory with append-only evidence in the same tenant transaction", async () => {
    const { core, capability } = setupCore();
    const db = database({ stock: 4 });
    await core.initialize();
    await core.start();
    const result = await withTenantTransaction(db.pool, principal, "tenant-a", tx =>
      capability.port.updateInventory(tx, principal, productId, { stockQuantity: 7 })
    );
    expect(result).toEqual({
      kind: "updated",
      inventory: { stock_quantity: 7, availability_status: "active" }
    });
    expect(db.calls.some(x => x.sql.includes("FROM products") && x.sql.includes("FOR UPDATE"))).toBe(true);
    expect(db.calls.some(x => x.sql.includes("INSERT INTO rinovyx_inventory_events"))).toBe(true);
    await core.stop();
  });

  it("prevents disabling stock tracking while reservations are active", async () => {
    const { core, capability } = setupCore();
    const db = database({ hasActiveReservations: true });
    await core.initialize();
    await core.start();
    const result = await withTenantTransaction(db.pool, principal, "tenant-a", tx =>
      capability.port.updateInventory(tx, principal, productId, { stockQuantity: null })
    );
    expect(result).toBe("active_reservations");
    expect(db.calls.some(x => x.sql.includes("UPDATE products"))).toBe(false);
    expect(db.calls.some(x => x.sql.includes("INSERT INTO rinovyx_inventory_events"))).toBe(false);
    await core.stop();
  });

  it("cannot reactivate an archived product through inventory updates", async () => {
    const { core, capability } = setupCore();
    const db = database({ archivedAt: new Date("2026-12-01T00:00:00.000Z") });
    await core.initialize();
    await core.start();
    const result = await withTenantTransaction(db.pool, principal, "tenant-a", tx =>
      capability.port.updateInventory(tx, principal, productId, { availabilityStatus: "active" })
    );
    expect(result).toBe("archived");
    expect(db.calls.some(x => x.sql.includes("UPDATE products"))).toBe(false);
    await core.stop();
  });
});
