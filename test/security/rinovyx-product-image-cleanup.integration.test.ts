import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";

const databaseUrl = process.env.INFINYX_POSTGRES_INTEGRATION_URL ?? process.env.DATABASE_URL;
const postgresDescribe = describe.skipIf(!databaseUrl);

postgresDescribe("RINOVYX private product image cleanup PostgreSQL controls", () => {
  let admin: Pool;
  beforeAll(() => {
    if (!databaseUrl) throw new Error("PostgreSQL integration database URL is required.");
    admin = new Pool({ connectionString: databaseUrl, ssl: false, max: 3 });
  });
  afterAll(async () => { await admin?.end(); });

  it("allows only the isolated worker role to claim and complete durable cleanup", async () => {
    // The broader PostgreSQL RLS suite can enqueue cleanup work earlier in
    // this same disposable database. Isolate this one-row claim assertion.
    await admin.query("DELETE FROM public.rinovyx_product_image_cleanup_jobs");
    const objectKey = `product-images/${randomUUID()}`;
    const productId = randomUUID();
    const inserted = await admin.query<{ cleanup_id: string }>(
      `INSERT INTO public.rinovyx_product_image_cleanup_jobs
        (tenant_id,product_id,object_key,reason_code)
       VALUES ('integration-tenant',$1::uuid,$2,'upload_verification_failed')
       RETURNING cleanup_id`,
      [productId, objectKey]
    );
    const cleanupId = inserted.rows[0]!.cleanup_id;
    const worker = await admin.connect();
    let open = false;
    try {
      await worker.query("SET SESSION AUTHORIZATION rinovyx_financial_worker");
      await worker.query("BEGIN");
      open = true;
      const claim = await worker.query<{ cleanup_id: string; object_key: string; claim_token: string }>(
        "SELECT * FROM public.rinovyx_claim_product_image_cleanup(1)"
      );
      expect(claim.rows).toHaveLength(1);
      expect(claim.rows[0]?.cleanup_id).toBe(cleanupId);
      expect(claim.rows[0]?.object_key).toBe(objectKey);
      const finished = await worker.query<{ recorded: boolean }>(
        "SELECT public.rinovyx_finish_product_image_cleanup($1::uuid,$2::uuid,true,NULL) AS recorded",
        [cleanupId, claim.rows[0]!.claim_token]
      );
      expect(finished.rows[0]?.recorded).toBe(true);
      await worker.query("COMMIT");
      open = false;
      await worker.query("RESET SESSION AUTHORIZATION");
      const state = await admin.query<{ status: string; attempts: number }>(
        "SELECT status,attempts FROM public.rinovyx_product_image_cleanup_jobs WHERE cleanup_id=$1::uuid",
        [cleanupId]
      );
      expect(state.rows[0]).toEqual({ status: "completed", attempts: 1 });
    } finally {
      if (open) await worker.query("ROLLBACK").catch(() => undefined);
      await worker.query("RESET SESSION AUTHORIZATION").catch(() => undefined);
      worker.release();
      await admin.query("DELETE FROM public.rinovyx_product_image_cleanup_jobs WHERE cleanup_id=$1::uuid", [cleanupId]);
    }
  });

  it("denies direct app-role access to cleanup queue and worker functions", async () => {
    const result = await admin.query<{
      select_allowed: boolean;
      insert_allowed: boolean;
      update_allowed: boolean;
      delete_allowed: boolean;
      claim_allowed: boolean;
      finish_allowed: boolean;
    }>(
      `SELECT
        has_table_privilege('infinyx_app','public.rinovyx_product_image_cleanup_jobs','SELECT') AS select_allowed,
        has_table_privilege('infinyx_app','public.rinovyx_product_image_cleanup_jobs','INSERT') AS insert_allowed,
        has_table_privilege('infinyx_app','public.rinovyx_product_image_cleanup_jobs','UPDATE') AS update_allowed,
        has_table_privilege('infinyx_app','public.rinovyx_product_image_cleanup_jobs','DELETE') AS delete_allowed,
        has_function_privilege('infinyx_app','public.rinovyx_claim_product_image_cleanup(integer)','EXECUTE') AS claim_allowed,
        has_function_privilege('infinyx_app','public.rinovyx_finish_product_image_cleanup(uuid,uuid,boolean,text)','EXECUTE') AS finish_allowed`
    );
    expect(result.rows[0]).toEqual({
      select_allowed: false,
      insert_allowed: false,
      update_allowed: false,
      delete_allowed: false,
      claim_allowed: false,
      finish_allowed: false
    });
  });
});
