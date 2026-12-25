import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool, type QueryResult } from "pg";

const databaseUrl = process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe = describe.skipIf(!databaseUrl);

postgresDescribe("RINOVYX buyer objection versus deadline-worker PostgreSQL race", () => {
  let admin: Pool;
  let runtime: Pool;
  let runtimeRole: string;
  let runtimePassword: string;

  beforeAll(async () => {
    admin = new Pool({ connectionString: databaseUrl, ssl: false, max: 6 });
    runtimeRole = `rinovyx_delivery_race_${randomUUID().replaceAll("-", "")}`;
    runtimePassword = randomBytes(32).toString("hex");
    await admin.query(`CREATE ROLE ${runtimeRole} LOGIN INHERIT PASSWORD '${runtimePassword}'`);
    await admin.query(`GRANT infinyx_app TO ${runtimeRole}`);
    await admin.query(`GRANT INSERT ON public.orders TO ${runtimeRole}`);
    await admin.query(`GRANT SELECT ON public.customers TO ${runtimeRole}`);
    await admin.query(`
      CREATE OR REPLACE FUNCTION public.test_rinovyx_create_delivery_race_order(
        requested_order_id uuid, requested_tenant_id text, requested_customer_id uuid,
        requested_proof_digest text
      ) RETURNS void
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = pg_catalog, public
      SET row_security = off
      AS $fixture$
      BEGIN
        PERFORM set_config('app.rinovyx_order_intent_authorized', 'v1', true);
        PERFORM set_config('app.rinovyx_attribution_proof_digest', requested_proof_digest, true);
        INSERT INTO public.orders
          (order_id, tenant_id, customer_id, status, confirmed_at, currency_code,
           currency_minor_unit_exponent, subtotal_minor_units, total_minor_units,
           order_origin, fulfillment_status)
        VALUES (requested_order_id, requested_tenant_id, requested_customer_id,
                'confirmed', clock_timestamp(), 'USD', 2, 0, 0, 'storefront', 'dispatched');
        PERFORM set_config('app.rinovyx_attribution_proof_digest', '', true);
        PERFORM set_config('app.rinovyx_order_intent_authorized', '', true);
      END;
      $fixture$
    `);
    await admin.query(`GRANT EXECUTE ON FUNCTION public.test_rinovyx_create_delivery_race_order(uuid,text,uuid,text) TO ${runtimeRole}`);
    const parsedDatabaseUrl = new URL(databaseUrl);
    runtime = new Pool({
      host: parsedDatabaseUrl.hostname,
      port: parsedDatabaseUrl.port ? Number(parsedDatabaseUrl.port) : 5432,
      database: decodeURIComponent(parsedDatabaseUrl.pathname.slice(1)),
      user: runtimeRole,
      password: runtimePassword,
      ssl: false,
      max: 2
    });
  });

  afterAll(async () => {
    await runtime?.end();
    await admin?.query("DROP FUNCTION IF EXISTS public.test_rinovyx_create_delivery_race_order(uuid,text,uuid,text)");
    if (runtimeRole) {
      await admin.query(`REVOKE infinyx_app FROM ${runtimeRole}`);
      await admin.query(`REVOKE INSERT ON public.orders FROM ${runtimeRole}`);
      await admin.query(`REVOKE SELECT ON public.customers FROM ${runtimeRole}`);
      await admin.query(`DROP ROLE ${runtimeRole}`);
    }
    await admin?.end();
  });

  async function createExpiredDispatchedOrder(expired = true, existingTenantId?: string): Promise<{ tenantId: string; orderId: string; tokenHash: Buffer; sellerUserId: string }> {
    const tenantId = existingTenantId ?? `delivery-race-${randomUUID()}`;
    const orderId = randomUUID();
    const customerId = randomUUID();
    const sellerUserId = randomUUID();
    const linkId = randomUUID();
    const storeSlug = existingTenantId
      ? (await admin.query<{ storefront_slug: string }>("SELECT storefront_slug FROM public.tenants WHERE id = $1", [existingTenantId])).rows[0]!.storefront_slug
      : `race-${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    const linkCode = randomBytes(8).toString("hex").toUpperCase();
    const proofDigest = randomBytes(32).toString("hex");
    const tokenHash = randomBytes(32);
    // Keep this fixture ahead of ordinary expired work in the worker's bounded queue.
    const noticeAt = expired
      ? new Date("2000-01-01T00:00:00.000Z")
      : new Date(Date.now() - 60 * 60 * 1000);
    const deadlineAt = new Date(noticeAt.getTime() + 2 * 60 * 60 * 1000);

    const seed = await admin.connect();
    try {
      await seed.query("BEGIN");
      if (!existingTenantId) {
        await seed.query(
          `INSERT INTO public.tenants
             (id, name, currency_code, currency_minor_unit_exponent,
              storefront_slug, storefront_status, storefront_published_at)
           VALUES ($1, 'Delivery race fixture', 'USD', 2, $2, 'published', clock_timestamp())`,
          [tenantId, storeSlug]
        );
      }
      await seed.query("INSERT INTO public.users (id) VALUES ($1)", [sellerUserId]);
      await seed.query(
        `INSERT INTO public.tenant_memberships
           (tenant_id, user_id, internal_user_id, role, status)
         VALUES ($1, $2::text, $3::uuid, 'owner', 'active')`,
        [tenantId, sellerUserId, sellerUserId]
      );
      await seed.query(
        `INSERT INTO public.rinovyx_growth_links
           (link_id, tenant_id, link_code, link_kind, channel, created_by_user_id)
         VALUES ($1::uuid, $2, $3, 'store', 'seller_social', $4::uuid)`,
        [linkId, tenantId, linkCode, sellerUserId]
      );
      await seed.query(
        `INSERT INTO public.customers
           (customer_id, tenant_id, record_type, name, source)
         VALUES ($1::uuid, $2, 'customer', 'Delivery race buyer', 'manual')`,
        [customerId, tenantId]
      );
      await seed.query("COMMIT");
    } catch (error) {
      await seed.query("ROLLBACK");
      throw error;
    } finally {
      seed.release();
    }

    const setup = await runtime.connect();
    try {
      const runtimeIdentity = await setup.query<{
        session_user: string;
        current_user: string;
        attribution_function_owner: string;
        attribution_function_security_definer: boolean;
      }>(
        `SELECT session_user, current_user,
                pg_catalog.pg_get_userbyid(function_row.proowner) AS attribution_function_owner,
                function_row.prosecdef AS attribution_function_security_definer
           FROM pg_catalog.pg_proc function_row
           JOIN pg_catalog.pg_namespace namespace_row ON namespace_row.oid = function_row.pronamespace
          WHERE namespace_row.nspname = 'public'
            AND function_row.proname = 'rinovyx_apply_storefront_attribution_before_order_snapshot'`
      );
      const identity = runtimeIdentity.rows[0];
      if (!identity || identity.session_user !== runtimeRole || identity.attribution_function_security_definer) {
        throw new Error(`Race fixture database identity is invalid: ${JSON.stringify(identity)}`);
      }
      await setup.query("BEGIN");
      await setup.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      const proof = await setup.query<{ issued: boolean }>(
        "SELECT public.rinovyx_issue_storefront_attribution_proof_with_continuity($1, $2, $3, $4) AS issued",
        [storeSlug, linkCode, proofDigest, randomBytes(32).toString("hex")]
      );
      if (proof.rows[0]?.issued !== true) {
        throw new Error("Could not issue the trusted seller-social attribution proof for the race fixture.");
      }
      await setup.query(
        "SELECT public.test_rinovyx_create_delivery_race_order($1::uuid, $2::text, $3::uuid, $4::text)",
        [orderId, tenantId, customerId, proofDigest]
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

    return { tenantId, orderId, tokenHash, sellerUserId };
  }

  it("recovers late objections after a lost response even when the browser retries with a new key", async () => {
    const { tenantId, orderId, tokenHash } = await createExpiredDispatchedOrder();
    const first = await admin.query<{ result: { status: string; replayed: boolean } }>(
      "SELECT public.rinovyx_submit_buyer_delivery_response($1::bytea, 'object_delivery', $2::text) AS result",
      [tokenHash, `buyer-objection-first:${randomUUID()}`]
    );
    expect(first.rows[0]?.result).toEqual({ status: "late_objection", replayed: false });

    const recovered = await admin.query<{ result: { status: string; replayed: boolean } }>(
      "SELECT public.rinovyx_submit_buyer_delivery_response($1::bytea, 'object_delivery', $2::text) AS result",
      [tokenHash, `buyer-objection-retry:${randomUUID()}`]
    );
    expect(recovered.rows[0]?.result).toEqual({ status: "late_objection", replayed: true });

    const persisted = await admin.query<{ state: string; objection_count: string; case_count: string }>(
      `SELECT workflow.state,
              (SELECT count(*)::text FROM public.rinovyx_delivery_confirmation_events event
                WHERE event.tenant_id = workflow.tenant_id AND event.order_id = workflow.order_id
                  AND event.event_type = 'late_objection') AS objection_count,
              (SELECT count(*)::text FROM public.rinovyx_public_order_cases buyer_case
                WHERE buyer_case.tenant_id = workflow.tenant_id AND buyer_case.order_id = workflow.order_id
                  AND buyer_case.case_type = 'complaint' AND buyer_case.reason_code = 'delivery_issue') AS case_count
         FROM public.rinovyx_delivery_confirmation_workflows workflow
        WHERE workflow.tenant_id = $1 AND workflow.order_id = $2::uuid`,
      [tenantId, orderId]
    );
    expect(persisted.rows[0]).toEqual({ state: "late_objection", objection_count: "1", case_count: "1" });
  });

  it("recovers operational auto-confirmation after a lost response without creating buyer consent", async () => {
    const { tenantId, orderId, tokenHash } = await createExpiredDispatchedOrder();
    await admin.query("SELECT public.rinovyx_auto_confirm_expired_delivery_windows(100)");
    const first = await admin.query<{ result: { status: string; replayed: boolean } }>(
      "SELECT public.rinovyx_submit_buyer_delivery_response($1::bytea, 'confirm_receipt', $2::text) AS result",
      [tokenHash, `buyer-auto-first:${randomUUID()}`]
    );
    expect(first.rows[0]?.result).toEqual({ status: "auto_confirmed", replayed: true });

    const recovered = await admin.query<{ result: { status: string; replayed: boolean } }>(
      "SELECT public.rinovyx_submit_buyer_delivery_response($1::bytea, 'confirm_receipt', $2::text) AS result",
      [tokenHash, `buyer-auto-retry:${randomUUID()}`]
    );
    expect(recovered.rows[0]?.result).toEqual({ status: "auto_confirmed", replayed: true });

    const persisted = await admin.query<{ state: string; buyer_receipts: string; confirmed_at: Date | null }>(
      `SELECT workflow.state,
              (SELECT count(*)::text FROM public.rinovyx_deposit_ledger_events event
                WHERE event.tenant_id = workflow.tenant_id AND event.order_id = workflow.order_id
                  AND event.event_type = 'buyer_receipt_confirmed') AS buyer_receipts,
              token.confirmed_at
         FROM public.rinovyx_delivery_confirmation_workflows workflow
         JOIN public.rinovyx_public_order_receipt_confirmations token
           ON token.tenant_id = workflow.tenant_id AND token.order_id = workflow.order_id
        WHERE workflow.tenant_id = $1 AND workflow.order_id = $2::uuid`,
      [tenantId, orderId]
    );
    expect(persisted.rows[0]).toMatchObject({
      state: "auto_confirmed",
      buyer_receipts: "0",
      confirmed_at: null
    });
  });

  it("returns the persisted buyer-confirmed terminal state without performing new writes", async () => {
    const { tenantId, orderId, tokenHash, sellerUserId } = await createExpiredDispatchedOrder(false);
    // Isolate the migration-120 recovery branch with an already-persisted terminal state.
    // This does not replace a full financial-fixture test of the initial confirmation transaction.
    const seed = await admin.connect();
    try {
      await seed.query("BEGIN");
      await seed.query(
        "UPDATE public.orders SET buyer_received_at = clock_timestamp() WHERE tenant_id = $1 AND order_id = $2::uuid",
        [tenantId, orderId]
      );
      await seed.query(
        "UPDATE public.rinovyx_public_order_receipt_confirmations SET confirmed_at = clock_timestamp() WHERE tenant_id = $1 AND order_id = $2::uuid",
        [tenantId, orderId]
      );
      await seed.query(
        "UPDATE public.rinovyx_delivery_confirmation_workflows SET state = 'buyer_confirmed', buyer_responded_at = clock_timestamp() WHERE tenant_id = $1 AND order_id = $2::uuid",
        [tenantId, orderId]
      );
      await seed.query("COMMIT");
    } catch (error) {
      await seed.query("ROLLBACK");
      throw error;
    } finally {
      seed.release();
    }

    const recovered = await admin.query<{ result: { status: string; replayed: boolean } }>(
      "SELECT public.rinovyx_submit_buyer_delivery_response($1::bytea, 'confirm_receipt', $2::text) AS result",
      [tokenHash, `buyer-confirm-retry:${randomUUID()}`]
    );
    expect(recovered.rows[0]?.result).toEqual({ status: "buyer_confirmed", replayed: true });

    const mismatchedAction = await admin.query<{ result: { status: string } }>(
      "SELECT public.rinovyx_submit_buyer_delivery_response($1::bytea, 'object_delivery', $2::text) AS result",
      [tokenHash, `buyer-objection-after-confirm:${randomUUID()}`]
    );
    expect(mismatchedAction.rows[0]?.result).toEqual({ status: "response_not_available" });

    const persisted = await admin.query<{
      state: string;
      buyer_receipts: string;
      buyer_received_at: Date | null;
      confirmed_at: Date | null;
      delivery_cases: string;
    }>(
      `SELECT workflow.state,
              (SELECT count(*)::text FROM public.rinovyx_deposit_ledger_events event
                WHERE event.tenant_id = workflow.tenant_id AND event.order_id = workflow.order_id
                  AND event.event_type = 'buyer_receipt_confirmed') AS buyer_receipts,
              order_row.buyer_received_at,
              token.confirmed_at,
              (SELECT count(*)::text FROM public.rinovyx_public_order_cases buyer_case
                WHERE buyer_case.tenant_id = workflow.tenant_id AND buyer_case.order_id = workflow.order_id
                  AND buyer_case.case_type = 'complaint' AND buyer_case.reason_code = 'delivery_issue') AS delivery_cases
         FROM public.rinovyx_delivery_confirmation_workflows workflow
         JOIN public.orders order_row
           ON order_row.tenant_id = workflow.tenant_id AND order_row.order_id = workflow.order_id
         JOIN public.rinovyx_public_order_receipt_confirmations token
           ON token.tenant_id = workflow.tenant_id AND token.order_id = workflow.order_id
        WHERE workflow.tenant_id = $1 AND workflow.order_id = $2::uuid`,
      [tenantId, orderId]
    );
    expect(persisted.rows[0]).toMatchObject({
      state: "buyer_confirmed",
      buyer_receipts: "0",
      delivery_cases: "0"
    });
    expect(persisted.rows[0]?.buyer_received_at).toBeInstanceOf(Date);
    expect(persisted.rows[0]?.confirmed_at).toBeInstanceOf(Date);
  });

  it("keeps timeout settlement fail-closed when deposit evidence is incomplete", async () => {
    const { tenantId, orderId } = await createExpiredDispatchedOrder();
    await admin.query(
      `UPDATE public.rinovyx_delivery_confirmation_workflows
          SET state = 'auto_confirmed', updated_at = clock_timestamp()
        WHERE tenant_id = $1 AND order_id = $2::uuid`,
      [tenantId, orderId]
    );

    const tx = await admin.connect();
    try {
      await tx.query("BEGIN");
      await tx.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      await expect(tx.query(
        `INSERT INTO public.rinovyx_deposit_ledger_events
           (event_id, tenant_id, order_id, event_type, idempotency_key,
            amount_minor_units, actor_type, occurred_at)
         VALUES ($1::uuid, $2, $3::uuid, 'platform_share_recognized',
                 $4, 1, 'system', clock_timestamp())`,
        [randomUUID(), tenantId, orderId, `auto-release-incomplete:${randomUUID()}`]
      )).rejects.toThrow(/immutable order deposit snapshot/u);
    } finally {
      await tx.query("ROLLBACK").catch(() => undefined);
      tx.release();
    }

    const ledger = await admin.query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM public.rinovyx_deposit_ledger_events
        WHERE tenant_id = $1 AND order_id = $2::uuid
          AND event_type = 'platform_share_recognized'`,
      [tenantId, orderId]
    );
    expect(ledger.rows[0]?.count).toBe("0");
  });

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

  it("proves the buyer-first interleaving makes the deadline worker skip the locked order", async () => {
    const { tenantId, orderId, tokenHash } = await createExpiredDispatchedOrder();
    const buyer = await admin.connect();
    const worker = await admin.connect();
    let buyerTransactionOpen = false;
    try {
      await buyer.query("BEGIN");
      buyerTransactionOpen = true;
      const buyerResult = await buyer.query<{ status: string; replayed: boolean }>(
        `SELECT result->>'status' AS status, (result->>'replayed')::boolean AS replayed
           FROM (SELECT public.rinovyx_submit_buyer_delivery_response(
             $1::bytea, 'object_delivery', $2
           ) AS result) response`,
        [tokenHash, `buyer-first-race:${randomUUID()}`]
      );
      expect(buyerResult.rows[0]).toMatchObject({ status: "late_objection", replayed: false });

      await worker.query("BEGIN");
      const workerResult = await worker.query<{ processed: number }>(
        "SELECT public.rinovyx_auto_confirm_expired_delivery_windows(100) AS processed"
      );
      expect(workerResult.rows[0]?.processed).toBeGreaterThanOrEqual(0);
      const stillUncommitted = await worker.query<{ state: string }>(
        `SELECT state FROM public.rinovyx_delivery_confirmation_workflows
          WHERE tenant_id = $1 AND order_id = $2::uuid`,
        [tenantId, orderId]
      );
      expect(stillUncommitted.rows[0]?.state).toBe("awaiting_buyer");
      await worker.query("COMMIT");

      await buyer.query("COMMIT");
      buyerTransactionOpen = false;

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
      if (buyerTransactionOpen) await buyer.query("ROLLBACK");
      await worker.query("ROLLBACK").catch(() => undefined);
      buyer.release();
      worker.release();
    }
  }, 30_000);

  it("allows one immutable review only after explicit buyer confirmation and suppresses small-sample aggregates", async () => {
    const { tenantId, orderId, tokenHash, sellerUserId } = await createExpiredDispatchedOrder(false);
    await admin.query(
      `UPDATE public.orders SET buyer_received_at = clock_timestamp()
        WHERE tenant_id = $1 AND order_id = $2::uuid`,
      [tenantId, orderId]
    );
    await admin.query(
      `UPDATE public.rinovyx_public_order_receipt_confirmations SET confirmed_at = clock_timestamp()
        WHERE tenant_id = $1 AND order_id = $2::uuid`,
      [tenantId, orderId]
    );
    await admin.query(
      `UPDATE public.rinovyx_delivery_confirmation_workflows
          SET state = 'buyer_confirmed', buyer_responded_at = clock_timestamp()
        WHERE tenant_id = $1 AND order_id = $2::uuid`,
      [tenantId, orderId]
    );

    const initialEligibility = await admin.query<{ eligible: boolean }>(
      "SELECT public.rinovyx_get_public_order_review_eligibility($1::bytea) AS eligible",
      [tokenHash]
    );
    expect(initialEligibility.rows[0]?.eligible).toBe(true);

    const idempotencyKey = `buyer-review:${randomUUID()}`;
    const submitted = await admin.query<{ result: { status: string; replayed: boolean; reviewId: string } }>(
      "SELECT public.rinovyx_submit_order_review($1::bytea,5,4,5,3,'تحویل و کیفیت مناسب بود', $2::text) AS result",
      [tokenHash, idempotencyKey]
    );
    expect(submitted.rows[0]?.result.status).toBe("submitted");
    expect(submitted.rows[0]?.result.replayed).toBe(false);
    const eligibilityAfterSubmission = await admin.query<{ eligible: boolean }>(
      "SELECT public.rinovyx_get_public_order_review_eligibility($1::bytea) AS eligible",
      [tokenHash]
    );
    expect(eligibilityAfterSubmission.rows[0]?.eligible).toBe(false);

    const replay = await admin.query<{ result: { status: string; replayed: boolean } }>(
      "SELECT public.rinovyx_submit_order_review($1::bytea,5,4,5,3,'تحویل و کیفیت مناسب بود', $2::text) AS result",
      [tokenHash, idempotencyKey]
    );
    expect(replay.rows[0]?.result).toMatchObject({ status: "submitted", replayed: true });

    const duplicate = await admin.query<{ result: { status: string } }>(
      "SELECT public.rinovyx_submit_order_review($1::bytea,5,4,5,3,'تحویل و کیفیت مناسب بود', $2::text) AS result",
      [tokenHash, `buyer-review-retry:${randomUUID()}`]
    );
    expect(duplicate.rows[0]?.result.status).toBe("already_reviewed");

    const slug = (await admin.query<{ storefront_slug: string }>(
      "SELECT storefront_slug FROM public.tenants WHERE id = $1", [tenantId]
    )).rows[0]!.storefront_slug;
    const publicFeed = await admin.query<{ result: { aggregate: { status: string }; reviews: Array<Record<string, unknown>> } }>(
      "SELECT public.rinovyx_list_public_store_reviews($1::text,20) AS result", [slug]
    );
    expect(publicFeed.rows[0]?.result.aggregate.status).toBe("minimum_count_not_met");
    expect(publicFeed.rows[0]?.result.reviews).toHaveLength(1);
    expect(publicFeed.rows[0]?.result.reviews[0]?.ratings).toBeNull();
    expect(publicFeed.rows[0]?.result.reviews[0]?.reviewerLabel).toBe("خریدار تأییدشده");
    expect(Object.keys(publicFeed.rows[0]!.result.reviews[0]!).some(key =>
      /buyer.*(id|email|phone)|reviewer.*(id|email|phone)/iu.test(key)
    )).toBe(false);

    const sellerClient = await admin.connect();
    try {
      await sellerClient.query("BEGIN");
      await sellerClient.query("SELECT set_config('app.tenant_id',$1,true)", [tenantId]);
      await sellerClient.query("SELECT set_config('app.user_id',$1,true)", [sellerUserId]);
      const sellerInbox = await sellerClient.query<{ result: { reviews: Array<{ reviewId: string }> } }>(
        "SELECT public.rinovyx_list_seller_order_reviews($1::text,100) AS result",
        [tenantId]
      );
      expect(sellerInbox.rows[0]?.result.reviews).toHaveLength(1);
      expect(sellerInbox.rows[0]?.result.reviews[0]?.reviewId).toBe(submitted.rows[0]!.result.reviewId);

      const responseKey = `seller-review-response:${randomUUID()}`;
      const response = await sellerClient.query<{ result: { status: string } }>(
        "SELECT public.rinovyx_respond_to_order_review($1::text,$2::uuid,$3::text,$4::text) AS result",
        [tenantId, submitted.rows[0]!.result.reviewId, "از ثبت بازخورد شما سپاسگزاریم.", responseKey]
      );
      expect(response.rows[0]?.result.status).toBe("responded");

      const replay = await sellerClient.query<{ result: { status: string } }>(
        "SELECT public.rinovyx_respond_to_order_review($1::text,$2::uuid,$3::text,$4::text) AS result",
        [tenantId, submitted.rows[0]!.result.reviewId, "از ثبت بازخورد شما سپاسگزاریم.", `seller-review-replay:${randomUUID()}`]
      );
      expect(replay.rows[0]?.result.status).toBe("already_responded");

      const conflicting = await sellerClient.query<{ result: { status: string } }>(
        "SELECT public.rinovyx_respond_to_order_review($1::text,$2::uuid,$3::text,$4::text) AS result",
        [tenantId, submitted.rows[0]!.result.reviewId, "پاسخ دوم نباید ثبت شود.", `seller-review-conflict:${randomUUID()}`]
      );
      expect(conflicting.rows[0]?.result.status).toBe("response_already_used");
      await sellerClient.query("COMMIT");
    } catch (error) {
      await sellerClient.query("ROLLBACK");
      throw error;
    } finally {
      sellerClient.release();
    }

    const crossTenantClient = await admin.connect();
    try {
      const foreignTenantId = `foreign-tenant:${randomUUID()}`;
      await crossTenantClient.query("SELECT set_config('app.tenant_id',$1,false)", [foreignTenantId]);
      await expect(
        crossTenantClient.query("SELECT public.rinovyx_list_seller_order_reviews($1::text,100)", [tenantId])
      ).rejects.toMatchObject({ code: "42501" });
      await crossTenantClient.query("SELECT set_config('app.tenant_id',$1,false)", [tenantId]);
      await expect(
        crossTenantClient.query(
          "SELECT public.rinovyx_respond_to_order_review($1::text,$2::uuid,$3::text,$4::text)",
          [tenantId, submitted.rows[0]!.result.reviewId, "پاسخ خارج از محدوده tenant", `foreign-response:${randomUUID()}`]
        )
      ).rejects.toMatchObject({ code: "42501" });
    } finally {
      await crossTenantClient.query("RESET app.tenant_id");
      crossTenantClient.release();
    }

    const reportOrder = await createExpiredDispatchedOrder(false, tenantId);
    await admin.query(
      `UPDATE public.rinovyx_public_order_receipt_confirmations
          SET confirmed_at = clock_timestamp()
        WHERE tenant_id = $1 AND order_id = $2::uuid`,
      [tenantId, reportOrder.orderId]
    );
    const reportKey = `buyer-review-report:${randomUUID()}`;
    const report = await admin.query<{ result: { status: string; replayed: boolean } }>(
      "SELECT public.rinovyx_report_public_order_review($1::bytea,$2::uuid,'spam',$3::text) AS result",
      [reportOrder.tokenHash, submitted.rows[0]!.result.reviewId, reportKey]
    );
    expect(report.rows[0]?.result).toEqual({ status: "reported", replayed: false });
    const reportReplay = await admin.query<{ result: { status: string; replayed: boolean } }>(
      "SELECT public.rinovyx_report_public_order_review($1::bytea,$2::uuid,'spam',$3::text) AS result",
      [reportOrder.tokenHash, submitted.rows[0]!.result.reviewId, reportKey]
    );
    expect(reportReplay.rows[0]?.result).toEqual({ status: "reported", replayed: true });

    const foreignReportOrder = await createExpiredDispatchedOrder(false);
    await admin.query(
      `UPDATE public.rinovyx_public_order_receipt_confirmations
          SET confirmed_at = clock_timestamp()
        WHERE tenant_id = $1 AND order_id = $2::uuid`,
      [foreignReportOrder.tenantId, foreignReportOrder.orderId]
    );
    const crossTenantReport = await admin.query<{ result: { status: string } }>(
      "SELECT public.rinovyx_report_public_order_review($1::bytea,$2::uuid,'spam',$3::text) AS result",
      [foreignReportOrder.tokenHash, submitted.rows[0]!.result.reviewId, `foreign-report:${randomUUID()}`]
    );
    expect(crossTenantReport.rows[0]?.result).toEqual({ status: "not_found" });

    await admin.query(
      `UPDATE public.orders SET buyer_received_at = clock_timestamp()
        WHERE tenant_id = $1 AND order_id = $2::uuid`,
      [tenantId, reportOrder.orderId]
    );
    await admin.query(
      `UPDATE public.rinovyx_delivery_confirmation_workflows
          SET state = 'buyer_confirmed', buyer_responded_at = clock_timestamp()
        WHERE tenant_id = $1 AND order_id = $2::uuid`,
      [tenantId, reportOrder.orderId]
    );
    const secondReview = await admin.query<{ result: { status: string } }>(
      "SELECT public.rinovyx_submit_order_review($1::bytea,4,4,5,4,NULL,$2::text) AS result",
      [reportOrder.tokenHash, `buyer-review:${randomUUID()}`]
    );
    expect(secondReview.rows[0]?.result.status).toBe("submitted");

    for (let index = 0; index < 3; index += 1) {
      const extraOrder = await createExpiredDispatchedOrder(false, tenantId);
      await admin.query(
        `UPDATE public.orders SET buyer_received_at = clock_timestamp()
          WHERE tenant_id = $1 AND order_id = $2::uuid`,
        [tenantId, extraOrder.orderId]
      );
      await admin.query(
        `UPDATE public.rinovyx_public_order_receipt_confirmations
            SET confirmed_at = clock_timestamp()
          WHERE tenant_id = $1 AND order_id = $2::uuid`,
        [tenantId, extraOrder.orderId]
      );
      await admin.query(
        `UPDATE public.rinovyx_delivery_confirmation_workflows
            SET state = 'buyer_confirmed', buyer_responded_at = clock_timestamp()
          WHERE tenant_id = $1 AND order_id = $2::uuid`,
        [tenantId, extraOrder.orderId]
      );
      const extraReview = await admin.query<{ result: { status: string } }>(
        "SELECT public.rinovyx_submit_order_review($1::bytea,4,5,4,5,NULL,$2::text) AS result",
        [extraOrder.tokenHash, `buyer-review:${randomUUID()}`]
      );
      expect(extraReview.rows[0]?.result.status).toBe("submitted");
    }

    const matureFeed = await admin.query<{ result: { aggregate: { reviewCount: number }; reviews: Array<Record<string, unknown>> } }>(
      "SELECT public.rinovyx_list_public_store_reviews($1::text,20) AS result",
      [slug]
    );
    expect(matureFeed.rows[0]?.result.aggregate.reviewCount).toBe(5);
    expect(matureFeed.rows[0]?.result.reviews.every(review => review.ratings !== null)).toBe(true);
    expect(matureFeed.rows[0]?.result.reviews.every(review =>
      review.reviewerLabel === "خریدار تأییدشده" &&
      !Object.keys(review).some(key => /buyer.*(id|email|phone)|reviewer.*(id|email|phone)/iu.test(key))
    )).toBe(true);

    const moderatorId = randomUUID();
    const provisionerId = randomUUID();
    const deniedActorId = randomUUID();
    await admin.query(
      "INSERT INTO public.users (id) VALUES ($1::uuid),($2::uuid),($3::uuid)",
      [moderatorId, provisionerId, deniedActorId]
    );
    await admin.query(
      "INSERT INTO public.platform_staff_accounts (user_id,created_by_user_id) VALUES ($1::uuid,$2::uuid)",
      [moderatorId, provisionerId]
    );
    await admin.query(
      "INSERT INTO public.platform_staff_role_assignments (user_id,role_key,assigned_by_user_id) VALUES ($1::uuid,'platform_review_moderator',$2::uuid)",
      [moderatorId, provisionerId]
    );

    const moderationClient = await admin.connect();
    try {
      await moderationClient.query("BEGIN");
      await moderationClient.query("SELECT set_config('app.user_id',$1,true)", [moderatorId]);
      const moderationQueue = await moderationClient.query<{ result: { reviews: Array<{ reviewId: string; moderationStatus: string }> } }>(
        "SELECT public.platform_list_order_reviews($1::uuid,100,$2::uuid) AS result",
        [moderatorId, randomUUID()]
      );
      expect(moderationQueue.rows[0]?.result.reviews.some(review => review.reviewId === submitted.rows[0]!.result.reviewId)).toBe(true);

      const hideCorrelation = randomUUID();
      const hidden = await moderationClient.query<{ result: { status: string; replayed: boolean } }>(
        "SELECT public.platform_moderate_order_review($1::uuid,$2::uuid,'hide',$3::text,$4::uuid) AS result",
        [moderatorId, submitted.rows[0]!.result.reviewId, "گزارش معتبر محتوای نامناسب", hideCorrelation]
      );
      expect(hidden.rows[0]?.result).toEqual({ status: "hidden", replayed: false });

      const hideReplay = await moderationClient.query<{ result: { status: string; replayed: boolean } }>(
        "SELECT public.platform_moderate_order_review($1::uuid,$2::uuid,'hide',$3::text,$4::uuid) AS result",
        [moderatorId, submitted.rows[0]!.result.reviewId, "گزارش معتبر محتوای نامناسب", hideCorrelation]
      );
      expect(hideReplay.rows[0]?.result).toEqual({ status: "hidden", replayed: true });

      const hiddenQueue = await moderationClient.query<{ result: { reviews: Array<{ reviewId: string; moderationStatus: string }> } }>(
        "SELECT public.platform_list_order_reviews($1::uuid,100,$2::uuid) AS result",
        [moderatorId, randomUUID()]
      );
      expect(hiddenQueue.rows[0]?.result.reviews.find(review => review.reviewId === submitted.rows[0]!.result.reviewId)?.moderationStatus).toBe("hidden");
      const publicAfterHide = await moderationClient.query<{ result: { aggregate: { status?: string; reviewCount?: number }; reviews: Array<{ reviewId: string; ratings: unknown }> } }>(
        "SELECT public.rinovyx_list_public_store_reviews($1::text,20) AS result",
        [slug]
      );
      expect(publicAfterHide.rows[0]?.result.aggregate.status).toBe("minimum_count_not_met");
      expect(publicAfterHide.rows[0]?.result.aggregate.reviewCount).toBeUndefined();
      expect(publicAfterHide.rows[0]?.result.reviews).toHaveLength(4);
      expect(publicAfterHide.rows[0]?.result.reviews.every(review => review.ratings === null)).toBe(true);

      const restored = await moderationClient.query<{ result: { status: string; replayed: boolean } }>(
        "SELECT public.platform_moderate_order_review($1::uuid,$2::uuid,'restore',$3::text,$4::uuid) AS result",
        [moderatorId, submitted.rows[0]!.result.reviewId, "بازبینی انجام و محتوا مجاز تشخیص داده شد", randomUUID()]
      );
      expect(restored.rows[0]?.result).toEqual({ status: "restored", replayed: false });
      const publicAfterRestore = await moderationClient.query<{ result: { aggregate: { reviewCount: number }; reviews: Array<{ ratings: unknown }> } }>(
        "SELECT public.rinovyx_list_public_store_reviews($1::text,20) AS result",
        [slug]
      );
      expect(publicAfterRestore.rows[0]?.result.aggregate.reviewCount).toBe(5);
      expect(publicAfterRestore.rows[0]?.result.reviews.every(review => review.ratings !== null)).toBe(true);

      const denialCorrelation = randomUUID();
      await moderationClient.query("SELECT set_config('app.user_id',$1,true)", [deniedActorId]);
      await moderationClient.query(
        "SELECT public.platform_record_review_authorization_denial($1::uuid,'permission_missing',$2::uuid)",
        [deniedActorId, denialCorrelation]
      );
      const denialAudit = await moderationClient.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM public.security_audit_events WHERE correlation_id=$1::uuid AND event_type='authorization.denied' AND resource_id='platform.customer.review.moderate'",
        [denialCorrelation]
      );
      expect(denialAudit.rows[0]?.count).toBe("1");
      await moderationClient.query("COMMIT");
    } catch (error) {
      await moderationClient.query("ROLLBACK");
      throw error;
    } finally {
      moderationClient.release();
    }

    const persisted = await admin.query<{ count: string; event_count: string }>(
      `SELECT
         (SELECT count(*)::text FROM public.rinovyx_order_reviews
           WHERE tenant_id = $1 AND order_id = $2::uuid) AS count,
         (SELECT count(*)::text FROM public.rinovyx_order_review_events
           WHERE tenant_id = $1 AND review_id = $3::uuid AND event_code = 'review_submitted') AS event_count`,
      [tenantId, orderId, submitted.rows[0]!.result.reviewId]
    );
    expect(persisted.rows[0]).toEqual({ count: "1", event_count: "1" });
  });

  it("blocks an otherwise confirmed review while a return case remains unresolved", async () => {
    const { tenantId, orderId, tokenHash } = await createExpiredDispatchedOrder(false);
    await admin.query(
      `UPDATE public.orders SET buyer_received_at = clock_timestamp()
        WHERE tenant_id = $1 AND order_id = $2::uuid`,
      [tenantId, orderId]
    );
    await admin.query(
      `UPDATE public.rinovyx_public_order_receipt_confirmations SET confirmed_at = clock_timestamp()
        WHERE tenant_id = $1 AND order_id = $2::uuid`,
      [tenantId, orderId]
    );
    await admin.query(
      `UPDATE public.rinovyx_delivery_confirmation_workflows
          SET state = 'buyer_confirmed', buyer_responded_at = clock_timestamp()
        WHERE tenant_id = $1 AND order_id = $2::uuid`,
      [tenantId, orderId]
    );
    await admin.query(
      `INSERT INTO public.rinovyx_public_order_cases
         (case_id, tenant_id, order_id, case_type, reason_code)
       VALUES ($1::uuid, $2, $3::uuid, 'return', 'wrong_item')`,
      [randomUUID(), tenantId, orderId]
    );

    const caseEligibility = await admin.query<{ eligible: boolean }>(
      "SELECT public.rinovyx_get_public_order_review_eligibility($1::bytea) AS eligible",
      [tokenHash]
    );
    expect(caseEligibility.rows[0]?.eligible).toBe(false);
    const rejected = await admin.query<{ result: { status: string } }>(
      "SELECT public.rinovyx_submit_order_review($1::bytea,5,5,5,5,NULL,$2::text) AS result",
      [tokenHash, `case-blocked-review:${randomUUID()}`]
    );
    expect(rejected.rows[0]?.result).toEqual({ status: "review_not_eligible" });
    const count = await admin.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM public.rinovyx_order_reviews WHERE tenant_id=$1 AND order_id=$2::uuid",
      [tenantId, orderId]
    );
    expect(count.rows[0]?.count).toBe("0");
  });

  it("rejects review eligibility for operational auto-confirmation without buyer consent", async () => {
    const { tenantId, orderId, tokenHash } = await createExpiredDispatchedOrder();
    // Satisfy every earlier eligibility prerequisite so this assertion reaches
    // the explicit workflow-state guard rather than failing on missing receipt evidence.
    await admin.query(
      `UPDATE public.orders SET buyer_received_at = clock_timestamp()
        WHERE tenant_id = $1 AND order_id = $2::uuid`,
      [tenantId, orderId]
    );
    await admin.query(
      `UPDATE public.rinovyx_public_order_receipt_confirmations
          SET confirmed_at = clock_timestamp()
        WHERE tenant_id = $1 AND order_id = $2::uuid`,
      [tenantId, orderId]
    );
    await admin.query(
      `UPDATE public.rinovyx_delivery_confirmation_workflows
          SET state = 'auto_confirmed', updated_at = clock_timestamp()
        WHERE tenant_id = $1 AND order_id = $2::uuid`,
      [tenantId, orderId]
    );
    const autoEligibility = await admin.query<{ eligible: boolean }>(
      "SELECT public.rinovyx_get_public_order_review_eligibility($1::bytea) AS eligible",
      [tokenHash]
    );
    expect(autoEligibility.rows[0]?.eligible).toBe(false);
    const rejected = await admin.query<{ result: { status: string } }>(
      "SELECT public.rinovyx_submit_order_review($1::bytea,5,5,5,5,NULL,$2::text) AS result",
      [tokenHash, `auto-review:${randomUUID()}`]
    );
    expect(rejected.rows[0]?.result).toEqual({ status: "review_not_eligible" });
    const count = await admin.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM public.rinovyx_order_reviews WHERE tenant_id=$1 AND order_id=$2::uuid",
      [tenantId, orderId]
    );
    expect(count.rows[0]?.count).toBe("0");
  });

  it("serializes concurrent review submissions so one order receives exactly one review", async () => {
    const { tenantId, orderId, tokenHash } = await createExpiredDispatchedOrder(false);
    await admin.query(
      `UPDATE public.orders SET buyer_received_at = clock_timestamp()
        WHERE tenant_id = $1 AND order_id = $2::uuid`,
      [tenantId, orderId]
    );
    await admin.query(
      `UPDATE public.rinovyx_public_order_receipt_confirmations
          SET confirmed_at = clock_timestamp()
        WHERE tenant_id = $1 AND order_id = $2::uuid`,
      [tenantId, orderId]
    );
    await admin.query(
      `UPDATE public.rinovyx_delivery_confirmation_workflows
          SET state = 'buyer_confirmed', buyer_responded_at = clock_timestamp()
        WHERE tenant_id = $1 AND order_id = $2::uuid`,
      [tenantId, orderId]
    );

    const concurrencyEligibility = await admin.query<{ eligible: boolean }>(
      "SELECT public.rinovyx_get_public_order_review_eligibility($1::bytea) AS eligible",
      [tokenHash]
    );
    expect(concurrencyEligibility.rows[0]?.eligible).toBe(true);

    const submissions = await Promise.all([
      admin.query<{ result: { status: string } }>(
        "SELECT public.rinovyx_submit_order_review($1::bytea,5,4,5,4,NULL,$2::text) AS result",
        [tokenHash, `concurrent-review-a:${randomUUID()}`]
      ),
      admin.query<{ result: { status: string } }>(
        "SELECT public.rinovyx_submit_order_review($1::bytea,4,5,4,5,NULL,$2::text) AS result",
        [tokenHash, `concurrent-review-b:${randomUUID()}`]
      )
    ]);
    expect(submissions.map(result => result.rows[0]?.result.status).sort()).toEqual([
      "already_reviewed",
      "submitted"
    ]);
    const persisted = await admin.query<{ review_count: string; submitted_event_count: string }>(
      `SELECT
         (SELECT count(*)::text FROM public.rinovyx_order_reviews
           WHERE tenant_id=$1 AND order_id=$2::uuid) AS review_count,
         (SELECT count(*)::text FROM public.rinovyx_order_review_events event
           JOIN public.rinovyx_order_reviews review
             ON review.tenant_id=event.tenant_id AND review.review_id=event.review_id
          WHERE review.tenant_id=$1 AND review.order_id=$2::uuid
            AND event.event_code='review_submitted') AS submitted_event_count`,
      [tenantId, orderId]
    );
    expect(persisted.rows[0]).toEqual({ review_count: "1", submitted_event_count: "1" });
  });

  it("keeps review records forced-RLS, immutable, and inaccessible directly to the application role", async () => {
    const role = await admin.query<{ rolcanlogin: boolean; rolsuper: boolean; rolbypassrls: boolean }>(
      "SELECT rolcanlogin, rolsuper, rolbypassrls FROM pg_catalog.pg_roles WHERE rolname='infinyx_rinovyx_review_executor'"
    );
    expect(role.rows[0]).toEqual({ rolcanlogin: false, rolsuper: false, rolbypassrls: true });
    const tables = await admin.query<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
         FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND c.relname IN (
          'rinovyx_order_reviews','rinovyx_order_review_events',
          'rinovyx_order_review_seller_responses','rinovyx_order_review_reports'
        ) ORDER BY c.relname`
    );
    expect(tables.rows).toHaveLength(4);
    for (const table of tables.rows) {
      expect(table.relrowsecurity).toBe(true);
      expect(table.relforcerowsecurity).toBe(true);
    }
    const client = await admin.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL ROLE infinyx_app");
      await expect(client.query("SELECT * FROM public.rinovyx_order_reviews")).rejects.toMatchObject({ code: "42501" });
      await client.query("ROLLBACK");
    } finally {
      client.release();
    }
  });
});
