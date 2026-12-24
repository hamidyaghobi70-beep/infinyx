import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool, type PoolClient } from "pg";

const databaseUrl = process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe = describe.skipIf(!databaseUrl);

postgresDescribe("RINOVYX buyer saved-item PostgreSQL isolation", () => {
  let admin: Pool;

  beforeAll(async () => {
    if (!databaseUrl) throw new Error("PostgreSQL integration database URL is required.");
    admin = new Pool({ connectionString: databaseUrl, ssl: false, max: 3 });
  }, 30_000);

  afterAll(async () => { await admin?.end(); });

  async function asBuyer<T>(userId: string, work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await admin.connect();
    let open = false;
    try {
      await client.query("BEGIN");
      open = true;
      await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
      await client.query("SET LOCAL ROLE infinyx_app");
      const result = await work(client);
      await client.query("COMMIT");
      open = false;
      return result;
    } catch (error) {
      if (open) await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  it("saves public cross-seller items idempotently and isolates every buyer's list", async () => {
    const buyerA = randomUUID();
    const buyerB = randomUUID();
    const tenantId = `saved-items-${randomUUID()}`;
    const productId = randomUUID();
    const slug = `saved-${randomUUID().replace(/-/gu, "").slice(0, 24)}`;
    const sku = `SAVED-${randomUUID()}`;

    await admin.query("INSERT INTO public.users(id) VALUES ($1::uuid),($2::uuid)", [buyerA, buyerB]);
    await admin.query(
      `INSERT INTO public.tenants(id,name,currency_code,currency_minor_unit_exponent)
       VALUES ($1,'Saved-items integration','IRR',0)`,
      [tenantId]
    );
    await admin.query(
      `UPDATE public.tenants
          SET storefront_slug=$2,storefront_status='published',storefront_published_at=clock_timestamp()
        WHERE id=$1`,
      [tenantId, slug]
    );
    await admin.query(
      `INSERT INTO public.products(
         product_id,tenant_id,name,description,sku,price_minor_units,category_code,
         availability_status,stock_quantity
       ) VALUES ($1::uuid,$2,'Public integration product','Public description',$3,125000,
         'books_stationery_cultural','active',5)`,
      [productId, tenantId, sku]
    );

    try {
      const first = await asBuyer(buyerA, async client => {
        const saved = await client.query<{ result: { kind: string } }>(
          "SELECT public.rinovyx_save_buyer_product($1::uuid) AS result", [productId]
        );
        const followed = await client.query<{ result: { kind: string } }>(
          "SELECT public.rinovyx_save_buyer_seller($1::text) AS result", [slug]
        );
        return { saved: saved.rows[0]!.result.kind, followed: followed.rows[0]!.result.kind };
      });
      expect(first).toEqual({ saved: "saved", followed: "saved" });

      const replay = await asBuyer(buyerA, async client => {
        const saved = await client.query<{ result: { kind: string } }>(
          "SELECT public.rinovyx_save_buyer_product($1::uuid) AS result", [productId]
        );
        const followed = await client.query<{ result: { kind: string } }>(
          "SELECT public.rinovyx_save_buyer_seller($1::text) AS result", [slug]
        );
        return { saved: saved.rows[0]!.result.kind, followed: followed.rows[0]!.result.kind };
      });
      expect(replay).toEqual({ saved: "already_saved", followed: "already_saved" });

      const isolated = await asBuyer(buyerB, async client => {
        const result = await client.query<{ result: { products: unknown[]; sellers: unknown[] } }>(
          "SELECT public.rinovyx_list_buyer_saved_items(50) AS result"
        );
        return result.rows[0]!.result;
      });
      expect(isolated).toEqual({ products: [], sellers: [], limit: 50 });

      const ownerView = await asBuyer(buyerA, async client => {
        const result = await client.query<{ result: { products: Array<{ productId: string; storeSlug: string }>; sellers: Array<{ storeSlug: string }> } }>(
          "SELECT public.rinovyx_list_buyer_saved_items(50) AS result"
        );
        return result.rows[0]!.result;
      });
      expect(ownerView.products).toHaveLength(1);
      expect(ownerView.products[0]).toMatchObject({ productId, storeSlug: slug });
      expect(ownerView.sellers).toEqual([expect.objectContaining({ storeSlug: slug })]);

      await expect(asBuyer(buyerA, client =>
        client.query("SELECT * FROM public.rinovyx_buyer_saved_products")
      )).rejects.toThrow(/permission denied/iu);

      const executorColumns = await admin.query<{
        can_read_store_name: boolean;
        can_read_store_slug: boolean;
        can_read_public_email: boolean;
        can_read_public_phone: boolean;
        can_read_website: boolean;
        can_update_products: boolean;
        can_update_tenants: boolean;
      }>(
        `SELECT
           has_column_privilege('infinyx_rinovyx_buyer_engagement_executor','public.tenants','name','SELECT') AS can_read_store_name,
           has_column_privilege('infinyx_rinovyx_buyer_engagement_executor','public.tenants','storefront_slug','SELECT') AS can_read_store_slug,
           has_column_privilege('infinyx_rinovyx_buyer_engagement_executor','public.tenants','public_business_email','SELECT') AS can_read_public_email,
           has_column_privilege('infinyx_rinovyx_buyer_engagement_executor','public.tenants','public_business_phone','SELECT') AS can_read_public_phone,
           has_column_privilege('infinyx_rinovyx_buyer_engagement_executor','public.tenants','website_url','SELECT') AS can_read_website,
           has_table_privilege('infinyx_rinovyx_buyer_engagement_executor','public.products','UPDATE') AS can_update_products,
           has_table_privilege('infinyx_rinovyx_buyer_engagement_executor','public.tenants','UPDATE') AS can_update_tenants`
      );
      expect(executorColumns.rows).toEqual([{
        can_read_store_name: true,
        can_read_store_slug: true,
        can_read_public_email: false,
        can_read_public_phone: false,
        can_read_website: false,
        can_update_products: false,
        can_update_tenants: false
      }]);

      await asBuyer(buyerA, async client => {
        await client.query("SELECT public.rinovyx_unsave_buyer_product($1::uuid)", [productId]);
        await client.query("SELECT public.rinovyx_unsave_buyer_seller($1::text)", [tenantId]);
        return true;
      });
    } finally {
      await admin.query("DELETE FROM public.rinovyx_buyer_saved_products WHERE buyer_user_id = ANY($1::uuid[])", [[buyerA, buyerB]]);
      await admin.query("DELETE FROM public.rinovyx_buyer_saved_sellers WHERE buyer_user_id = ANY($1::uuid[])", [[buyerA, buyerB]]);
      await admin.query("DELETE FROM public.rinovyx_agentic_engine_quota_policies WHERE tenant_id=$1", [tenantId]);
      await admin.query("DELETE FROM public.products WHERE tenant_id=$1 AND product_id=$2::uuid", [tenantId, productId]);
      await admin.query("DELETE FROM public.tenants WHERE id=$1", [tenantId]);
      // Account-security state and its audit events are intentionally immutable; the isolated CI database is discarded after this test.
    }
  });
});
