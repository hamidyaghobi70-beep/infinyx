import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { Pool } from "pg";

const databaseUrl = process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe = describe.skipIf(!databaseUrl);

postgresDescribe("RINOVYX private storefront buyer contacts", () => {
  const adminPool = new Pool({ connectionString: databaseUrl, max: 2 });
  afterAll(async () => { await adminPool.end(); });

  it("redacts website buyer details from seller-visible customers and preserves them privately", async () => {
    const tenantId = `buyer-privacy-${randomUUID()}`;
    const customerId = randomUUID();
    try {
      await adminPool.query(
        "INSERT INTO public.tenants (id, name) VALUES ($1, $2)",
        [tenantId, "Buyer privacy integration test"]
      );
      await adminPool.query(
        `INSERT INTO public.customers
          (customer_id, tenant_id, record_type, name, email, phone, source, notes)
         VALUES ($1::uuid, $2, 'customer', $3, $4, $5, 'website', $6)`,
        [customerId, tenantId, "Buyer Example", "buyer@example.test", "+989121234567", "Private delivery note"]
      );

      const sellerView = await adminPool.query(
        `SELECT name, email, phone, notes
           FROM public.customers
          WHERE tenant_id = $1 AND customer_id = $2::uuid`,
        [tenantId, customerId]
      );
      expect(sellerView.rows).toEqual([{
        name: "خریدار خصوصی", email: null, phone: null, notes: null
      }]);

      const privateView = await adminPool.query(
        `SELECT buyer_name, buyer_email, buyer_phone, buyer_notes
           FROM public.rinovyx_private_buyer_contacts
          WHERE tenant_id = $1 AND customer_id = $2::uuid`,
        [tenantId, customerId]
      );
      expect(privateView.rows).toEqual([{
        buyer_name: "Buyer Example",
        buyer_email: "buyer@example.test",
        buyer_phone: "+989121234567",
        buyer_notes: "Private delivery note"
      }]);
    } finally {
      await adminPool.query("DELETE FROM public.tenants WHERE id = $1", [tenantId]);
    }
  });

  it("prevents seller-side updates from restoring website buyer PII", async () => {
    const tenantId = `buyer-privacy-update-${randomUUID()}`;
    const customerId = randomUUID();
    try {
      await adminPool.query(
        "INSERT INTO public.tenants (id, name) VALUES ($1, $2)",
        [tenantId, "Buyer privacy update test"]
      );
      await adminPool.query(
        `INSERT INTO public.customers
          (customer_id, tenant_id, record_type, name, email, phone, source)
         VALUES ($1::uuid, $2, 'customer', 'Original Buyer', 'original@example.test', '+989121111111', 'website')`,
        [customerId, tenantId]
      );
      await adminPool.query(
        `UPDATE public.customers
            SET name = 'Leaked Buyer', email = 'leaked@example.test',
                phone = '+989129999999', notes = 'attempted leak'
          WHERE tenant_id = $1 AND customer_id = $2::uuid`,
        [tenantId, customerId]
      );
      const result = await adminPool.query(
        `SELECT name, email, phone, notes FROM public.customers
          WHERE tenant_id = $1 AND customer_id = $2::uuid`,
        [tenantId, customerId]
      );
      expect(result.rows).toEqual([{
        name: "خریدار خصوصی", email: null, phone: null, notes: null
      }]);
    } finally {
      await adminPool.query("DELETE FROM public.tenants WHERE id = $1", [tenantId]);
    }
  });

  it("keeps the private contact table inaccessible to the runtime seller role", async () => {
    const result = await adminPool.query(`
      SELECT relation.relrowsecurity AS rls_enabled,
             relation.relforcerowsecurity AS rls_forced,
             has_table_privilege('infinyx_app', relation.oid, 'SELECT') AS can_select,
             has_table_privilege('infinyx_app', relation.oid, 'INSERT') AS can_insert,
             has_table_privilege('infinyx_app', relation.oid, 'UPDATE') AS can_update
        FROM pg_class relation
       WHERE relation.oid = 'public.rinovyx_private_buyer_contacts'::regclass
    `);
    expect(result.rows).toEqual([{
      rls_enabled: true, rls_forced: true,
      can_select: false, can_insert: false, can_update: false
    }]);
  });
});
