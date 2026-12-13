import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { createRinovyxPublicStorefrontRouter } from "../../src/api/rinovyx-public-storefront-router.js";
import { createRinovyxOrderRouter } from "../../src/api/rinovyx-order-router.js";
import { createRinovyxFulfillmentRouter } from "../../src/api/rinovyx-fulfillment-router.js";
import { createRinovyxCommissionRouter } from "../../src/api/rinovyx-commission-router.js";
import { createTestPrincipal } from "./test-principal.js";

const databaseUrl = process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe = describe.skipIf(!databaseUrl);
const priorBaseDomain = process.env.RINOVYX_BASE_DOMAIN;

postgresDescribe("RINOVYX V1 direct-settlement order-to-commission PostgreSQL acceptance", () => {
  const admin = new Pool({ connectionString: databaseUrl, max: 4 });
  afterAll(async () => { await admin.end(); });
  afterEach(() => {
    if (priorBaseDomain === undefined) delete process.env.RINOVYX_BASE_DOMAIN;
    else process.env.RINOVYX_BASE_DOMAIN = priorBaseDomain;
  });

  it("records a public intent, seller confirms, fulfils, attests direct payment and assesses V3 commission", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const tenantId = `direct-e2e-${randomUUID()}`;
    const slug = `e2e-${randomUUID().replaceAll("-", "").slice(0, 20)}`;
    const userId = randomUUID();
    const productId = randomUUID();
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: `rinovyx-direct-e2e-${userId}`,
      userId
    });

    await admin.query("INSERT INTO users (id) VALUES ($1::uuid)", [userId]);
    await admin.query(
      `INSERT INTO tenants
         (id, name, currency_code, currency_minor_unit_exponent,
          storefront_slug, storefront_status, storefront_published_at)
       VALUES ($1, 'RINOVYX direct settlement E2E', 'IRR', 0, $2, 'published', clock_timestamp())`,
      [tenantId, slug]
    );
    await admin.query(
      `INSERT INTO tenant_memberships
         (tenant_id, user_id, internal_user_id, role)
       VALUES ($1, $2, $3::uuid, 'owner')`,
      [tenantId, userId, userId]
    );
    await admin.query(
      `INSERT INTO products
         (product_id, tenant_id, name, price_minor_units, category_code,
          availability_status, stock_quantity)
       VALUES ($1::uuid, $2, 'Synthetic V1 E2E Product', 1000000,
               'apparel_bags_shoes', 'active', 10)`,
      [productId, tenantId]
    );
    const policy = await admin.query<{ terms_digest: string; rate_bps: number }>(
      `SELECT policy.terms_digest, rate.rate_bps
         FROM rinovyx_commission_policy_versions policy
         JOIN rinovyx_commission_category_rates rate
           ON rate.policy_version = policy.policy_version
        WHERE policy.policy_version = 'pilot-2026-12-v3'
          AND rate.category_code = 'apparel_bags_shoes'`
    );
    expect(policy.rows).toHaveLength(1);
    const termsDigest = policy.rows[0]!.terms_digest;
    const rateBps = Number(policy.rows[0]!.rate_bps);

    const acceptanceClient = await admin.connect();
    try {
      await acceptanceClient.query("BEGIN");
      await acceptanceClient.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      await acceptanceClient.query(
        `INSERT INTO rinovyx_store_commission_policy_acceptances
           (acceptance_id, tenant_id, policy_version, accepted_by_user_id, presented_terms_digest)
         VALUES ($1::uuid, $2, 'pilot-2026-12-v3', $3::uuid, $4)`,
        [randomUUID(), tenantId, userId, termsDigest]
      );
      await acceptanceClient.query("COMMIT");
    } catch (error) {
      await acceptanceClient.query("ROLLBACK");
      throw error;
    } finally {
      acceptanceClient.release();
    }

    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createRinovyxPublicStorefrontRouter(admin));
    app.use(createRinovyxOrderRouter(admin));
    app.use(createRinovyxFulfillmentRouter(admin));
    app.use(createRinovyxCommissionRouter(admin));

    const intent = await request(app)
      .post("/api/public/storefront/orders")
      .set("Host", `${slug}.rinovyx.ir`)
      .send({
        name: "Synthetic Buyer",
        phone: "+989120000001",
        items: [{ productId, quantity: 1 }],
        idempotencyKey: `direct-e2e-${randomUUID()}`,
        termsVersion: "storefront-direct-settlement-v1",
        termsAccepted: true,
        shareContactWithSeller: true
      });

    expect(intent.status).toBe(201);
    expect(intent.body).toMatchObject({
      status: "submitted_to_seller",
      buyerPaysSellerDirectly: true,
      paymentRequiredThroughRinovyx: false
    });
    const orderId = String(intent.body.orderId);

    const legacyReceipt = await request(app)
      .post("/api/public/storefront/orders/receipt-evidence")
      .set("Authorization", "Bearer " + "a".repeat(64))
      .set("Content-Type", "application/pdf")
      .send(Buffer.from("%PDF-1.4 synthetic"));
    expect(legacyReceipt.status).toBe(404);
    expect(legacyReceipt.body).toEqual({ error: "buyer_receipt_evidence_not_in_v1" });

    const legacyConfirmation = await request(app)
      .post("/api/public/storefront/orders/confirm-receipt")
      .send({ token: "b".repeat(64) });
    expect(legacyConfirmation.status).toBe(404);
    expect(legacyConfirmation.body).toEqual({ error: "buyer_receipt_evidence_not_in_v1" });

    const legacyStatus = await request(app)
      .post("/api/public/storefront/orders/status")
      .send({ token: "c".repeat(64) });
    expect(legacyStatus.status).toBe(404);
    expect(legacyStatus.body).toEqual({ error: "legacy_buyer_token_flow_not_in_v1" });

    const missingScopeAcknowledgement = await request(app)
      .post(`/store/orders/${orderId}/confirm`)
      .query({ tenantId })
      .send({});
    expect(missingScopeAcknowledgement.status).toBe(409);
    expect(missingScopeAcknowledgement.body).toEqual({ error: "financial_scope_ack_required" });

    const confirm = await request(app)
      .post(`/store/orders/${orderId}/confirm`)
      .query({ tenantId })
      .send({ confirmSubtotalOnly: true });
    expect(confirm.status).toBe(200);
    expect(confirm.body.status).toBe("confirmed");

    const preparation = await request(app)
      .post(`/store/orders/${orderId}/fulfillment/advance`)
      .query({ tenantId }).send({ note: "Synthetic preparation" });
    const dispatch = await request(app)
      .post(`/store/orders/${orderId}/fulfillment/advance`)
      .query({ tenantId }).send({ note: "Synthetic dispatch" });
    const completion = await request(app)
      .post(`/store/orders/${orderId}/fulfillment/advance`)
      .query({ tenantId }).send({ note: "Synthetic completion" });
    expect(preparation.body.fulfillmentStatus).toBe("preparing");
    expect(dispatch.body.fulfillmentStatus).toBe("dispatched");
    expect(completion.body.fulfillmentStatus).toBe("completed");

    const assessmentBeforeAttestation = await request(app)
      .post(`/commission/orders/${orderId}/assess`)
      .query({ tenantId })
      .send({});
    expect(assessmentBeforeAttestation.status).toBe(409);
    expect(assessmentBeforeAttestation.body).toEqual({ error: "payment_receipt_required" });

    const attestation = await request(app)
      .post(`/store/orders/${orderId}/payment-receipt`)
      .query({ tenantId })
      .send({ idempotencyKey: `seller-attest-${randomUUID()}` });
    expect(attestation.status).toBe(201);
    expect(attestation.body.receipt).toMatchObject({
      assertionType: "seller_full_payment",
      evidenceType: "seller_attestation",
      verificationState: "seller_reported_unverified",
      fundsFlow: "buyer_to_seller_direct",
      independentlyVerified: false,
      platformReceivedFunds: false
    });

    const assessment = await request(app)
      .post(`/commission/orders/${orderId}/assess`)
      .query({ tenantId })
      .send({});
    expect(assessment.status).toBe(201);
    expect(assessment.body.idempotent).toBe(false);
    expect(assessment.body.assessment).toMatchObject({
      order_id: orderId,
      currency_code: "IRR",
      state: "payable"
    });
    const expectedCommission = (1_000_000n * BigInt(rateBps) + 5_000n) / 10_000n;
    expect(BigInt(assessment.body.assessment.commission_minor_units)).toBe(expectedCommission);

    const persisted = await admin.query<{
      status: string;
      fulfillment_status: string;
      buyer_received_at: Date | null;
      receipt_count: string;
      assessment_count: string;
      ledger_count: string;
      ledger_amount: string;
      policy_version: string;
      gross_basis: string;
    }>(
      `SELECT orders.status, orders.fulfillment_status, orders.buyer_received_at,
              (SELECT count(*)::text FROM rinovyx_order_payment_receipts receipt
                WHERE receipt.tenant_id = orders.tenant_id AND receipt.order_id = orders.order_id) AS receipt_count,
              (SELECT count(*)::text FROM rinovyx_commission_assessments assessment
                WHERE assessment.tenant_id = orders.tenant_id AND assessment.order_id = orders.order_id) AS assessment_count,
              (SELECT count(*)::text FROM rinovyx_financial_ledger ledger
                WHERE ledger.tenant_id = orders.tenant_id AND ledger.entry_type = 'commission_assessed'
                  AND ledger.reference_id = (SELECT assessment_id FROM rinovyx_commission_assessments
                    WHERE tenant_id = orders.tenant_id AND order_id = orders.order_id)) AS ledger_count,
              (SELECT amount_minor_units::text FROM rinovyx_financial_ledger ledger
                WHERE ledger.tenant_id = orders.tenant_id AND ledger.entry_type = 'commission_assessed'
                  AND ledger.reference_id = (SELECT assessment_id FROM rinovyx_commission_assessments
                    WHERE tenant_id = orders.tenant_id AND order_id = orders.order_id)) AS ledger_amount,
              (SELECT commission_policy_version FROM order_items
                WHERE tenant_id = orders.tenant_id AND order_id = orders.order_id LIMIT 1) AS policy_version,
              (SELECT gross_minor_units::text FROM rinovyx_order_financial_item_allocations allocation
                WHERE allocation.tenant_id = orders.tenant_id AND allocation.order_id = orders.order_id LIMIT 1) AS gross_basis
         FROM orders WHERE tenant_id = $1 AND order_id = $2::uuid`,
      [tenantId, orderId]
    );
    expect(persisted.rows).toHaveLength(1);
    expect(persisted.rows[0]).toMatchObject({
      status: "fulfilled",
      fulfillment_status: "completed",
      buyer_received_at: null,
      receipt_count: "1",
      assessment_count: "1",
      ledger_count: "1",
      policy_version: "pilot-2026-12-v3",
      gross_basis: "1000000"
    });
    expect(persisted.rows[0]!.ledger_amount).toBe(assessment.body.assessment.commission_minor_units);

    const replay = await request(app)
      .post(`/commission/orders/${orderId}/assess`)
      .query({ tenantId })
      .send({});
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent).toBe(true);
    expect((await admin.query(
      `SELECT count(*)::text AS count FROM rinovyx_financial_ledger
        WHERE tenant_id = $1 AND entry_type = 'commission_assessed'
          AND reference_id = (SELECT assessment_id FROM rinovyx_commission_assessments
            WHERE tenant_id = $1 AND order_id = $2::uuid)`,
      [tenantId, orderId]
    )).rows[0]!.count).toBe("1");
  });
});
