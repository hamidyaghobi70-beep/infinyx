import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";

const databaseUrl = process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe = describe.skipIf(!databaseUrl);

const evidenceTables = [
  "rinovyx_order_financial_item_allocations",
  "rinovyx_order_financial_discount_evaluations",
  "rinovyx_order_financial_discount_allocations",
  "rinovyx_order_financial_charge_components",
  "rinovyx_order_financial_calculation_audit"
] as const;

postgresDescribe("RINOVYX OFG-02 additive PostgreSQL persistence", () => {
  let admin: Pool;
  let app: Pool;
  let role: string;
  let tenantId: string;
  let tenantB: string;
  let orderId: string;
  let snapshotId: string;
  let userId: string;

  beforeAll(async () => {
    admin = new Pool({ connectionString: databaseUrl, ssl: false });
    role = `rinovyx_ofg02_test_${randomUUID().replaceAll("-", "")}`;
    tenantId = `ofg02-${randomUUID()}`;
    tenantB = `ofg02-other-${randomUUID()}`;
    orderId = randomUUID();
    snapshotId = randomUUID();
    userId = randomUUID();
    const productId = randomUUID();
    const orderItemId = randomUUID();
    const password = randomBytes(32).toString("hex");

    await admin.query(
      `CREATE ROLE ${role} LOGIN PASSWORD '${password}' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`
    );
    await admin.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
    await admin.query(`GRANT infinyx_app TO ${role}`);

    await admin.query(`INSERT INTO users (id) VALUES ($1::uuid)`, [userId]);
    await admin.query(
      `INSERT INTO tenants (id, name, currency_code, currency_minor_unit_exponent)
       VALUES ($1, 'OFG02 Synthetic Tenant', 'USD', 2)`,
      [tenantId]
    );
    await admin.query(`INSERT INTO tenants (id, name) VALUES ($1, 'OFG02 Other Synthetic Tenant')`, [tenantB]);
    await admin.query(
      `INSERT INTO products
         (product_id, tenant_id, name, price_minor_units)
       VALUES ($1::uuid, $2, 'Synthetic OFG02 Item', 1000)`,
      [productId, tenantId]
    );

    const setup = await admin.connect();
    try {
      await setup.query("BEGIN");
      await setup.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      await setup.query(
        `INSERT INTO orders
           (order_id, tenant_id, status, currency_code, currency_minor_unit_exponent,
            subtotal_minor_units, total_minor_units)
         VALUES ($1::uuid, $2, 'draft', 'USD', 2, 1000, 1000)`,
        [orderId, tenantId]
      );
      await setup.query(
        `INSERT INTO order_items
           (order_item_id, tenant_id, order_id, product_id, product_name_snapshot,
            quantity, unit_price_minor_units, line_total_minor_units,
            currency_code, currency_minor_unit_exponent)
         VALUES ($1::uuid, $2, $3::uuid, $4::uuid, 'Synthetic OFG02 Item',
                 1, 1000, 1000, 'USD', 2)`,
        [orderItemId, tenantId, orderId, productId]
      );
      await setup.query("COMMIT");
    } catch (error) {
      await setup.query("ROLLBACK");
      throw error;
    } finally {
      setup.release();
    }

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

  it("applies child evidence before the immutable header and reconciles at header insert", async () => {
    const tx = await app.connect();
    try {
      await tx.query("BEGIN");
      await tx.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);

      await tx.query(
        `INSERT INTO rinovyx_order_financial_item_allocations
           (allocation_id, tenant_id, order_id, snapshot_id, order_item_id,
            gross_minor_units, discount_minor_units, net_merchandise_minor_units,
            currency_code, currency_minor_unit_exponent, calculation_version)
         VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5::uuid,
                 1000, 100, 900, 'USD', 2, 'ofg-02-deterministic-v1')`,
        [randomUUID(), tenantId, orderId, snapshotId, (await admin.query(
          "SELECT order_item_id FROM order_items WHERE tenant_id = $1 AND order_id = $2::uuid",
          [tenantId, orderId]
        )).rows[0].order_item_id]
      );

      await tx.query(
        `INSERT INTO rinovyx_order_financial_discount_evaluations
           (evaluation_id, tenant_id, order_id, snapshot_id, evaluation_status,
            discount_id, amount_minor_units, stacking_order, policy_version,
            evidence_ref, currency_code, currency_minor_unit_exponent)
         VALUES ($1::uuid, $2, $3::uuid, $4::uuid, 'evaluated_with_discounts',
                 'DISCOUNT-A', 100, 1, 'discount-stacking-v1', 'synthetic-discount-evaluation',
                 'USD', 2)`,
        [randomUUID(), tenantId, orderId, snapshotId]
      );

      await tx.query("SAVEPOINT duplicate_discount_stack_position");
      await expect(tx.query(
        `INSERT INTO rinovyx_order_financial_discount_evaluations
           (evaluation_id, tenant_id, order_id, snapshot_id, evaluation_status,
            discount_id, amount_minor_units, stacking_order, policy_version,
            evidence_ref, currency_code, currency_minor_unit_exponent)
         VALUES ($1::uuid, $2, $3::uuid, $4::uuid, 'evaluated_with_discounts',
                 'DISCOUNT-B', 1, 1, 'discount-stacking-v1', 'duplicate-stack-position',
                 'USD', 2)`,
        [randomUUID(), tenantId, orderId, snapshotId]
      )).rejects.toThrow(/duplicate key|unique constraint/i);
      await tx.query("ROLLBACK TO SAVEPOINT duplicate_discount_stack_position");

      await tx.query(
        `INSERT INTO rinovyx_order_financial_discount_allocations
           (discount_allocation_id, tenant_id, order_id, snapshot_id, discount_id,
            order_item_id, eligible, allocated_minor_units, remainder_numerator,
            remainder_rank, allocation_algorithm)
         SELECT $1::uuid, $2, $3::uuid, $4::uuid, 'DISCOUNT-A',
                order_item_id, true, 100, 0, 1, 'largest-remainder-item-id-v1'
           FROM rinovyx_order_financial_item_allocations
          WHERE tenant_id = $2 AND order_id = $3::uuid AND snapshot_id = $4::uuid`,
        [randomUUID(), tenantId, orderId, snapshotId]
      );

      for (const [kind, componentId] of [
        ["tax", "tax-none"],
        ["shipping", "shipping-none"],
        ["other", "other-none"]
      ] as const) {
        await tx.query(
          `INSERT INTO rinovyx_order_financial_charge_components
             (component_row_id, tenant_id, order_id, snapshot_id, component_id,
              component_kind, component_state, amount_minor_units, payable,
              currency_code, currency_minor_unit_exponent, evidence_ref, policy_version)
           VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5, $6,
                   'NOT_APPLICABLE', NULL, false, 'USD', 2, $7, 'charge-policy-v1')`,
          [randomUUID(), tenantId, orderId, snapshotId, componentId, kind, `${kind}-not-applicable`]
        );
      }

      await tx.query(
        `INSERT INTO rinovyx_order_financial_calculation_audit
           (audit_id, tenant_id, order_id, snapshot_id, calculation_version,
            discount_stacking_policy_version, discount_allocation_algorithm,
            input_digest, output_digest, actor_user_id, correlation_id)
         VALUES ($1::uuid, $2, $3::uuid, $4::uuid, 'ofg-02-deterministic-v1',
                 'discount-stacking-v1', 'largest-remainder-item-id-v1',
                 'opaque-input-digest', 'opaque-output-digest', NULL, $5)`,
        [randomUUID(), tenantId, orderId, snapshotId, randomUUID()]
      );

      await tx.query(
        `INSERT INTO rinovyx_order_financial_snapshots
           (snapshot_id, tenant_id, order_id, currency_code,
            currency_minor_unit_exponent, merchandise_subtotal_minor_units,
            discount_minor_units, tax_minor_units, shipping_minor_units,
            other_charge_minor_units, payable_total_minor_units, calculation_version,
            completeness, discount_allocation_algorithm, discount_stacking_policy_version)
         VALUES ($1::uuid, $2, $3::uuid, 'USD', 2, 1000, 100, 0, 0, 0, 900,
                 'ofg-02-deterministic-v1', 'COMPLETE',
                 'largest-remainder-item-id-v1', 'discount-stacking-v1')`,
        [snapshotId, tenantId, orderId]
      );

      await tx.query("COMMIT");
    } catch (error) {
      await tx.query("ROLLBACK");
      throw error;
    } finally {
      tx.release();
    }

    const stored = await admin.query(
      `SELECT completeness, calculation_version, payable_total_minor_units
         FROM rinovyx_order_financial_snapshots
        WHERE tenant_id = $1 AND snapshot_id = $2::uuid`,
      [tenantId, snapshotId]
    );
    expect(stored.rows).toEqual([{
      completeness: "COMPLETE",
      calculation_version: "ofg-02-deterministic-v1",
      payable_total_minor_units: "900"
    }]);
  });

  it("forces tenant RLS and grants only SELECT/INSERT on all five new tables", async () => {
    for (const table of evidenceTables) {
      const result = await admin.query(
        `SELECT c.relrowsecurity AS rls_enabled,
                c.relforcerowsecurity AS rls_forced,
                has_table_privilege('infinyx_app', c.oid, 'SELECT') AS can_select,
                has_table_privilege('infinyx_app', c.oid, 'INSERT') AS can_insert,
                has_table_privilege('infinyx_app', c.oid, 'UPDATE') AS can_update,
                has_table_privilege('infinyx_app', c.oid, 'DELETE') AS can_delete,
                has_table_privilege('infinyx_app', c.oid, 'TRUNCATE') AS can_truncate
           FROM pg_class c
          WHERE c.oid = ('public.' || $1)::regclass`,
        [table]
      );
      expect(result.rows).toEqual([{
        rls_enabled: true,
        rls_forced: true,
        can_select: true,
        can_insert: true,
        can_update: false,
        can_delete: false,
        can_truncate: false
      }]);
    }

    const legacy = await admin.query(
      `SELECT relrowsecurity, relforcerowsecurity
         FROM pg_class
        WHERE oid = 'public.rinovyx_order_financial_snapshots'::regclass`
    );
    expect(legacy.rows).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }]);
  });

  it("isolates OFG-02 evidence rows across tenant contexts", async () => {
    const tx = await app.connect();
    try {
      await tx.query("BEGIN");
      await tx.query("SELECT set_config('app.tenant_id', $1, true)", [tenantB]);
      const hidden = await tx.query(
        "SELECT snapshot_id FROM rinovyx_order_financial_item_allocations WHERE snapshot_id = $1::uuid",
        [snapshotId]
      );
      expect(hidden.rows).toHaveLength(0);
      await expect(tx.query(
        `INSERT INTO rinovyx_order_financial_item_allocations
           (allocation_id, tenant_id, order_id, snapshot_id, order_item_id,
            gross_minor_units, discount_minor_units, net_merchandise_minor_units,
            currency_code, currency_minor_unit_exponent, calculation_version)
         VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5::uuid,
                 1000, 0, 1000, 'USD', 2, 'ofg-02-deterministic-v1')`,
        [randomUUID(), tenantId, orderId, snapshotId, randomUUID()]
      )).rejects.toThrow();
      await tx.query("ROLLBACK");
    } catch (error) {
      await tx.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      tx.release();
    }
  });

  it("rejects evidence appended after the immutable snapshot header", async () => {
    const tx = await admin.connect();
    try {
      await tx.query("BEGIN");
      await tx.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      await expect(tx.query(
        `INSERT INTO rinovyx_order_financial_item_allocations
           (allocation_id, tenant_id, order_id, snapshot_id, order_item_id,
            gross_minor_units, discount_minor_units, net_merchandise_minor_units,
            currency_code, currency_minor_unit_exponent, calculation_version)
         VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5::uuid,
                 1000, 100, 900, 'USD', 2, 'ofg-02-deterministic-v1')`,
        [randomUUID(), tenantId, orderId, snapshotId, randomUUID()]
      )).rejects.toThrow(/cannot be appended after snapshot header/i);
      await tx.query("ROLLBACK");
    } catch (error) {
      await tx.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      tx.release();
    }
  });


  it("validates receipt payable provenance and commission net-merchandise provenance", async () => {
    const tx = await admin.connect();
    const receiptId = randomUUID();
    const assessmentId = randomUUID();
    try {
      await tx.query("BEGIN");
      await tx.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      await tx.query(
        `UPDATE orders SET status = 'confirmed', confirmed_at = clock_timestamp()
          WHERE tenant_id = $1 AND order_id = $2::uuid`,
        [tenantId, orderId]
      );

      await tx.query(
        `INSERT INTO rinovyx_order_payment_receipts
           (receipt_id, tenant_id, order_id, amount_minor_units, currency_code,
            currency_minor_unit_exponent, recorded_by_user_id, idempotency_key,
            financial_snapshot_id, calculation_version)
         VALUES ($1::uuid, $2, $3::uuid, 900, 'USD', 2, $4::uuid, $5, $6::uuid,
                 'ofg-02-deterministic-v1')`,
        [receiptId, tenantId, orderId, userId, `receipt-${randomUUID()}`, snapshotId]
      );

      await tx.query("SAVEPOINT wrong_receipt_payable");
      await expect(tx.query(
        `INSERT INTO rinovyx_order_payment_receipts
           (receipt_id, tenant_id, order_id, amount_minor_units, currency_code,
            currency_minor_unit_exponent, recorded_by_user_id, idempotency_key,
            financial_snapshot_id, calculation_version)
         VALUES ($1::uuid, $2, $3::uuid, 1000, 'USD', 2, $4::uuid, $5, $6::uuid,
                 'ofg-02-deterministic-v1')`,
        [randomUUID(), tenantId, orderId, userId, `wrong-${randomUUID()}`, snapshotId]
      )).rejects.toThrow(/match its immutable financial snapshot payable/i);
      await tx.query("ROLLBACK TO SAVEPOINT wrong_receipt_payable");

      await tx.query(
        `INSERT INTO rinovyx_commission_assessments
           (assessment_id, tenant_id, order_id, campaign_id, currency_code,
            currency_minor_unit_exponent, eligible_net_minor_units, rate_bps,
            commission_minor_units, settlement_date, state,
            financial_snapshot_id, calculation_version)
         VALUES ($1::uuid, $2, $3::uuid, NULL, 'USD', 2, 900, 0, 0,
                 DATE '2026-12-10', 'payable', $4::uuid, 'ofg-02-deterministic-v1')`,
        [assessmentId, tenantId, orderId, snapshotId]
      );

      await tx.query("SAVEPOINT wrong_commission_net");
      await expect(tx.query(
        `INSERT INTO rinovyx_commission_assessments
           (assessment_id, tenant_id, order_id, campaign_id, currency_code,
            currency_minor_unit_exponent, eligible_net_minor_units, rate_bps,
            commission_minor_units, settlement_date, state,
            financial_snapshot_id, calculation_version)
         VALUES ($1::uuid, $2, $3::uuid, NULL, 'USD', 2, 1000, 0, 0,
                 DATE '2026-12-10', 'payable', $4::uuid, 'ofg-02-deterministic-v1')`,
        [randomUUID(), tenantId, orderId, snapshotId]
      )).rejects.toThrow(/does not reconcile to item-level net merchandise/i);
      await tx.query("ROLLBACK TO SAVEPOINT wrong_commission_net");
      await tx.query("COMMIT");
    } catch (error) {
      await tx.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      tx.release();
    }
  });


  it("preserves legacy subtotal-only receipt and commission semantics", async () => {
    const tx = await admin.connect();
    const legacyOrderId = randomUUID();
    const legacySnapshotId = randomUUID();
    const legacyItemId = randomUUID();
    const legacyReceiptId = randomUUID();
    const legacyAssessmentId = randomUUID();
    try {
      await tx.query("BEGIN");
      await tx.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      const products = await tx.query<{ product_id: string }>(
        "SELECT product_id::text AS product_id FROM products WHERE tenant_id = $1 LIMIT 1",
        [tenantId]
      );
      const productId = products.rows[0]?.product_id;
      if (!productId) throw new Error("Synthetic legacy product is missing");

      await tx.query(
        `INSERT INTO orders
           (order_id, tenant_id, status, currency_code, currency_minor_unit_exponent,
            subtotal_minor_units, total_minor_units)
         VALUES ($1::uuid, $2, 'draft', 'USD', 2, 500, 500)`,
        [legacyOrderId, tenantId]
      );
      await tx.query(
        `INSERT INTO order_items
           (order_item_id, tenant_id, order_id, product_id, product_name_snapshot,
            quantity, unit_price_minor_units, line_total_minor_units,
            currency_code, currency_minor_unit_exponent)
         VALUES ($1::uuid, $2, $3::uuid, $4::uuid, 'Legacy Synthetic Item',
                 1, 500, 500, 'USD', 2)`,
        [legacyItemId, tenantId, legacyOrderId, productId]
      );
      await tx.query(
        `INSERT INTO rinovyx_order_financial_snapshots
           (snapshot_id, tenant_id, order_id, currency_code,
            currency_minor_unit_exponent, merchandise_subtotal_minor_units,
            discount_minor_units, tax_minor_units, shipping_minor_units,
            other_charge_minor_units, payable_total_minor_units, calculation_version)
         VALUES ($1::uuid, $2, $3::uuid, 'USD', 2, 500, 0, 0, 0, 0, 500,
                 'legacy-subtotal-only-v1')`,
        [legacySnapshotId, tenantId, legacyOrderId]
      );
      await tx.query(
        `UPDATE orders SET status = 'confirmed', confirmed_at = clock_timestamp()
          WHERE tenant_id = $1 AND order_id = $2::uuid`,
        [tenantId, legacyOrderId]
      );
      await tx.query(
        `INSERT INTO rinovyx_order_payment_receipts
           (receipt_id, tenant_id, order_id, amount_minor_units, currency_code,
            currency_minor_unit_exponent, recorded_by_user_id, idempotency_key,
            financial_snapshot_id, calculation_version)
         VALUES ($1::uuid, $2, $3::uuid, 500, 'USD', 2, $4::uuid, $5, $6::uuid,
                 'legacy-subtotal-only-v1')`,
        [legacyReceiptId, tenantId, legacyOrderId, userId, `legacy-${randomUUID()}`, legacySnapshotId]
      );
      await tx.query(
        `INSERT INTO rinovyx_commission_assessments
           (assessment_id, tenant_id, order_id, campaign_id, currency_code,
            currency_minor_unit_exponent, eligible_net_minor_units, rate_bps,
            commission_minor_units, settlement_date, state,
            financial_snapshot_id, calculation_version)
         VALUES ($1::uuid, $2, $3::uuid, NULL, 'USD', 2, 500, 0, 0,
                 DATE '2026-12-10', 'payable', $4::uuid, 'legacy-subtotal-only-v1')`,
        [legacyAssessmentId, tenantId, legacyOrderId, legacySnapshotId]
      );
      await tx.query("COMMIT");
    } catch (error) {
      await tx.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      tx.release();
    }
  });

  it("rejects mutation of immutable OFG-02 evidence", async () => {
    await expect(admin.query(
      `UPDATE rinovyx_order_financial_item_allocations
          SET discount_minor_units = 1
        WHERE tenant_id = $1 AND snapshot_id = $2::uuid`,
      [tenantId, snapshotId]
    )).rejects.toThrow(/financial evidence is immutable/i);

    await expect(admin.query(
      `DELETE FROM rinovyx_order_financial_calculation_audit
        WHERE tenant_id = $1 AND snapshot_id = $2::uuid`,
      [tenantId, snapshotId]
    )).rejects.toThrow(/financial evidence is immutable/i);
  });
});
