import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";

const databaseUrl = process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe = describe.skipIf(!databaseUrl);
const policyVersion = "rinovyx-flat-7-percent-eight-categories-v1";
const policyDigest = "5c6746121268a226fb34890be0fdf511fc96f367b9b184abb049c976f084b299";
const depositMinorUnits = 7_000;
const productTotalMinorUnits = 100_000;

postgresDescribe("RINOVYX two-hour financial settlement PostgreSQL integration", () => {
  let admin: Pool;

  beforeAll(() => {
    admin = new Pool({ connectionString: databaseUrl, ssl: false, max: 8 });
  }, 30_000);

  afterAll(async () => {
    await admin?.end();
  });

  async function createEligibleFinancialOrder(
    noticeAgeHours: number,
    withActiveHold = false
  ): Promise<{ tenantId: string; orderId: string; tokenHash: Buffer }> {
    const now = Date.now();
    const tenantId = `rinovyx-timeout-${randomUUID()}`;
    const storeSlug = `timeout-${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    const sellerUserId = randomUUID();
    const customerId = randomUUID();
    const productId = randomUUID();
    const linkId = randomUUID();
    const linkCode = randomBytes(8).toString("hex").toUpperCase();
    const attributionProofDigest = randomBytes(32).toString("hex");
    const orderId = randomUUID();
    const orderItemId = randomUUID();
    const financialSnapshotId = randomUUID();
    const depositSnapshotId = randomUUID();
    const depositItemSnapshotId = randomUUID();
    const termsAcceptanceId = randomUUID();
    const contractVersion = `test-deposit-${randomUUID().replaceAll("-", "")}`;
    const contractSnapshot = "RINOVYX integration fixture seller deposit contract. ".repeat(30);
    const contractDigest = createHash("sha256").update(contractSnapshot).digest("hex");
    const tokenHash = randomBytes(32);
    const declarationId = randomUUID();
    const transferReference = `test-transfer-${randomUUID().replaceAll("-", "").slice(0, 16)}`;
    const destinationAccountRef = "rinovyx-test-account";
    const paymentReportedAt = new Date(now - 6 * 60 * 60 * 1000 - 60_000);
    const bankSettledAt = new Date(now - 6 * 60 * 60 * 1000);
    const confirmedAt = new Date(now - 5 * 60 * 60 * 1000);
    const sellerAcceptedAt = new Date(now - 4 * 60 * 60 * 1000);
    const noticeAt = new Date(now - noticeAgeHours * 60 * 60 * 1000);
    const deadlineAt = new Date(noticeAt.getTime() + 2 * 60 * 60 * 1000);

    const seed = await admin.connect();
    try {
      await seed.query("BEGIN");
      await seed.query(
        `INSERT INTO public.tenants
           (id, name, currency_code, currency_minor_unit_exponent,
            storefront_slug, storefront_status, storefront_published_at)
         VALUES ($1, 'Timeout financial fixture', 'USD', 2, $2, 'published', clock_timestamp())`,
        [tenantId, storeSlug]
      );
      await seed.query("INSERT INTO public.users (id) VALUES ($1::uuid)", [sellerUserId]);
      await seed.query(
        `INSERT INTO public.tenant_memberships
           (tenant_id, user_id, internal_user_id, role, status)
         VALUES ($1, $2, $3::uuid, 'owner', 'active')`,
        [tenantId, sellerUserId, sellerUserId]
      );
      await seed.query("INSERT INTO public.rinovyx_growth_links (link_id, tenant_id, link_code, link_kind, channel, created_by_user_id) VALUES ($1::uuid, $2, $3, 'store', 'seller_social', $4::uuid)", [linkId, tenantId, linkCode, sellerUserId]);
      const proof = await seed.query<{ issued: boolean }>("SELECT public.rinovyx_issue_storefront_attribution_proof($1, $2, $3) AS issued", [storeSlug, linkCode, attributionProofDigest]);
      if (proof.rows[0]?.issued !== true) throw new Error("Could not issue the trusted seller-social attribution proof for the timeout fixture.");
      await seed.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);

      await seed.query("SELECT set_config('app.user_id', $1, true)", [sellerUserId]);

      await seed.query(
        `INSERT INTO public.rinovyx_store_commission_policy_acceptances
           (acceptance_id, tenant_id, policy_version, accepted_by_user_id, presented_terms_digest)
         VALUES ($1::uuid, $2, $3, $4::uuid, $5)`,
        [randomUUID(), tenantId, policyVersion, sellerUserId, policyDigest]
      );
      await seed.query(
        `INSERT INTO public.rinovyx_deposit_contract_versions
           (contract_version, contract_snapshot, contract_sha256, active_from)
         VALUES ($1, $2, $3, clock_timestamp() - interval '1 day')`,
        [contractVersion, contractSnapshot, contractDigest]
      );
      await seed.query(
        `INSERT INTO public.rinovyx_store_deposit_terms_acceptances
           (acceptance_id, tenant_id, accepted_by_user_id, contract_version,
            contract_snapshot, contract_sha256, accepted_rate_policy_version,
            accepted_rate_terms_digest, verified_phone_sha256, otp_event_id,
            identity_verification_ref, identity_verified_at, phone_verified_at)
         VALUES ($1::uuid, $2, $3::uuid, $4, $5, $6, $7, $8, $9, $10, $11,
                 clock_timestamp() - interval '2 minutes',
                 clock_timestamp() - interval '1 minute')`,
        [
          termsAcceptanceId, tenantId, sellerUserId, contractVersion,
          contractSnapshot, contractDigest, policyVersion, policyDigest,
          randomBytes(32).toString("hex"), `otp-${randomUUID()}`,
          `identity-${randomUUID()}`
        ]
      );

      await seed.query(
        `INSERT INTO public.customers
           (customer_id, tenant_id, record_type, name, source)
         VALUES ($1::uuid, $2, 'customer', 'Timeout fixture buyer', 'manual')`,
        [customerId, tenantId]
      );
      await seed.query(
        `INSERT INTO public.products
           (product_id, tenant_id, name, sku, price_minor_units,
            category_code, availability_status, stock_quantity)
         VALUES ($1::uuid, $2, 'Timeout fixture product', $3, $4,
                 'apparel_bags_shoes', 'active', 5)`,
        [productId, tenantId, `sku-${randomUUID().slice(0, 8)}`, productTotalMinorUnits]
      );
      await seed.query("SELECT set_config('app.rinovyx_attribution_proof_digest', $1, true)", [attributionProofDigest]);
      await seed.query(
        `INSERT INTO public.orders
           (order_id, tenant_id, customer_id, status, currency_code,
            currency_minor_unit_exponent, subtotal_minor_units, total_minor_units,
            order_origin, buyer_terms_version, buyer_terms_accepted_at)
         VALUES ($1::uuid, $2, $3::uuid, 'draft', 'USD', 2, $4, $4,
                 'storefront', 'storefront-deposit-v1', clock_timestamp())`,
        [orderId, tenantId, customerId, productTotalMinorUnits]
      );
      await seed.query("SELECT set_config('app.rinovyx_attribution_proof_digest', '', true)");
      await seed.query(
        `INSERT INTO public.order_items
           (order_item_id, tenant_id, order_id, product_id, product_name_snapshot,
            sku_snapshot, quantity, unit_price_minor_units, line_total_minor_units,
            currency_code, currency_minor_unit_exponent, category_code,
            commission_rate_bps, commission_policy_version)
         VALUES ($1::uuid, $2, $3::uuid, $4::uuid, 'Timeout fixture product',
                 'timeout-fixture', 1, $5, $5, 'USD', 2,
                 'apparel_bags_shoes', 700, $6)`,
        [orderItemId, tenantId, orderId, productId, productTotalMinorUnits, policyVersion]
      );
      await seed.query(
        `INSERT INTO public.rinovyx_order_financial_snapshots
           (snapshot_id, tenant_id, order_id, currency_code,
            currency_minor_unit_exponent, merchandise_subtotal_minor_units,
            discount_minor_units, tax_minor_units, shipping_minor_units,
            other_charge_minor_units, payable_total_minor_units, calculation_version)
         VALUES ($1::uuid, $2, $3::uuid, 'USD', 2, $4, 0, 0, 0, 0, $4,
                 'legacy-subtotal-only-v1')`,
        [financialSnapshotId, tenantId, orderId, productTotalMinorUnits]
      );
      await seed.query(
        `INSERT INTO public.rinovyx_deposit_order_snapshots
           (snapshot_id, tenant_id, order_id, currency_code,
            currency_minor_unit_exponent, product_total_minor_units,
            deposit_minor_units, seller_remaining_minor_units,
            commission_policy_version, seller_deposit_terms_acceptance_id,
            calculation_version)
         VALUES ($1::uuid, $2, $3::uuid, 'USD', 2, $4, $5, $6, $7, $8::uuid,
                 'basis-points-half-up-v1')`,
        [
          depositSnapshotId, tenantId, orderId, productTotalMinorUnits,
          depositMinorUnits, productTotalMinorUnits - depositMinorUnits,
          policyVersion, termsAcceptanceId
        ]
      );
      await seed.query(
        `INSERT INTO public.rinovyx_deposit_order_item_snapshots
           (item_snapshot_id, tenant_id, order_id, snapshot_id, order_item_id,
            category_code, rate_bps, line_total_minor_units, deposit_minor_units,
            seller_remaining_minor_units)
         VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5::uuid,
                 'apparel_bags_shoes', 700, $6, $7, $8)`,
        [
          depositItemSnapshotId, tenantId, orderId, depositSnapshotId, orderItemId,
          productTotalMinorUnits, depositMinorUnits, productTotalMinorUnits - depositMinorUnits
        ]
      );
      await seed.query("COMMIT");
    } catch (error) {
      await seed.query("ROLLBACK");
      throw error;
    } finally {
      seed.release();
    }

    const evidence = await admin.connect();
    try {
      await evidence.query("BEGIN");
      await evidence.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      await evidence.query(
        `INSERT INTO public.rinovyx_deposit_payment_declarations
           (declaration_id, tenant_id, order_id, idempotency_key, amount_minor_units,
            destination_account_ref, transfer_reference)
         VALUES ($1::uuid, $2, $3::uuid, $4, $5, $6, $7)`,
        [
          declarationId, tenantId, orderId, `transfer-declaration:${orderId}`,
          depositMinorUnits, destinationAccountRef, transferReference
        ]
      );
      await evidence.query(
        `INSERT INTO public.rinovyx_deposit_ledger_events
           (event_id, tenant_id, order_id, declaration_id, event_type, idempotency_key,
            amount_minor_units, destination_account_ref, transfer_reference,
            actor_type, occurred_at)
         VALUES ($1::uuid, $2, $3::uuid, $4::uuid, 'payment_reported', $5,
                 $6, $7, $8, 'buyer', $9)`,
        [
          randomUUID(), tenantId, orderId, declarationId, `payment-reported:${orderId}`,
          depositMinorUnits, destinationAccountRef, transferReference, paymentReportedAt
        ]
      );
      await evidence.query(
        `INSERT INTO public.rinovyx_deposit_ledger_events
           (event_id, tenant_id, order_id, declaration_id, event_type, idempotency_key,
            amount_minor_units, bank_transaction_id, bank_settled_at,
            destination_account_ref, transfer_reference, actor_type, occurred_at)
         VALUES ($1::uuid, $2, $3::uuid, $4::uuid, 'deposit_verified', $5,
                 $6, $7, $8, $9, $10, 'bank', $8)`,
        [
          randomUUID(), tenantId, orderId, declarationId, `deposit-verified:${orderId}`,
          depositMinorUnits, `bank-txn-${orderId}`, bankSettledAt,
          destinationAccountRef, transferReference
        ]
      );
      await evidence.query(
        `UPDATE public.orders
            SET status = 'confirmed', confirmed_at = $3, updated_at = clock_timestamp()
          WHERE tenant_id = $1 AND order_id = $2::uuid`,
        [tenantId, orderId, confirmedAt]
      );
      await evidence.query(
        `INSERT INTO public.rinovyx_deposit_ledger_events
           (event_id, tenant_id, order_id, event_type, idempotency_key,
            actor_type, actor_user_id, occurred_at)
         VALUES ($1::uuid, $2, $3::uuid, 'seller_accepted', $4,
                 'seller', $5::uuid, $6)`,
        [randomUUID(), tenantId, orderId, `seller-accepted:${orderId}`, sellerUserId, sellerAcceptedAt]
      );
      await evidence.query(
        `UPDATE public.orders
            SET fulfillment_status = 'dispatched', updated_at = clock_timestamp()
          WHERE tenant_id = $1 AND order_id = $2::uuid`,
        [tenantId, orderId]
      );
      await evidence.query(
        `INSERT INTO public.rinovyx_public_order_receipt_confirmations
           (confirmation_id, tenant_id, order_id, token_hash, expires_at)
         VALUES ($1::uuid, $2, $3::uuid, $4, clock_timestamp() + interval '180 days')`,
        [randomUUID(), tenantId, orderId, tokenHash]
      );
      await evidence.query(
        `INSERT INTO public.rinovyx_deposit_ledger_events
           (event_id, tenant_id, order_id, event_type, idempotency_key,
            actor_type, actor_user_id, occurred_at)
         VALUES ($1::uuid, $2, $3::uuid, 'delivered', $4,
                 'seller', $5::uuid, $6)`,
        [randomUUID(), tenantId, orderId, `delivery-notice:${orderId}`, sellerUserId, noticeAt]
      );
      await evidence.query(
        `INSERT INTO public.rinovyx_delivery_confirmation_workflows
           (tenant_id, order_id, state, notice_at, deadline_at)
         VALUES ($1, $2::uuid, 'awaiting_buyer', $3, $4)`,
        [tenantId, orderId, noticeAt, deadlineAt]
      );
      await evidence.query(
        `INSERT INTO public.rinovyx_delivery_confirmation_events
           (event_id, tenant_id, order_id, event_type, actor_type,
            actor_user_id, idempotency_key, details, occurred_at)
         VALUES ($1::uuid, $2, $3::uuid, 'seller_notice', 'seller',
                 $4::uuid, $5, jsonb_build_object('deadlineAt', $6), $7)`,
        [randomUUID(), tenantId, orderId, sellerUserId, `seller-notice:${orderId}`, deadlineAt.toISOString(), noticeAt]
      );
      if (withActiveHold) {
        await evidence.query(
          `INSERT INTO public.rinovyx_financial_settlement_holds
             (tenant_id, order_id, hold_code, source_ref)
           VALUES ($1, $2::uuid, 'manual_review', $3)`,
          [tenantId, orderId, `fixture-hold:${orderId}`]
        );
      }
      await evidence.query("COMMIT");
    } catch (error) {
      await evidence.query("ROLLBACK");
      throw error;
    } finally {
      evidence.release();
    }

    return { tenantId, orderId, tokenHash };
  }

  it("settles the exact verified deposit after timeout with one balanced journal and one outbox event", async () => {
    const { tenantId, orderId } = await createEligibleFinancialOrder(3);
    const processed = await admin.query<{ processed: number }>(
      "SELECT public.rinovyx_auto_confirm_expired_delivery_windows(100) AS processed"
    );
    expect(processed.rows[0]?.processed).toBeGreaterThanOrEqual(1);

    const result = await admin.query<{
      state: string;
      buyer_receipts: string;
      recognized_events: string;
      recognized_amount: string;
      settlement_batches: string;
      outbox_events: string;
      debit_total: string;
      credit_total: string;
    }>(
      `SELECT workflow.state,
              (SELECT count(*)::text FROM public.rinovyx_deposit_ledger_events event
                WHERE event.tenant_id = workflow.tenant_id AND event.order_id = workflow.order_id
                  AND event.event_type = 'buyer_receipt_confirmed') AS buyer_receipts,
              (SELECT count(*)::text FROM public.rinovyx_deposit_ledger_events event
                WHERE event.tenant_id = workflow.tenant_id AND event.order_id = workflow.order_id
                  AND event.event_type = 'platform_share_recognized') AS recognized_events,
              (SELECT COALESCE(sum(event.amount_minor_units), 0)::text
                 FROM public.rinovyx_deposit_ledger_events event
                WHERE event.tenant_id = workflow.tenant_id AND event.order_id = workflow.order_id
                  AND event.event_type = 'platform_share_recognized') AS recognized_amount,
              (SELECT count(*)::text FROM public.rinovyx_financial_journal_batches batch
                WHERE batch.tenant_id = workflow.tenant_id AND batch.order_id = workflow.order_id
                  AND batch.source_operation = 'commission_settlement') AS settlement_batches,
              (SELECT count(*)::text FROM public.rinovyx_financial_outbox outbox
                WHERE outbox.tenant_id = workflow.tenant_id AND outbox.order_id = workflow.order_id
                  AND outbox.event_type = 'commission_settled') AS outbox_events,
              (SELECT COALESCE(sum(line.amount_minor_units) FILTER (WHERE line.side = 'debit'), 0)::text
                 FROM public.rinovyx_financial_journal_lines line
                 JOIN public.rinovyx_financial_journal_batches batch
                   ON batch.tenant_id = line.tenant_id AND batch.batch_id = line.batch_id
                WHERE batch.tenant_id = workflow.tenant_id AND batch.order_id = workflow.order_id
                  AND batch.source_operation = 'commission_settlement') AS debit_total,
              (SELECT COALESCE(sum(line.amount_minor_units) FILTER (WHERE line.side = 'credit'), 0)::text
                 FROM public.rinovyx_financial_journal_lines line
                 JOIN public.rinovyx_financial_journal_batches batch
                   ON batch.tenant_id = line.tenant_id AND batch.batch_id = line.batch_id
                WHERE batch.tenant_id = workflow.tenant_id AND batch.order_id = workflow.order_id
                  AND batch.source_operation = 'commission_settlement') AS credit_total
         FROM public.rinovyx_delivery_confirmation_workflows workflow
        WHERE workflow.tenant_id = $1 AND workflow.order_id = $2::uuid`,
      [tenantId, orderId]
    );
    expect(result.rows[0]).toEqual({
      state: "auto_confirmed",
      buyer_receipts: "0",
      recognized_events: "1",
      recognized_amount: String(depositMinorUnits),
      settlement_batches: "1",
      outbox_events: "1",
      debit_total: String(depositMinorUnits),
      credit_total: String(depositMinorUnits)
    });

    const retry = await admin.query<{ settled: boolean }>(
      "SELECT public.rinovyx_try_settle_commission($1, $2::uuid) AS settled",
      [tenantId, orderId]
    );
    expect(retry.rows[0]?.settled).toBe(true);
    const repeated = await admin.query<{ events: string; batches: string; outbox: string }>(
      `SELECT
         (SELECT count(*)::text FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = $1 AND order_id = $2::uuid AND event_type = 'platform_share_recognized') AS events,
         (SELECT count(*)::text FROM public.rinovyx_financial_journal_batches
           WHERE tenant_id = $1 AND order_id = $2::uuid AND source_operation = 'commission_settlement') AS batches,
         (SELECT count(*)::text FROM public.rinovyx_financial_outbox
           WHERE tenant_id = $1 AND order_id = $2::uuid AND event_type = 'commission_settled') AS outbox`,
      [tenantId, orderId]
    );
    expect(repeated.rows[0]).toEqual({ events: "1", batches: "1", outbox: "1" });
  }, 30_000);

  it("does not settle before the deadline and does not settle after a timely buyer objection", async () => {
    const beforeDeadline = await createEligibleFinancialOrder(1);
    const early = await admin.query<{ settled: boolean }>(
      "SELECT public.rinovyx_try_settle_commission($1, $2::uuid) AS settled",
      [beforeDeadline.tenantId, beforeDeadline.orderId]
    );
    expect(early.rows[0]?.settled).toBe(false);

    const buyerResponse = await admin.query<{ result: { status: string; replayed: boolean } }>(
      "SELECT public.rinovyx_submit_buyer_delivery_response($1::bytea, 'object_delivery', $2::text) AS result",
      [beforeDeadline.tokenHash, `buyer-objection:${randomUUID()}`]
    );
    expect(buyerResponse.rows[0]?.result).toEqual({ status: "objection_open", replayed: false });

    const worker = await admin.query<{ processed: number }>(
      "SELECT public.rinovyx_auto_confirm_expired_delivery_windows(100) AS processed"
    );
    expect(worker.rows[0]?.processed).toBeGreaterThanOrEqual(0);
    const blocked = await admin.query<{ state: string; cases: string; settlements: string }>(
      `SELECT workflow.state,
              (SELECT count(*)::text FROM public.rinovyx_public_order_cases buyer_case
                WHERE buyer_case.tenant_id = workflow.tenant_id AND buyer_case.order_id = workflow.order_id
                  AND buyer_case.state IN ('open','responded')) AS cases,
              (SELECT count(*)::text FROM public.rinovyx_financial_journal_batches batch
                WHERE batch.tenant_id = workflow.tenant_id AND batch.order_id = workflow.order_id
                  AND batch.source_operation = 'commission_settlement') AS settlements
         FROM public.rinovyx_delivery_confirmation_workflows workflow
        WHERE workflow.tenant_id = $1 AND workflow.order_id = $2::uuid`,
      [beforeDeadline.tenantId, beforeDeadline.orderId]
    );
    expect(blocked.rows[0]).toEqual({ state: "objection_open", cases: "1", settlements: "0" });
  }, 30_000);

  it("keeps timeout auto-confirmation operational but blocks settlement while a financial hold is active", async () => {
    const { tenantId, orderId } = await createEligibleFinancialOrder(3, true);
    await admin.query("SELECT public.rinovyx_auto_confirm_expired_delivery_windows(100)");
    const result = await admin.query<{ state: string; settlements: string; recognized: string }>(
      `SELECT workflow.state,
              (SELECT count(*)::text FROM public.rinovyx_financial_journal_batches batch
                WHERE batch.tenant_id = workflow.tenant_id AND batch.order_id = workflow.order_id
                  AND batch.source_operation = 'commission_settlement') AS settlements,
              (SELECT count(*)::text FROM public.rinovyx_deposit_ledger_events event
                WHERE event.tenant_id = workflow.tenant_id AND event.order_id = workflow.order_id
                  AND event.event_type = 'platform_share_recognized') AS recognized
         FROM public.rinovyx_delivery_confirmation_workflows workflow
        WHERE workflow.tenant_id = $1 AND workflow.order_id = $2::uuid`,
      [tenantId, orderId]
    );
    expect(result.rows[0]).toEqual({ state: "auto_confirmed", settlements: "0", recognized: "0" });
  }, 30_000);
});
