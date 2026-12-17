import { describe, expect, it } from "vitest";
import { CoreEngine } from "../../src/core/core-engine.js";
import { createRinovyxSellerStoreCapability, RinovyxSellerStoreCapabilityUnavailableError } from "../../src/core/rinovyx-seller-store-capability.js";
import { createRinovyxBusinessReadinessModules } from "../../src/core/rinovyx-business-readiness-modules.js";
import { createTestPrincipal } from "../security/test-principal.js";
import {
  withTenantTransaction,
  type SqlQueryResult,
  type TenantSqlClient,
  type TenantSqlPool,
  TenantPersistenceError
} from "../../src/persistence/tenant-transaction.js";

const principal = await createTestPrincipal({
  issuer: "https://identity.infinyx.test",
  audience: "infinyx-api",
  subject: "seller-store-capability-test",
  userId: "10000000-0000-4000-8000-000000000001",
  tenantId: "tenant-a"
});

function database(options: {
  archivedAt?: Date | null;
  activeCount?: number;
  unclassifiedCount?: number | string;
  hasActiveReservations?: boolean;
  inventoryStock?: number | null;
  inventoryStatus?: "active" | "out_of_stock" | "inactive";
} = {}) {
  const calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
  let releaseCount = 0;
  const profile = {
    id: "tenant-a",
    name: "Pilot Store",
    business_description: "Home-made goods",
    public_business_email: null,
    public_business_phone: null,
    website_url: null,
    timezone: "Asia/Tehran",
    currency_code: "IRR",
    currency_minor_unit_exponent: 0
  };
  const client: TenantSqlClient = {
    async query<Row>(sql: string, values?: readonly unknown[]): Promise<SqlQueryResult<Row>> {
      calls.push({ sql, values });
      if (sql.includes("infinyx_get_current_tenant_membership")) {
        return { rows: [{
          membership_id: "00000000-0000-4000-8000-000000000010",
          role: "owner",
          status: "active",
          generation: 1,
          version: "1"
        } as Row], rowCount: 1 };
      }
      if (sql.includes("SELECT storefront_status FROM tenants WHERE id = $1 FOR UPDATE")) {
        return { rows: [{ storefront_status: "draft" } as Row], rowCount: 1 };
      }
      if (sql.includes("SELECT storefront_slug, storefront_status, currency_code FROM tenants WHERE id = $1 FOR UPDATE")) {
        return { rows: [{ storefront_slug: "pilot-store", storefront_status: "draft", currency_code: "IRR" } as Row], rowCount: 1 };
      }
      if (sql.includes("FROM rinovyx_store_commission_policy_acceptances")) {
        return { rows: [{ policy_version: "pilot-2026-12-v3" } as Row], rowCount: 1 };
      }
      if (sql.includes("count(*) FILTER (WHERE category_code IS NULL)")) {
        return { rows: [{ active_count: options.activeCount ?? 2, unclassified_count: options.unclassifiedCount ?? 0 } as Row], rowCount: 1 };
      }
      if (sql.includes("UPDATE tenants SET storefront_slug")) {
        return { rows: [{ storefront_slug: "pilot-store" } as Row], rowCount: 1 };
      }
      if (sql.includes("UPDATE tenants SET storefront_status = 'published'")) {
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("UPDATE tenants SET storefront_status = 'draft'")) {
        return { rows: [{ storefront_slug: "pilot-store" } as Row], rowCount: 1 };
      }
      if (sql.includes("SELECT storefront_slug, storefront_status, storefront_published_at FROM tenants")) {
        return { rows: [{
          storefront_slug: "pilot-store",
          storefront_status: "draft",
          storefront_published_at: null
        } as Row], rowCount: 1 };
      }
      if (sql.includes("FROM tenants WHERE id = $1")) {
        return { rows: [profile as Row], rowCount: 1 };
      }
      if (sql.includes("SELECT id FROM tenants WHERE id = $1 FOR UPDATE")) {
        return { rows: [{ id: "tenant-a" } as Row], rowCount: 1 };
      }
      if (sql.includes("SELECT archived_at FROM products")) {
        return { rows: [{ archived_at: options.archivedAt ?? null } as Row], rowCount: 1 };
      }
      if (sql.includes("SELECT stock_quantity, availability_status, archived_at") && sql.includes("FROM products")) {
        return { rows: [{
          stock_quantity: options.inventoryStock ?? 4,
          availability_status: options.inventoryStatus ?? "active",
          archived_at: options.archivedAt ?? null
        } as Row], rowCount: 1 };
      }
      if (sql.includes("SELECT EXISTS") && sql.includes("rinovyx_order_stock_reservations")) {
        return { rows: [{ has_active_reservations: options.hasActiveReservations ?? false } as Row], rowCount: 1 };
      }
      if (sql.includes("count(*) AS active_count FROM products")) {
        return { rows: [{ active_count: options.activeCount ?? 2 } as Row], rowCount: 1 };
      }
      if (sql.includes("UPDATE tenants SET")) {
        return { rows: [{ id: "tenant-a" } as Row], rowCount: 1 };
      }
      if (sql.includes("UPDATE products") && sql.includes("RETURNING stock_quantity, availability_status")) {
        return { rows: [{
          stock_quantity: values?.[0] as number | null,
          availability_status: values?.[1] as "active" | "out_of_stock" | "inactive"
        } as Row], rowCount: 1 };
      }
      if (sql.includes("UPDATE products") && sql.includes("SET")) {
        return { rows: [{ product_id: "00000000-0000-4000-8000-000000000101" } as Row], rowCount: 1 };
      }
      if (sql.includes("FROM products p")) {
        return { rows: [{
          product_id: "00000000-0000-4000-8000-000000000101",
          name: "Handmade item",
          description: "Pilot catalogue item",
          sku: "HM-001",
          category_code: "decor_handicrafts_art",
          price_minor_units: "125000",
          stock_quantity: 4,
          availability_status: "active",
          archived_at: null,
          created_at: new Date("2026-12-16T08:00:00.000Z"),
          updated_at: new Date("2026-12-16T08:00:00.000Z"),
          currency_code: "IRR",
          currency_minor_unit_exponent: 0
        } as Row], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    },
    release() { releaseCount += 1; }
  };
  const pool: TenantSqlPool = { async connect() { return client; } };
  return { calls, pool, get releaseCount() { return releaseCount; } };
}


function registerSellerStoreCoreModules(
  core: CoreEngine,
  capability: ReturnType<typeof createRinovyxSellerStoreCapability>
): void {
  core.register({ id: "rinovyx-postgres-pool", version: "1.0.0" });
  const readinessPool = {
    async query() {
      return { rows: [{ present: true }], rowCount: 1 };
    }
  };
  for (const module of createRinovyxBusinessReadinessModules(readinessPool as never)) {
    core.register(module);
  }
  core.register(capability.module);
}

describe("RINOVYX Core seller-store capability", () => {
  it("admits profile reads only while its lifecycle module is running and derives tenant from the transaction", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxSellerStoreCapability();
    registerSellerStoreCoreModules(core, capability);
    const db = database();

    await expect(
      withTenantTransaction(db.pool, principal, "tenant-a", transaction =>
        capability.port.readProfile(transaction, principal)
      )
    ).rejects.toBeInstanceOf(RinovyxSellerStoreCapabilityUnavailableError);

    await core.initialize();
    await core.start();

    const profile = await withTenantTransaction(
      db.pool,
      principal,
      "tenant-a",
      transaction => capability.port.readProfile(transaction, principal)
    );

    expect(profile).toMatchObject({
      id: "tenant-a",
      name: "Pilot Store",
      currency_code: "IRR"
    });
    const profileQuery = db.calls.find(call => call.sql.includes("FROM tenants WHERE id = $1"));
    expect(profileQuery?.values).toEqual(["tenant-a"]);
    expect(db.releaseCount).toBe(2);

    let expiredTransaction: import("../../src/persistence/tenant-transaction.js").TenantTransaction | undefined;
    await withTenantTransaction(db.pool, principal, "tenant-a", async transaction => {
      expiredTransaction = transaction;
    });
    await expect(capability.port.readProfile(expiredTransaction!, principal))
      .rejects.toThrow("Tenant authorization failed.");
    expect(db.calls.filter(call => call.sql.includes("FROM tenants WHERE id = $1"))).toHaveLength(1);

    await core.stop();

    await expect(
      withTenantTransaction(db.pool, principal, "tenant-a", transaction =>
        capability.port.readProfile(transaction, principal)
      )
    ).rejects.toBeInstanceOf(RinovyxSellerStoreCapabilityUnavailableError);
    expect(db.releaseCount).toBe(4);
  });

  it("updates only allow-listed store profile fields inside the live tenant transaction", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxSellerStoreCapability();
    registerSellerStoreCoreModules(core, capability);
    const db = database();

    await expect(
      withTenantTransaction(db.pool, principal, "tenant-a", transaction =>
        capability.port.updateProfile(transaction, principal, [
          { field: "name", value: "Updated Pilot Store" }
        ])
      )
    ).rejects.toBeInstanceOf(RinovyxSellerStoreCapabilityUnavailableError);

    await core.initialize();
    await core.start();
    const updated = await withTenantTransaction(db.pool, principal, "tenant-a", transaction =>
      capability.port.updateProfile(transaction, principal, [
        { field: "name", value: "Updated Pilot Store" },
        { field: "businessDescription", value: "Small home business" }
      ])
    );

    expect(updated).toBe(true);
    const query = db.calls.find(call => call.sql.includes("UPDATE tenants SET"));
    expect(query?.sql).toContain("name = $1");
    expect(query?.sql).toContain("business_description = $2");
    expect(query?.sql).toContain("WHERE id = $3");
    expect(query?.values).toEqual(["Updated Pilot Store", "Small home business", "tenant-a"]);

    await expect(
      withTenantTransaction(db.pool, principal, "tenant-a", transaction =>
        capability.port.updateProfile(transaction, principal, [
          { field: "name", value: " " }
        ])
      )
    ).rejects.toThrow("Store name is invalid.");
    expect(db.calls.filter(call => call.sql.includes("UPDATE tenants SET"))).toHaveLength(1);

    await expect(
      withTenantTransaction(db.pool, principal, "tenant-a", transaction =>
        capability.port.updateProfile(transaction, principal, [
          { field: "currencyCode", value: "IRR" },
          { field: "currencyMinorUnitExponent", value: 4 }
        ])
      )
    ).rejects.toThrow("Store currency exponent is invalid.");
    expect(db.calls.filter(call => call.sql.includes("UPDATE tenants SET"))).toHaveLength(1);

    await core.stop();
    await expect(
      withTenantTransaction(db.pool, principal, "tenant-a", transaction =>
        capability.port.updateProfile(transaction, principal, [
          { field: "name", value: "After stop" }
        ])
      )
    ).rejects.toBeInstanceOf(RinovyxSellerStoreCapabilityUnavailableError);
    expect(db.calls.filter(call => call.sql.includes("UPDATE tenants SET"))).toHaveLength(1);
  });

  it("owns storefront configuration, publication gates and unpublication in the Core lifecycle", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxSellerStoreCapability();
    registerSellerStoreCoreModules(core, capability);
    const db = database();

    await expect(
      withTenantTransaction(db.pool, principal, "tenant-a", transaction =>
        capability.port.readStorefront(transaction, principal)
      )
    ).rejects.toBeInstanceOf(RinovyxSellerStoreCapabilityUnavailableError);

    await core.initialize();
    await core.start();

    const storefront = await withTenantTransaction(db.pool, principal, "tenant-a", transaction =>
      capability.port.readStorefront(transaction, principal)
    );
    expect(storefront).toMatchObject({ storefront_slug: "pilot-store", storefront_status: "draft" });

    const configured = await withTenantTransaction(db.pool, principal, "tenant-a", transaction =>
      capability.port.configureStorefront(transaction, principal, "pilot-store")
    );
    expect(configured).toBe("updated");

    const published = await withTenantTransaction(db.pool, principal, "tenant-a", transaction =>
      capability.port.publishStorefront(transaction, principal)
    );
    expect(published).toEqual({ outcome: "published", slug: "pilot-store" });

    const unpublished = await withTenantTransaction(db.pool, principal, "tenant-a", transaction =>
      capability.port.unpublishStorefront(transaction, principal)
    );
    expect(unpublished).toEqual({ updated: true, slug: "pilot-store" });

    const publicationQuery = db.calls.find(call => call.sql.includes("count(*) FILTER (WHERE category_code IS NULL)"));
    expect(publicationQuery?.values).toEqual(["tenant-a"]);
    expect(db.calls.some(call => call.sql.includes("UPDATE tenants SET storefront_status = 'published'"))).toBe(true);
    expect(db.calls.some(call => call.sql.includes("UPDATE tenants SET storefront_status = 'draft'"))).toBe(true);

    await expect(
      withTenantTransaction(db.pool, principal, "tenant-a", transaction =>
        capability.port.configureStorefront(transaction, principal, "INVALID SLUG")
      )
    ).rejects.toThrow("Storefront slug is invalid.");

    await core.stop();
    await expect(
      withTenantTransaction(db.pool, principal, "tenant-a", transaction =>
        capability.port.publishStorefront(transaction, principal)
      )
    ).rejects.toBeInstanceOf(RinovyxSellerStoreCapabilityUnavailableError);
  });

  it("preserves bigint product counts when validating storefront publication", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxSellerStoreCapability();
    registerSellerStoreCoreModules(core, capability);
    await core.initialize();
    await core.start();
    const db = database({ activeCount: 2_147_483_648, unclassifiedCount: "0" });

    const published = await withTenantTransaction(db.pool, principal, "tenant-a", transaction =>
      capability.port.publishStorefront(transaction, principal)
    );

    expect(published).toEqual({ outcome: "published", slug: "pilot-store" });
    const countQuery = db.calls.find(call => call.sql.includes("count(*) FILTER (WHERE category_code IS NULL)"));
    expect(countQuery?.sql).not.toContain("::int");
    await core.stop();
  });

  it("reads the bounded product catalogue using the live tenant transaction", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxSellerStoreCapability();
    registerSellerStoreCoreModules(core, capability);
    await core.initialize();
    await core.start();
    const db = database();

    const products = await withTenantTransaction(
      db.pool,
      principal,
      "tenant-a",
      transaction => capability.port.readProducts(transaction, principal, false)
    );

    expect(products).toHaveLength(1);
    expect(products[0]).toMatchObject({
      product_id: "00000000-0000-4000-8000-000000000101",
      name: "Handmade item",
      price_minor_units: "125000",
      currency_code: "IRR"
    });
    const query = db.calls.find(call => call.sql.includes("FROM products p"));
    expect(query?.values).toEqual(["tenant-a", false]);
    expect(query?.sql).toContain("LIMIT 100");
    expect(query?.sql).toContain("ORDER BY p.created_at DESC, p.product_id DESC");
    expect(db.releaseCount).toBe(1);

    await core.stop();
  });

  it("reads currency and active product capacity under the tenant lock", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxSellerStoreCapability();
    registerSellerStoreCoreModules(core, capability);
    await core.initialize();
    await core.start();
    const db = database();

    const result = await withTenantTransaction(
      db.pool,
      principal,
      "tenant-a",
      transaction => capability.port.readProductCreationContext(transaction, principal, 3)
    );

    expect(result).toEqual({
      outcome: "ready",
      currency_code: "IRR",
      currency_minor_unit_exponent: 0,
      active_product_count: 2
    });
    expect(db.calls.some(call => call.sql.includes("FROM tenants WHERE id = $1 FOR UPDATE"))).toBe(true);
    expect(db.calls.some(call => call.sql.includes("count(*) AS active_count FROM products"))).toBe(true);
    await core.stop();
  });

  it("enforces the active-product limit inside the locked Core capability", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxSellerStoreCapability();
    registerSellerStoreCoreModules(core, capability);
    await core.initialize();
    await core.start();
    const db = database({ activeCount: 3 });

    const result = await withTenantTransaction(
      db.pool, principal, "tenant-a",
      transaction => capability.port.readProductCreationContext(transaction, principal, 3)
    );

    expect(result).toEqual({ outcome: "capacity_reached", active_product_count: 3 });
    expect(db.calls.some(call => call.sql.includes("FROM tenants WHERE id = $1 FOR UPDATE"))).toBe(true);
    await core.stop();
  });

  it("fails closed when the active product count exceeds JavaScript safe integer precision", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxSellerStoreCapability();
    registerSellerStoreCoreModules(core, capability);
    await core.initialize();
    await core.start();
    const db = database({ activeCount: Number.MAX_SAFE_INTEGER + 1 });

    await expect(withTenantTransaction(
      db.pool, principal, "tenant-a",
      transaction => capability.port.readProductCreationContext(transaction, principal, 20)
    )).rejects.toThrow(TenantPersistenceError);

    await core.stop();
  });

  it("reads seller inventory through the tenant-scoped Core capability", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxSellerStoreCapability();
    registerSellerStoreCoreModules(core, capability);
    await core.initialize();
    await core.start();
    const db = database();
    const productId = "00000000-0000-4000-8000-000000000101";

    const inventory = await withTenantTransaction(db.pool, principal, "tenant-a", transaction =>
      capability.port.readInventory(transaction, principal, productId)
    );

    expect(inventory).toEqual({
      stock_quantity: 4, availability_status: "active", archived_at: null
    });
    expect(db.calls.some(call => call.sql.includes("FROM products WHERE tenant_id = $1 AND product_id = $2::uuid"))).toBe(true);
    await core.stop();
  });

  it("updates seller inventory and appends immutable inventory evidence in Core", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxSellerStoreCapability();
    registerSellerStoreCoreModules(core, capability);
    await core.initialize();
    await core.start();
    const db = database({ inventoryStock: 4 });
    const productId = "00000000-0000-4000-8000-000000000101";

    const result = await withTenantTransaction(db.pool, principal, "tenant-a", transaction =>
      capability.port.updateInventory(transaction, principal, productId, { stockQuantity: 7 })
    );

    expect(result).toEqual({
      kind: "updated", inventory: { stock_quantity: 7, availability_status: "active" }
    });
    expect(db.calls.some(call => call.sql.includes("UPDATE products") && call.sql.includes("stock_quantity = $1"))).toBe(true);
    expect(db.calls.some(call => call.sql.includes("INSERT INTO rinovyx_inventory_events"))).toBe(true);
    await core.stop();
  });

  it("blocks disabling inventory tracking while active order reservations exist", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxSellerStoreCapability();
    registerSellerStoreCoreModules(core, capability);
    await core.initialize();
    await core.start();
    const db = database({ hasActiveReservations: true });

    const result = await withTenantTransaction(db.pool, principal, "tenant-a", transaction =>
      capability.port.updateInventory(
        transaction, principal, "00000000-0000-4000-8000-000000000101", { stockQuantity: null }
      )
    );

    expect(result).toBe("active_reservations");
    expect(db.calls.some(call => call.sql.includes("UPDATE products"))).toBe(false);
    expect(db.calls.some(call => call.sql.includes("INSERT INTO rinovyx_inventory_events"))).toBe(false);
    await core.stop();
  });

  it("rejects explicitly undefined inventory update values", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxSellerStoreCapability();
    registerSellerStoreCoreModules(core, capability);
    await core.initialize();
    await core.start();
    const db = database();

    await expect(withTenantTransaction(db.pool, principal, "tenant-a", transaction =>
      capability.port.updateInventory(
        transaction, principal, "00000000-0000-4000-8000-000000000101",
        { stockQuantity: undefined } as never
      )
    )).rejects.toThrow(TypeError);

    expect(db.calls.some(call => call.sql.includes("UPDATE products"))).toBe(false);
    await core.stop();
  });

  it("does not reactivate an archived product through inventory updates", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxSellerStoreCapability();
    registerSellerStoreCoreModules(core, capability);
    await core.initialize();
    await core.start();
    const db = database({ archivedAt: new Date("2026-12-01T00:00:00.000Z") });

    const result = await withTenantTransaction(db.pool, principal, "tenant-a", transaction =>
      capability.port.updateInventory(
        transaction, principal, "00000000-0000-4000-8000-000000000101", { availabilityStatus: "active" }
      )
    );

    expect(result).toBe("archived");
    expect(db.calls.some(call => call.sql.includes("UPDATE products"))).toBe(false);
    await core.stop();
  });

  it("reads product currency precision through the live tenant capability", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxSellerStoreCapability();
    registerSellerStoreCoreModules(core, capability);
    await core.initialize();
    await core.start();
    const db = database();

    const exponent = await withTenantTransaction(
      db.pool,
      principal,
      "tenant-a",
      transaction => capability.port.readProductCurrencyExponent(transaction, principal)
    );

    expect(exponent).toBe(0);
    expect(db.calls.some(call =>
      call.sql === "SELECT currency_minor_unit_exponent FROM tenants WHERE id = $1 FOR UPDATE" &&
      call.values?.[0] === "tenant-a"
    )).toBe(true);
    await core.stop();
  });

  it("archives products using the tenant derived from the live transaction", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxSellerStoreCapability();
    registerSellerStoreCoreModules(core, capability);
    await core.initialize();
    await core.start();
    const db = database();
    const productId = "00000000-0000-4000-8000-000000000101";

    const archived = await withTenantTransaction(
      db.pool,
      principal,
      "tenant-a",
      transaction => capability.port.archiveProduct(transaction, principal, productId, true, 10)
    );

    expect(archived).toBe("updated");
    const query = db.calls.find(call => call.sql.includes("UPDATE products") && call.sql.includes("archived_at = CASE"));
    expect(query?.sql).toContain("archived_at = CASE WHEN $1::boolean");
    expect(query?.sql).toContain("WHERE tenant_id = $2 AND product_id = $3::uuid");
    expect(query?.values).toEqual([true, "tenant-a", productId]);
    expect(db.releaseCount).toBe(1);

    await core.stop();
  });

  it("refuses to restore an archived product when tenant capacity is exhausted", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxSellerStoreCapability();
    registerSellerStoreCoreModules(core, capability);
    await core.initialize();
    await core.start();
    const db = database({ archivedAt: new Date("2026-12-16T08:00:00.000Z"), activeCount: 10 });
    const productId = "00000000-0000-4000-8000-000000000101";

    const outcome = await withTenantTransaction(
      db.pool,
      principal,
      "tenant-a",
      transaction => capability.port.archiveProduct(transaction, principal, productId, false, 10)
    );

    expect(outcome).toBe("capacity_reached");
    expect(db.calls.some(call => call.sql.includes("UPDATE products") && call.sql.includes("archived_at = CASE"))).toBe(false);
    expect(db.releaseCount).toBe(1);
    await core.stop();
  });

  it("creates a product and append-only initial inventory evidence in one tenant transaction", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxSellerStoreCapability();
    registerSellerStoreCoreModules(core, capability);
    await core.initialize();
    await core.start();
    const db = database();
    const productId = "00000000-0000-4000-8000-000000000101";

    await withTenantTransaction(db.pool, principal, "tenant-a", transaction =>
      capability.port.createProduct(transaction, principal, productId, {
        name: "Handmade item",
        description: "Initial listing",
        sku: "HM-001",
        categoryCode: "decor_handicrafts_art",
        priceMinorUnits: "125000",
        stockQuantity: 0
      }, 10)
    );

    const insert = db.calls.find(call => call.sql.includes("INSERT INTO products"));
    expect(insert?.values).toEqual([
      productId, "tenant-a", "Handmade item", "Initial listing", "HM-001",
      "decor_handicrafts_art", "125000", 0, "out_of_stock"
    ]);
    const inventory = db.calls.find(call => call.sql.includes("INSERT INTO rinovyx_inventory_events"));
    expect(inventory?.values?.[0]).toMatch(/^[0-9a-f-]{36}$/iu);
    expect(inventory?.values?.slice(1)).toEqual([
      "tenant-a", productId, principal.userId, 0, "out_of_stock"
    ]);
    expect(db.releaseCount).toBe(1);

    await core.stop();
  });

  it("refuses product creation at the capacity boundary inside Core", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxSellerStoreCapability();
    registerSellerStoreCoreModules(core, capability);
    await core.initialize();
    await core.start();
    const db = database({ activeCount: 10 });

    const outcome = await withTenantTransaction(db.pool, principal, "tenant-a", transaction =>
      capability.port.createProduct(transaction, principal, "00000000-0000-4000-8000-000000000103", {
        name: "Capacity item",
        description: null,
        sku: null,
        categoryCode: "decor_handicrafts_art",
        priceMinorUnits: "100",
        stockQuantity: null
      }, 10)
    );

    expect(outcome).toBe("capacity_reached");
    expect(db.calls.some(call => call.sql.includes("INSERT INTO products"))).toBe(false);
    expect(db.calls.some(call => call.sql.includes("INSERT INTO rinovyx_inventory_events"))).toBe(false);
    await core.stop();
  });

  it("does not create an inventory event when initial stock tracking is disabled", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxSellerStoreCapability();
    registerSellerStoreCoreModules(core, capability);
    await core.initialize();
    await core.start();
    const db = database();

    await withTenantTransaction(db.pool, principal, "tenant-a", transaction =>
      capability.port.createProduct(
        transaction,
        principal,
        "00000000-0000-4000-8000-000000000102",
        {
          name: "Untracked item",
          description: null,
          sku: null,
          categoryCode: null,
          priceMinorUnits: "0",
          stockQuantity: null
        },
        10
      )
    );

    expect(db.calls.some(call => call.sql.includes("INSERT INTO products"))).toBe(true);
    expect(db.calls.some(call => call.sql.includes("INSERT INTO rinovyx_inventory_events"))).toBe(false);
    await core.stop();
  });

  it("updates product fields through the same live tenant transaction", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxSellerStoreCapability();
    registerSellerStoreCoreModules(core, capability);
    await core.initialize();
    await core.start();
    const db = database();
    const productId = "00000000-0000-4000-8000-000000000101";

    const updated = await withTenantTransaction(
      db.pool,
      principal,
      "tenant-a",
      transaction => capability.port.updateProduct(transaction, principal, productId, [
        { field: "name", value: "Updated handmade item" },
        { field: "priceMinorUnits", value: "129000" }
      ])
    );

    expect(updated).toBe(true);
    const tenantLockIndex = db.calls.findIndex(call => call.sql.includes("SELECT id FROM tenants WHERE id = $1 FOR UPDATE"));
    const productUpdateIndex = db.calls.findIndex(call => call.sql.includes("UPDATE products SET"));
    expect(tenantLockIndex).toBeGreaterThanOrEqual(0);
    expect(productUpdateIndex).toBeGreaterThan(tenantLockIndex);
    const query = db.calls.find(call => call.sql.includes("UPDATE products SET"));
    expect(query?.sql).toContain("WHERE tenant_id = $4");
    expect(query?.sql).toContain("product_id = $5::uuid");
    expect(query?.values?.slice(0, 3)).toEqual(["Updated handmade item", "129000", expect.any(Date)]);
    expect(query?.values?.slice(3)).toEqual(["tenant-a", productId]);
    expect(db.releaseCount).toBe(1);

    await core.stop();
  });

  it("rejects product categories outside the canonical V1 taxonomy before SQL", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxSellerStoreCapability();
    registerSellerStoreCoreModules(core, capability);
    await core.initialize();
    await core.start();
    const db = database();

    await withTenantTransaction(db.pool, principal, "tenant-a", async transaction => {
      await expect(capability.port.updateProduct(
        transaction,
        principal,
        "00000000-0000-4000-8000-000000000101",
        [{ field: "categoryCode", value: "miscellaneous" }]
      )).rejects.toThrow("Product category is invalid.");
    });

    expect(db.calls.some(call => call.sql.includes("UPDATE products SET"))).toBe(false);
    await core.stop();
  });

  it("rejects product updates with an expired transaction or mismatched principal before SQL", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxSellerStoreCapability();
    registerSellerStoreCoreModules(core, capability);
    await core.initialize();
    await core.start();
    const db = database();
    let expired: import("../../src/persistence/tenant-transaction.js").TenantTransaction | undefined;
    await withTenantTransaction(db.pool, principal, "tenant-a", async transaction => {
      expired = transaction;
    });
    const otherPrincipal = await createTestPrincipal({
      issuer: "https://identity.infinyx.test",
      audience: "infinyx-api",
      subject: "product-update-other-user",
      userId: "20000000-0000-4000-8000-000000000002",
      tenantId: "tenant-a"
    });

    await expect(capability.port.updateProduct(expired!, principal, "00000000-0000-4000-8000-000000000101", [
      { field: "name", value: "Invalid expired update" }
    ])).rejects.toThrow("Tenant authorization failed.");
    await withTenantTransaction(db.pool, principal, "tenant-a", async transaction => {
      await expect(capability.port.updateProduct(
        transaction,
        otherPrincipal,
        "00000000-0000-4000-8000-000000000101",
        [{ field: "name", value: "Invalid principal update" }]
      )).rejects.toThrow("Tenant authorization failed.");
    });
    expect(db.calls.some(call => call.sql.includes("UPDATE products SET"))).toBe(false);

    await core.stop();
  });

  it("does not allow a transaction from another principal to reach the profile query", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxSellerStoreCapability();
    registerSellerStoreCoreModules(core, capability);
    await core.initialize();
    await core.start();

    const otherPrincipal = await createTestPrincipal({
      issuer: "https://identity.infinyx.test",
      audience: "infinyx-api",
      subject: "other-user",
      userId: "20000000-0000-4000-8000-000000000002",
      tenantId: "tenant-a"
    });
    const db = database();

    await expect(
      withTenantTransaction(db.pool, principal, "tenant-a", transaction =>
        capability.port.readProfile(transaction, otherPrincipal)
      )
    ).rejects.toThrow("Tenant authorization failed.");
    expect(db.calls.some(call => call.sql.includes("FROM tenants WHERE id = $1"))).toBe(false);
    expect(db.releaseCount).toBe(1);

    await core.stop();
  });
});
