import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";

const databaseUrl = process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe = describe.skipIf(!databaseUrl);

postgresDescribe("RINOVYX order financial snapshot PostgreSQL integration", () => {
  let admin: Pool;
  let app: Pool;
  let role: string;
  let tenantA: string;
  let tenantB: string;

  beforeAll(async () => {
    admin = new Pool({ connectionString: databaseUrl, ssl: false });
    role = `rinovyx_snapshot_test_${randomUUID().replaceAll("-", "")}`;
    tenantA = `snapshot-a-${randomUUID()}`;
    tenantB = `snapshot-b-${randomUUID()}`;
    const password = randomBytes(32).toString("hex");

    await admin.query(
      `CREATE ROLE ${role} LOGIN PASSWORD '${password}' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`
    );
    await admin.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
    await admin.query(`GRANT infinyx_app TO ${role}`);
    await admin.query(
      `INSERT INTO tenants (id, name, currency_code, currency_minor_unit_exponent)
       VALUES ($1, 'Snapshot Tenant A', 'USD', 2), ($2, 'Snapshot Tenant B', 'USD', 2)`,
      [tenantA, tenantB]
    );

    const appUrl = new URL(databaseUrl!);
    appUrl.username = role;
    appUrl.password = password;
    app = new Pool({ connectionString: appUrl.toString(), ssl: false });
  }, 30_000);

  afterAll(async () => {
    await app?.end();
    if (admin) {
      if (role) {
        await admin.query(`REVOKE infinyx_app FROM ${role}`);
        await admin.query(`DROP OWNED BY ${role}`);
        await admin.query(`DROP ROLE ${role}`);
      }
      await admin.end();
    }
  });

  async function createDraftOrder(tenantId: string): Promise<string> {
    const orderId = randomUUID();
    await admin.query(
      `INSERT INTO orders
         (order_id, tenant_id, currency_code, currency_minor_unit_exponent,
          subtotal_minor_units, total_minor_units)
       VALUES ($1::uuid, $2, 'USD', 2, 0, 0)`,
      [orderId, tenantId]
    );
    return orderId;
  }

  async function insertSnapshot(tenantId: string, orderId: string): Promise<string> {
    const snapshotId = randomUUID();
    const tx = await admin.connect();
    try {
      await tx.query("BEGIN");
      await tx.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      await tx.query(
        `INSERT INTO rinovyx_order_financial_snapshots
           (snapshot_id, tenant_id, order_id, currency_code,
            currency_minor_unit_exponent, merchandise_subtotal_minor_units,
            discount_minor_units, tax_minor_units, shipping_minor_units,
            other_charge_minor_units, payable_total_minor_units, calculation_version)
         VALUES ($1::uuid, $2, $3::uuid, 'USD', 2, 0, 0, 0, 0, 0, 0,
                 'legacy-subtotal-only-v1')`,
        [snapshotId, tenantId, orderId]
      );
      await tx.query("COMMIT");
    } catch (error) {
      await tx.query("ROLLBACK");
      throw error;
    } finally {
      tx.release();
    }
    return snapshotId;
  }

  it("enforces tenant RLS and least-privilege SELECT/INSERT grants", async () => {
    const orderA = await createDraftOrder(tenantA);
    const orderB = await createDraftOrder(tenantB);
    await insertSnapshot(tenantB, orderB);
    const snapshotA = randomUUID();

    const tx = await app.connect();
    try {
      await tx.query("BEGIN");
      await tx.query("SELECT set_config('app.tenant_id', $1, true)", [tenantA]);
      await tx.query(
        `INSERT INTO rinovyx_order_financial_snapshots
           (snapshot_id, tenant_id, order_id, currency_code,
            currency_minor_unit_exponent, merchandise_subtotal_minor_units,
            discount_minor_units, tax_minor_units, shipping_minor_units,
            other_charge_minor_units, payable_total_minor_units, calculation_version)
         VALUES ($1::uuid, $2, $3::uuid, 'USD', 2, 0, 0, 0, 0, 0, 0,
                 'legacy-subtotal-only-v1')`,
        [snapshotA, tenantA, orderA]
      );
      const hidden = await tx.query(
        "SELECT snapshot_id FROM rinovyx_order_financial_snapshots WHERE tenant_id = $1",
        [tenantB]
      );
      expect(hidden.rows).toHaveLength(0);
      await tx.query("COMMIT");
    } catch (error) {
      await tx.query("ROLLBACK");
      throw error;
    } finally {
      tx.release();
    }

    const grants = await admin.query<{
      rls_enabled: boolean; rls_forced: boolean;
      can_select: boolean; can_insert: boolean;
      can_update: boolean; can_delete: boolean;
    }>(
      `SELECT c.relrowsecurity AS rls_enabled,
              c.relforcerowsecurity AS rls_forced,
              has_table_privilege($1, c.oid, 'SELECT') AS can_select,
              has_table_privilege($1, c.oid, 'INSERT') AS can_insert,
              has_table_privilege($1, c.oid, 'UPDATE') AS can_update,
              has_table_privilege($1, c.oid, 'DELETE') AS can_delete
         FROM pg_class c
        WHERE c.oid = 'public.rinovyx_order_financial_snapshots'::regclass`,
      [role]
    );
    expect(grants.rows).toEqual([{
      rls_enabled: true, rls_forced: true,
      can_select: true, can_insert: true,
      can_update: false, can_delete: false
    }]);

    await expect(app.query(
      "UPDATE rinovyx_order_financial_snapshots SET calculation_version = 'tampered' WHERE snapshot_id = $1::uuid",
      [snapshotA]
    )).rejects.toThrow(/permission denied/i);
    await expect(app.query(
      "DELETE FROM rinovyx_order_financial_snapshots WHERE snapshot_id = $1::uuid",
      [snapshotA]
    )).rejects.toThrow(/permission denied/i);

    // Keep the second order as a cross-tenant visibility fixture; it has no snapshot.
    expect(orderB).toMatch(/^[0-9a-f-]{36}$/i);
  });

  it("rejects database-owner mutation and requires a snapshot before confirmation", async () => {
    const orderId = await createDraftOrder(tenantA);

    await expect(admin.query(
      `UPDATE orders SET status = 'confirmed', confirmed_at = clock_timestamp()
        WHERE tenant_id = $1 AND order_id = $2::uuid`,
      [tenantA, orderId]
    )).rejects.toThrow(/requires an immutable financial snapshot/i);

    const snapshotId = await insertSnapshot(tenantA, orderId);

    await expect(admin.query(
      `UPDATE rinovyx_order_financial_snapshots
          SET calculation_version = 'tampered'
        WHERE snapshot_id = $1::uuid`,
      [snapshotId]
    )).rejects.toThrow(/snapshots are immutable/i);

    await expect(admin.query(
      "DELETE FROM rinovyx_order_financial_snapshots WHERE snapshot_id = $1::uuid",
      [snapshotId]
    )).rejects.toThrow(/snapshots are immutable/i);

    await expect(admin.query(
      `UPDATE orders SET status = 'confirmed', confirmed_at = clock_timestamp()
        WHERE tenant_id = $1 AND order_id = $2::uuid`,
      [tenantA, orderId]
    )).resolves.toBeDefined();
  });
});
