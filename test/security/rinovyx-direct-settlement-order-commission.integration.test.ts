import { createHash, randomUUID } from "node:crypto";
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
const priorEncryptionKey = process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY;
const priorReceiptTokenKey = process.env.RINOVYX_BUYER_RECEIPT_TOKEN_HMAC_KEY;

postgresDescribe("RINOVYX V1 direct-settlement order-to-commission PostgreSQL acceptance", () => {
  const admin = new Pool({ connectionString: databaseUrl, max: 4 });
  afterAll(async () => { await admin.end(); });
  afterEach(() => {
    if (priorBaseDomain === undefined) delete process.env.RINOVYX_BASE_DOMAIN;
    else process.env.RINOVYX_BASE_DOMAIN = priorBaseDomain;
    if (priorEncryptionKey === undefined) delete process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY;
    else process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY = priorEncryptionKey;
    if (priorReceiptTokenKey === undefined) delete process.env.RINOVYX_BUYER_RECEIPT_TOKEN_HMAC_KEY;
    else process.env.RINOVYX_BUYER_RECEIPT_TOKEN_HMAC_KEY = priorReceiptTokenKey;
  });

  it("requires buyer-submitted evidence before commission even when seller attestation exists", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY = Buffer.alloc(32, 0x5a).toString("base64");
    process.env.RINOVYX_BUYER_RECEIPT_TOKEN_HMAC_KEY = Buffer.alloc(32, 0x6b).toString("base64");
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

    const storedObjects = new Map<string, { bytes: Buffer; contentType: string; digest: string }>();
    const receiptStorage = {
      createUploadUrl: (key: string) => ({ url: `https://private-storage.test/${key}`, expiresAt: new Date(Date.now() + 300_000).toISOString() }),
      createHeadUrl: (key: string) => ({ url: `https://private-storage.test/${key}`, expiresAt: new Date(Date.now() + 60_000).toISOString() }),
      createDeleteUrl: (key: string) => ({ url: `https://private-storage.test/${key}`, expiresAt: new Date(Date.now() + 60_000).toISOString() }),
      createDownloadUrl: (key: string) => ({ url: `https://private-storage.test/${key}`, expiresAt: new Date(Date.now() + 60_000).toISOString() })
    };
    const fetcher: typeof fetch = async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
      const key = url.pathname.replace(/^\\//u, "");
      const method = init?.method ?? "GET";
      if (method === "PUT") {
        const headers = new Headers(init?.headers);
        storedObjects.set(key, {
          bytes: Buffer.from(init?.body as ArrayBuffer),
          contentType: headers.get("content-type") ?? "",
          digest: headers.get("x-amz-meta-sha256") ?? ""
        });
        return new Response(null, { status: 200 });
      }
      if (method === "HEAD") {
        const object = storedObjects.get(key);
        if (!object) return new Response(null, { status: 404 });
        return new Response(null, { status: 200, headers: {
          "content-length": String(object.bytes.length),
          "content-type": object.contentType,
          "x-amz-meta-sha256": object.digest
        } });
      }
      if (method === "DELETE") {
        storedObjects.delete(key);
        return new Response(null, { status: 204 });
      }
      return new Response(null, { status: 404 });
    };
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createRinovyxPublicStorefrontRouter(admin, {
      receiptStorage: receiptStorage as never,
      fetcher
    }));
    app.use(createRinovyxOrderRouter(admin));
    app.use(createRinovyxFulfillmentRouter(admin));
    app.use(createRinovyxCommissionRouter(admin));

    const intentPayload = {
      name: "Synthetic Buyer",
      phone: "+989120000001",
      items: [{ productId, quantity: 1 }],
      idempotencyKey: randomUUID(),
      termsVersion: "storefront-direct-settlement-v1",
      termsAccepted: true,
      shareContactWithSeller: true
    };
    const intent = await request(app)
      .post("/api/public/storefront/orders")
      .set("Host", `${slug}.rinovyx.ir`)
      .send(intentPayload);

    expect(intent.status).toBe(201);
    expect(intent.body).toMatchObject({
      status: "submitted_to_seller",
      buyerPaysSellerDirectly: true,
      paymentRequiredThroughRinovyx: false
    });
    expect(intent.body.buyerReceiptToken).toMatch(/^[a-f0-9]{64}$/u);
    expect(intent.body.buyerReceiptUploadPath).toBe("/api/public/storefront/orders/receipt-evidence");
    const orderId = String(intent.body.orderId);
    const replayedIntent = await request(app)
      .post("/api/public/storefront/orders")
      .set("Host", `${slug}.rinovyx.ir`)
      .send(intentPayload);
    expect(replayedIntent.status).toBe(200);
    expect(replayedIntent.body.replayed).toBe(true);
    expect(replayedIntent.body.orderId).toBe(orderId);
    expect(replayedIntent.body.buyerReceiptToken).toBe(intent.body.buyerReceiptToken);

    const tokenHash = createHash("sha256").update(String(intent.body.buyerReceiptToken), "utf8").digest();
    const persistedToken = await admin.query<{ token_hash: Buffer }>(
      `SELECT token_hash FROM rinovyx_public_order_receipt_confirmations
        WHERE order_id = $1::uuid`,
      [orderId]
    );
    expect(persistedToken.rows).toHaveLength(1);
    expect(persistedToken.rows[0]!.token_hash).toEqual(tokenHash);

    const storedContact = await admin.query<{
      buyer_name: string;
      buyer_email: string | null;
      buyer_phone: string | null;
      buyer_notes: string | null;
      buyer_name_ciphertext: string;
      buyer_phone_ciphertext: string | null;
      customer_name: string;
      customer_email: string | null;
      customer_phone: string | null;
    }>(
      `SELECT private_contact.buyer_name, private_contact.buyer_email,
              private_contact.buyer_phone, private_contact.buyer_notes,
              private_contact.buyer_name_ciphertext, private_contact.buyer_phone_ciphertext,
              customer.name AS customer_name, customer.email AS customer_email,
              customer.phone AS customer_phone
         FROM orders
         JOIN customers customer
           ON customer.tenant_id = orders.tenant_id AND customer.customer_id = orders.customer_id
         JOIN rinovyx_private_buyer_contacts private_contact
           ON private_contact.tenant_id = orders.tenant_id AND private_contact.customer_id = orders.customer_id
        WHERE orders.tenant_id = $1 AND orders.order_id = $2::uuid`,
      [tenantId, orderId]
    );
    expect(storedContact.rows).toHaveLength(1);
    expect(storedContact.rows[0]).toMatchObject({
      buyer_name: "خریدار خصوصی",
      buyer_email: null,
      buyer_phone: null,
      buyer_notes: null,
      customer_name: "خریدار خصوصی",
      customer_email: null,
      customer_phone: null
    });
    expect(storedContact.rows[0]!.buyer_name_ciphertext).toMatch(/^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$/u);
    expect(storedContact.rows[0]!.buyer_name_ciphertext).not.toContain("Synthetic Buyer");
    expect(storedContact.rows[0]!.buyer_phone_ciphertext).toMatch(/^v1[.]/u);

    const sellerContact = await request(app)
      .get(`/store/orders/${orderId}/buyer-contact`)
      .query({ tenantId });
    // Storefront transport and buyer consent do not prove seller-owned acquisition.
    // This direct-settlement order has unknown provenance and must remain mediated.
    expect(sellerContact.status).toBe(404);
    expect(sellerContact.body).toEqual({ error: "buyer_contact_not_available" });
    expect(sellerContact.headers["cache-control"]).toBe("no-store");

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

    const assessmentBeforeBuyerEvidence = await request(app)
      .post(`/commission/orders/${orderId}/assess`)
      .query({ tenantId })
      .send({});
    expect(assessmentBeforeBuyerEvidence.status).toBe(409);
    expect(assessmentBeforeBuyerEvidence.body).toEqual({ error: "buyer_payment_evidence_required" });

    const buyerReceipt = await request(app)
      .post("/api/public/storefront/orders/receipt-evidence")
      .set("Authorization", "Bearer " + String(intent.body.buyerReceiptToken))
      .set("Content-Type", "application/pdf")
      .send(Buffer.from("%PDF-1.4 synthetic buyer payment receipt"));
    expect(buyerReceipt.status).toBe(202);
    expect(buyerReceipt.body.status).toBe("submitted_unverified");
    expect(storedObjects.size).toBe(1);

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
      seller_attestation_count: string;
      buyer_evidence_count: string;
      assessment_count: string;
      ledger_count: string;
      ledger_amount: string;
      policy_version: string;
      gross_basis: string;
    }>(
      `SELECT orders.status, orders.fulfillment_status, orders.buyer_received_at,
              (SELECT count(*)::text FROM rinovyx_order_payment_receipts receipt
                WHERE receipt.tenant_id = orders.tenant_id AND receipt.order_id = orders.order_id) AS seller_attestation_count,
              (SELECT count(*)::text FROM rinovyx_private_buyer_receipt_evidence evidence
                WHERE evidence.tenant_id = orders.tenant_id AND evidence.order_id = orders.order_id
                  AND evidence.evidence_status IN ('submitted', 'verified')) AS buyer_evidence_count,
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
      seller_attestation_count: "1",
      buyer_evidence_count: "1",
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
