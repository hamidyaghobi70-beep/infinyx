import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool, type QueryResult } from "pg";

const databaseUrl = process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe = describe.skipIf(!databaseUrl);

postgresDescribe("RINOVYX buyer objection versus deadline-worker PostgreSQL race", () => {
  let admin: Pool;

  beforeAll(() => {
    admin = new Pool({ connectionString: databaseUrl, ssl: false, max: 4 });
  });

  afterAll(async () => {
    await admin?.end();
  });

  async function createExpiredDispatchedOrder(): Promise<{ tenantId: string; orderId: string; tokenHash: Buffer }> {
    const tenantId = `delivery-race-${randomUUID()}`;
    const orderId = randomUUID();
    const tokenHash = randomBytes(32);
    const noticeAt = new Date(Date.now() - 3 * 60 * 60 * 1000);
    const deadlineAt = new Date(noticeAt.getTime() + 2 * 60 * 60 * 1000);

    await admin.query(
      `INSERT INTO public.tenants (id, name, currency_code, currency_minor_unit_exponent)
       VALUES ($1, 'Delivery race fixture', 'USD', 2)`,
      [tenantId]
    );

    const setup = await admin.connect();
    try {
      await setup.query("BEGIN");
      await setup.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      await setup.query(
        `INSERT INTO public.orders
           (order_id, tenant_id, status, currency_code, currency_minor_unit_exponent,
            subtotal_minor_units, total_minor_units, order_origin)
         VALUES ($1::uuid, $2, 'draft', 'USD', 2, 0, 0, 'storefront')`,
        [orderId, tenantId]
      );
      await setup.query(
        `INSERT INTO public.rinovyx_order_financial_snapshots
           (snapshot_id, tenant_id, order_id, currency_code, currency_minor_unit_exponent,
            merchandise_subtotal_minor_units, discount_minor_units, tax_minor_units,
            shipping_minor_units, other_charge_minor_units, payable_total_minor_units,
            calculation_version)
         VALUES ($1::uuid, $2, $3::uuid, 'USD', 2, 0, 0, 0, 0, 0, 0,
                 'legacy-subtotal-only-v1')`,
        [randomUUID(), tenantId, orderId]
      );
      await setup.query(
        `UPDATE public.orders
            SET status = 'confirmed', confirmed_at = clock_timestamp(),
                fulfillment_status = 'dispatched'
          WHERE tenant_id = $1 AND order_id = $2::uuid`,
        [tenantId, orderId]
      );
      await setup.query("COMMIT");
    } catch (error) {
      await setup.query("ROLLBACK");
      throw error;
    } finally {
      setup.release();
    }

    await admin.query(
      `INSERT INTO public.rinovyx_public_order_receipt_confirmations
         (confirmation_id, tenant_id, order_id, token_hash, expires_at)
       VALUES ($1::uuid, $2, $3::uuid, $4, clock_timestamp() + interval '180 days')`,
      [randomUUID(), tenantId, orderId, tokenHash]
    );
    await admin.query(
      `INSERT INTO public.rinovyx_delivery_confirmation_workflows
         (tenant_id, order_id, state, notice_at, deadline_at)
       VALUES ($1, $2::uuid, 'awaiting_buyer', $3, $4)`,
      [tenantId, orderId, noticeAt, deadlineAt]
    );

    return { tenantId, orderId, tokenHash };
  }

  it("serializes the real worker and buyer functions on the order row, preserving a late objection", async () => {
    const { tenantId, orderId, tokenHash } = await createExpiredDispatchedOrder();
    const worker = await admin.connect();
    const buyer = await admin.connect();
    let workerTransactionOpen = false;
    let buyerResponse: Promise<QueryResult<{ status: string; replayed: boolean }>> | undefined;

    try {
      await worker.query("BEGIN");
      workerTransactionOpen = true;
      const workerResult = await worker.query<{ processed: number }>(
        "SELECT public.rinovyx_auto_confirm_expired_delivery_windows(100) AS processed"
      );
      expect(workerResult.rows[0]?.processed).toBeGreaterThanOrEqual(1);

      const buyerPid = (await buyer.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]!.pid;
      buyerResponse = buyer.query<{ status: string; replayed: boolean }>(
        `SELECT result->>'status' AS status, (result->>'replayed')::boolean AS replayed
           FROM (SELECT public.rinovyx_submit_buyer_delivery_response(
             $1::bytea, 'object_delivery', $2
           ) AS result) response`,
        [tokenHash, `buyer-race:${randomUUID()}`]
      );

      let observedOrderLockWait = false;
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const activity = await admin.query<{ wait_event_type: string | null }>(
          "SELECT wait_event_type FROM pg_catalog.pg_stat_activity WHERE pid = $1",
          [buyerPid]
        );
        if (activity.rows[0]?.wait_event_type === "Lock") {
          observedOrderLockWait = true;
          break;
        }
        await new Promise(resolve => setTimeout(resolve, 10));
      }

      expect(observedOrderLockWait).toBe(true);
      await worker.query("COMMIT");
      workerTransactionOpen = false;

      const response = await buyerResponse;
      expect(response.rows[0]).toMatchObject({ status: "late_objection", replayed: false });

      const finalState = await admin.query<{ state: string; event_types: string[]; case_count: string }>(
        `SELECT workflow.state,
                ARRAY(
                  SELECT event.event_type
                    FROM public.rinovyx_delivery_confirmation_events event
                   WHERE event.tenant_id = workflow.tenant_id
                     AND event.order_id = workflow.order_id
                   ORDER BY event.occurred_at, event.event_id
                ) AS event_types,
                (SELECT count(*)::text
                   FROM public.rinovyx_public_order_cases buyer_case
                  WHERE buyer_case.tenant_id = workflow.tenant_id
                    AND buyer_case.order_id = workflow.order_id
                    AND buyer_case.case_type = 'complaint'
                    AND buyer_case.reason_code = 'delivery_issue') AS case_count
           FROM public.rinovyx_delivery_confirmation_workflows workflow
          WHERE workflow.tenant_id = $1 AND workflow.order_id = $2::uuid`,
        [tenantId, orderId]
      );
      expect(finalState.rows[0]?.state).toBe("late_objection");
      expect(finalState.rows[0]?.event_types).toEqual(expect.arrayContaining(["auto_confirmed", "late_objection"]));
      expect(finalState.rows[0]?.case_count).toBe("1");
    } finally {
      if (workerTransactionOpen) await worker.query("ROLLBACK");
      if (buyerResponse) await Promise.allSettled([buyerResponse]);
      worker.release();
      buyer.release();
    }
  }, 30_000);
});
