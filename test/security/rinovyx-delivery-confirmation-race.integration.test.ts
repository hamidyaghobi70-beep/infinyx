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
    if (runtimeRole) {
      await admin.query(`REVOKE infinyx_app FROM ${runtimeRole}`);
      await admin.query(`REVOKE INSERT ON public.orders FROM ${runtimeRole}`);
      await admin.query(`REVOKE SELECT ON public.customers FROM ${runtimeRole}`);
      await admin.query(`DROP ROLE ${runtimeRole}`);
    }
    await admin?.end();
  });

  async function createExpiredDispatchedOrder(expired = true): Promise<{ tenantId: string; orderId: string; tokenHash: Buffer }> {
    const tenantId = `delivery-race-${randomUUID()}`;
    const orderId = randomUUID();
    const customerId = randomUUID();
    const sellerUserId = randomUUID();
    const linkId = randomUUID();
    const storeSlug = `race-${randomUUID().replaceAll("-", "").slice(0, 12)}`;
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
      await seed.query(
        `INSERT INTO public.tenants
           (id, name, currency_code, currency_minor_unit_exponent,
            storefront_slug, storefront_status, storefront_published_at)
         VALUES ($1, 'Delivery race fixture', 'USD', 2, $2, 'published', clock_timestamp())`,
        [tenantId, storeSlug]
      );
      await seed.query("INSERT INTO public.users (id) VALUES ($1)", [sellerUserId]);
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
      if (!identity || identity.session_user !== runtimeRole || !identity.attribution_function_security_definer) {
        throw new Error(`Race fixture database identity is invalid: ${JSON.stringify(identity)}`);
      }
      await setup.query("BEGIN");
      await setup.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      const proof = await setup.query<{ issued: boolean }>(
        "SELECT public.rinovyx_issue_storefront_attribution_proof($1, $2, $3) AS issued",
        [storeSlug, linkCode, proofDigest]
      );
      if (proof.rows[0]?.issued !== true) {
        throw new Error("Could not issue the trusted seller-social attribution proof for the race fixture.");
      }
      await setup.query("SELECT set_config('app.rinovyx_attribution_proof_digest', $1, true)", [proofDigest]);
      await setup.query(
        `INSERT INTO public.orders
           (order_id, tenant_id, customer_id, status, confirmed_at, currency_code,
            currency_minor_unit_exponent, subtotal_minor_units, total_minor_units,
            order_origin, fulfillment_status)
         VALUES ($1::uuid, $2, $3::uuid, 'confirmed', clock_timestamp(), 'USD', 2, 0, 0,
                 'storefront', 'dispatched')`,
        [orderId, tenantId, customerId]
      );
      await setup.query("SELECT set_config('app.rinovyx_attribution_proof_digest', '', true)");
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
      "SELECT public.rinovyx_submit_buyer_delivery_response_with_payment_attestation($1::bytea, 'confirm_receipt', $2::text, true) AS result",
      [tokenHash, `buyer-auto-first:${randomUUID()}`]
    );
    expect(first.rows[0]?.result).toEqual({ status: "auto_confirmed", replayed: true });

    const recovered = await admin.query<{ result: { status: string; replayed: boolean } }>(
      "SELECT public.rinovyx_submit_buyer_delivery_response_with_payment_attestation($1::bytea, 'confirm_receipt', $2::text, true) AS result",
      [tokenHash, `buyer-auto-retry:${randomUUID()}`]
    );
    expect(recovered.rows[0]?.result).toEqual({ status: "auto_confirmed", replayed: true });

    const persisted = await admin.query<{
      state: string;
      buyer_receipts: string;
      confirmed_at: Date | null;
      payment_reported_at: Date | null;
      attestation_count: string;
    }>(
      `SELECT workflow.state,
              (SELECT count(*)::text FROM public.rinovyx_deposit_ledger_events event
                WHERE event.tenant_id = workflow.tenant_id AND event.order_id = workflow.order_id
                  AND event.event_type = 'buyer_receipt_confirmed') AS buyer_receipts,
              token.confirmed_at,
              order_row.buyer_payment_reported_at AS payment_reported_at,
              (SELECT count(*)::text FROM public.rinovyx_buyer_payment_attestations attestation
                WHERE attestation.tenant_id = workflow.tenant_id AND attestation.order_id = workflow.order_id) AS attestation_count
         FROM public.rinovyx_delivery_confirmation_workflows workflow
         JOIN public.rinovyx_public_order_receipt_confirmations token
           ON token.tenant_id = workflow.tenant_id AND token.order_id = workflow.order_id
         JOIN public.orders order_row
           ON order_row.tenant_id = workflow.tenant_id AND order_row.order_id = workflow.order_id
        WHERE workflow.tenant_id = $1 AND workflow.order_id = $2::uuid`,
      [tenantId, orderId]
    );
    expect(persisted.rows[0]).toMatchObject({
      state: "auto_confirmed",
      buyer_receipts: "0",
      confirmed_at: null,
      payment_reported_at: null,
      attestation_count: "0"
    });
  });

  it("refuses receipt confirmation without the buyer's explicit direct-remainder payment attestation", async () => {
    const { tenantId, orderId, tokenHash } = await createExpiredDispatchedOrder(false);
    const response = await admin.query<{ result: { status: string } }>(
      "SELECT public.rinovyx_submit_buyer_delivery_response_with_payment_attestation($1::bytea, 'confirm_receipt', $2::text, false) AS result",
      [tokenHash, `buyer-no-payment-attestation:${randomUUID()}`]
    );
    expect(response.rows[0]?.result).toEqual({ status: "payment_attestation_required" });

    const persisted = await admin.query<{
      state: string;
      buyer_received_at: Date | null;
      confirmed_at: Date | null;
      payment_reported_at: Date | null;
      attestation_count: string;
      buyer_receipt_count: string;
    }>(
      `SELECT workflow.state, order_row.buyer_received_at,
              token.confirmed_at, order_row.buyer_payment_reported_at AS payment_reported_at,
              (SELECT count(*)::text FROM public.rinovyx_buyer_payment_attestations attestation
                WHERE attestation.tenant_id = workflow.tenant_id AND attestation.order_id = workflow.order_id) AS attestation_count,
              (SELECT count(*)::text FROM public.rinovyx_deposit_ledger_events event
                WHERE event.tenant_id = workflow.tenant_id AND event.order_id = workflow.order_id
                  AND event.event_type = 'buyer_receipt_confirmed') AS buyer_receipt_count
         FROM public.rinovyx_delivery_confirmation_workflows workflow
         JOIN public.orders order_row
           ON order_row.tenant_id = workflow.tenant_id AND order_row.order_id = workflow.order_id
         JOIN public.rinovyx_public_order_receipt_confirmations token
           ON token.tenant_id = workflow.tenant_id AND token.order_id = workflow.order_id
        WHERE workflow.tenant_id = $1 AND workflow.order_id = $2::uuid`,
      [tenantId, orderId]
    );
    expect(persisted.rows[0]).toMatchObject({
      state: "awaiting_buyer",
      buyer_received_at: null,
      confirmed_at: null,
      payment_reported_at: null,
      attestation_count: "0",
      buyer_receipt_count: "0"
    });
  });

  it("records the direct-remainder payment attestation atomically with explicit buyer receipt confirmation", async () => {
    const { tenantId, orderId, tokenHash } = await createExpiredDispatchedOrder(false);
    const idempotencyKey = `buyer-payment-attestation:${randomUUID()}`;
    const first = await admin.query<{ result: { status: string; replayed: boolean } }>(
      "SELECT public.rinovyx_submit_buyer_delivery_response_with_payment_attestation($1::bytea, 'confirm_receipt', $2::text, true) AS result",
      [tokenHash, idempotencyKey]
    );
    expect(first.rows[0]?.result).toEqual({ status: "buyer_confirmed", replayed: false });

    const replay = await admin.query<{ result: { status: string; replayed: boolean } }>(
      "SELECT public.rinovyx_submit_buyer_delivery_response_with_payment_attestation($1::bytea, 'confirm_receipt', $2::text, true) AS result",
      [tokenHash, idempotencyKey]
    );
    expect(replay.rows[0]?.result).toEqual({ status: "buyer_confirmed", replayed: true });

    const persisted = await admin.query<{
      state: string;
      buyer_received_at: Date | null;
      confirmed_at: Date | null;
      payment_reported_at: Date | null;
      attestation_count: string;
      attestation_key: string | null;
      ledger_count: string;
    }>(
      `SELECT workflow.state, order_row.buyer_received_at,
              token.confirmed_at, order_row.buyer_payment_reported_at AS payment_reported_at,
              (SELECT count(*)::text FROM public.rinovyx_buyer_payment_attestations attestation
                WHERE attestation.tenant_id = workflow.tenant_id AND attestation.order_id = workflow.order_id) AS attestation_count,
              (SELECT attestation.idempotency_key FROM public.rinovyx_buyer_payment_attestations attestation
                WHERE attestation.tenant_id = workflow.tenant_id AND attestation.order_id = workflow.order_id) AS attestation_key,
              (SELECT count(*)::text FROM public.rinovyx_deposit_ledger_events event
                WHERE event.tenant_id = workflow.tenant_id AND event.order_id = workflow.order_id
                  AND event.event_type = 'buyer_receipt_confirmed') AS ledger_count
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
      attestation_count: "1",
      attestation_key: idempotencyKey,
      ledger_count: "1"
    });
    expect(persisted.rows[0]?.buyer_received_at).toBeInstanceOf(Date);
    expect(persisted.rows[0]?.confirmed_at).toBeInstanceOf(Date);
    expect(persisted.rows[0]?.payment_reported_at).toBeInstanceOf(Date);
  });

  it("returns the persisted buyer-confirmed terminal state without performing new writes", async () => {
    const { tenantId, orderId, tokenHash } = await createExpiredDispatchedOrder(false);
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

  it("blocks platform-share recognition after operational auto-confirmation", async () => {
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
        [randomUUID(), tenantId, orderId, `auto-release-blocked:${randomUUID()}`]
      )).rejects.toThrow(/held until explicit buyer delivery confirmation/u);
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
});
