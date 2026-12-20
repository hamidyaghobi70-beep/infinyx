import { randomBytes, randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { createTestPrincipal } from "../security/test-principal.js";
import { markVerifiedWebSession } from "../../src/core/verified-web-session.js";
import { createWebSessionAuthenticatedPrincipal } from "../../src/core/authenticated-principal.js";
import { createRinovyxOrderRouter } from "../../src/api/rinovyx-order-router.js";
import { createPlatformFinanceRouter } from "../../src/api/platform-finance-router.js";

const databaseUrl = process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe = describe.skipIf(!databaseUrl);

postgresDescribe("RINOVYX order deposit finance on disposable PostgreSQL", () => {
  let adminPool: Pool;
  let tenantPool: Pool;
  let financePool: Pool;
  let tenantRole: string;
  let financeRole: string;
  let tenantId: string;
  let sellerUserId: string;
  let financeUserId: string;
  let reviewerUserId: string;
  let ownerUserId: string;
  let buyerUserId: string;
  let productId: string;
  let orderId: string;
  let submissionId: string;
  let duplicateSubmissionId: string;
  let financeApp: express.Express;
  let reviewApp: express.Express;
  let orderApp: express.Express;

  beforeAll(async () => {
    adminPool = new Pool({ connectionString: databaseUrl, ssl: false });
    tenantRole = `rinovyx_order_finance_tenant_${randomUUID().replaceAll("-", "")}`;
    financeRole = `rinovyx_order_finance_staff_${randomUUID().replaceAll("-", "")}`;
    const tenantPassword = randomBytes(32).toString("hex");
    const financePassword = randomBytes(32).toString("hex");
    tenantId = `deposit-${randomUUID()}`;
    sellerUserId = randomUUID();
    financeUserId = randomUUID();
    reviewerUserId = randomUUID();
    ownerUserId = randomUUID();
    buyerUserId = randomUUID();
    productId = randomUUID();
    orderId = randomUUID();
    submissionId = randomUUID();
    duplicateSubmissionId = randomUUID();

    await adminPool.query(
      `CREATE ROLE ${tenantRole} LOGIN PASSWORD '${tenantPassword}' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`
    );
    await adminPool.query(`GRANT USAGE ON SCHEMA public TO ${tenantRole}`);
    await adminPool.query(`GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO ${tenantRole}`);
    await adminPool.query(`GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO ${tenantRole}`);
    await adminPool.query(`GRANT infinyx_app TO ${tenantRole}`);

    await adminPool.query(
      `CREATE ROLE ${financeRole} LOGIN PASSWORD '${financePassword}' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`
    );
    await adminPool.query(`GRANT USAGE ON SCHEMA public TO ${financeRole}`);
    await adminPool.query(`GRANT infinyx_app TO ${financeRole}`);

    await adminPool.query(
      `INSERT INTO tenants (id, name, currency_code, currency_minor_unit_exponent)
       VALUES ($1, 'RINOVYX Deposit Finance Integration Store', 'IRR', 0)`,
      [tenantId]
    );
    await adminPool.query(
      "INSERT INTO users (id) VALUES ($1), ($2), ($3), ($4), ($5)",
      [sellerUserId, financeUserId, reviewerUserId, ownerUserId, buyerUserId]
    );
    await adminPool.query(
      `INSERT INTO tenant_memberships (tenant_id, user_id, internal_user_id, role)
       VALUES ($1, $2::text, $2::uuid, 'manager')`,
      [tenantId, sellerUserId]
    );
    await adminPool.query(
      `INSERT INTO products (product_id, tenant_id, name, description, sku, price_minor_units)
       VALUES ($1::uuid, $2, 'Deposit Finance Test Product', 'Disposable test product', 'DEP-FIN-01', 10000)`,
      [productId, tenantId]
    );

    await adminPool.query(
      "INSERT INTO platform_staff_accounts (user_id, created_by_user_id) VALUES ($1, $2)",
      [financeUserId, ownerUserId]
    );
    await adminPool.query(
      `INSERT INTO platform_staff_role_assignments (user_id, role_key, assigned_by_user_id)
       VALUES ($1, 'platform_finance_verifier', $2)`,
      [financeUserId, ownerUserId]
    );

    await adminPool.query(
      "INSERT INTO platform_staff_accounts (user_id, created_by_user_id) VALUES ($1, $2)",
      [reviewerUserId, ownerUserId]
    );
    await adminPool.query(
      `INSERT INTO platform_staff_role_assignments (user_id, role_key, assigned_by_user_id)
       VALUES ($1, 'platform_finance_reviewer', $2)`,
      [reviewerUserId, ownerUserId]
    );

    const tenantUrl = new URL(databaseUrl!);
    tenantUrl.username = tenantRole;
    tenantUrl.password = tenantPassword;
    tenantPool = new Pool({ connectionString: tenantUrl.toString(), ssl: false });

    const financeUrl = new URL(databaseUrl!);
    financeUrl.username = financeRole;
    financeUrl.password = financePassword;
    financePool = new Pool({ connectionString: financeUrl.toString(), ssl: false });

    const sellerPrincipal = await createTestPrincipal({
      issuer: "https://issuer.rinovyx.deposit.integration.test",
      audience: "rinovyx-deposit-integration-test",
      subject: "rinovyx-deposit-seller",
      userId: sellerUserId
    });
    orderApp = express();
    orderApp.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = sellerPrincipal;
      next();
    });
    orderApp.use(express.json());
    orderApp.use(createRinovyxOrderRouter(tenantPool));

    const created = await request(orderApp)
      .post("/store/orders")
      .query({ tenantId })
      .send({ items: [{ productId, quantity: 1 }] });
    expect(created.status).toBe(201);
    orderId = created.body.orderId as string;

    const confirmed = await request(orderApp)
      .post(`/store/orders/${orderId}/confirm`)
      .query({ tenantId })
      .send({});
    expect(confirmed.status).toBe(200);

    const now = new Date();
    const effectiveAt = now.toISOString();
    await adminPool.query(
      `INSERT INTO rinovyx_seller_commission_authorizations
         (tenant_id, seller_authorization_id, seller_authorization_version,
          seller_identity_reference, agreement_sha256, signed_at, effective_from)
       VALUES ($1, 'seller-agreement-001', 'v1', 'seller-ref-001', $2, $3, $3)`,
      [tenantId, "a".repeat(64), effectiveAt]
    );
    await adminPool.query(
      `INSERT INTO rinovyx_commission_policy_rates
         (policy_version, category_id, rate_bps, approval_document_sha256,
          approved_by_user_id, approved_at, effective_from)
       VALUES ('category-policy-v1', 'home_goods', 1000, $1, $2, $3, $3)`,
      ["b".repeat(64), ownerUserId, effectiveAt]
    );
    await adminPool.query(
      `INSERT INTO rinovyx_buyer_deposit_terms
         (terms_version, terms_document_sha256, approved_by_user_id, approved_at, effective_from)
       VALUES ('buyer-deposit-terms-v1', $1, $2, $3, $3)`,
      ["c".repeat(64), ownerUserId, effectiveAt]
    );
    const financeSeed = await adminPool.connect();
    try {
      await financeSeed.query("BEGIN");
      await financeSeed.query(
        `INSERT INTO rinovyx_order_finance_snapshots
           (finance_snapshot_id, tenant_id, order_id, gross_total_minor_units,
            deposit_minor_units, seller_direct_balance_minor_units, currency_code,
            currency_minor_unit_exponent, seller_authorization_id, seller_authorization_version,
            commission_policy_version, deposit_terms_version, attribution_reference, calculation_version)
         VALUES ($1::uuid, $2, $3::uuid, 10000, 1000, 9000, 'IRR', 0,
                 'seller-agreement-001', 'v1', 'category-policy-v1',
                 'buyer-deposit-terms-v1', 'storefront:direct:integration', 'v1')`,
        [randomUUID(), tenantId, orderId]
      );
      await financeSeed.query(
        `INSERT INTO rinovyx_order_finance_category_allocations
           (allocation_id, tenant_id, order_id, category_id, commission_policy_version,
            commission_rate_bps, commission_basis_minor_units, commission_minor_units,
            currency_code, currency_minor_unit_exponent)
         VALUES ($1::uuid, $2, $3::uuid, 'home_goods', 'category-policy-v1',
                 1000, 10000, 1000, 'IRR', 0)`,
        [randomUUID(), tenantId, orderId]
      );
      await financeSeed.query("COMMIT");
    } catch (error) {
      await financeSeed.query("ROLLBACK");
      throw error;
    } finally {
      financeSeed.release();
    }
    await adminPool.query(
      `INSERT INTO rinovyx_order_deposit_submissions
         (deposit_submission_id, tenant_id, order_id, amount_minor_units, currency_code,
          payment_reference, evidence_note, submitted_by_user_id, idempotency_key)
       VALUES ($1::uuid, $2, $3::uuid, 1000, 'IRR', 'BUYER-REFERENCE-001',
               'Buyer-provided transfer evidence only', $4::uuid, 'deposit-submit-integration-001')`,
      [submissionId, tenantId, orderId, buyerUserId]
    );

    await adminPool.query(
      `INSERT INTO rinovyx_order_deposit_submissions
         (deposit_submission_id, tenant_id, order_id, amount_minor_units, currency_code,
          payment_reference, evidence_note, submitted_by_user_id, idempotency_key)
       VALUES ($1::uuid, $2, $3::uuid, 1000, 'IRR', 'BUYER-REFERENCE-002',
               'Second unverified evidence item', $4::uuid, 'deposit-submit-integration-002')`,
      [duplicateSubmissionId, tenantId, orderId, buyerUserId]
    );

    const nowForSession = new Date();
    const session = markVerifiedWebSession({
      userId: financeUserId,
      issuer: "https://issuer.rinovyx.deposit.integration.test",
      subject: "rinovyx-deposit-finance-verifier",
      idleExpiresAt: new Date(nowForSession.getTime() + 60_000),
      absoluteExpiresAt: new Date(nowForSession.getTime() + 300_000),
      mfaAssurance: {
        authTime: Math.floor(nowForSession.getTime() / 1000),
        acr: "urn:rinovyx:loa:2",
        amr: ["pwd", "otp"]
      }
    });
    const financePrincipal = createWebSessionAuthenticatedPrincipal(
      session, "infinyx-api", nowForSession
    );
    financeApp = express();
    financeApp.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = financePrincipal;
      next();
    });
    financeApp.use(express.json());
    financeApp.use(createPlatformFinanceRouter(financePool, {
      requiredAcr: "urn:rinovyx:loa:2",
      requiredAmr: "otp",
      maxAgeSeconds: 300
    }, () => nowForSession));

    const reviewSession = markVerifiedWebSession({
      userId: reviewerUserId,
      issuer: "https://issuer.rinovyx.deposit.integration.test",
      subject: "rinovyx-deposit-finance-reviewer",
      idleExpiresAt: new Date(nowForSession.getTime() + 60_000),
      absoluteExpiresAt: new Date(nowForSession.getTime() + 300_000),
      mfaAssurance: {
        authTime: Math.floor(nowForSession.getTime() / 1000),
        acr: "urn:rinovyx:loa:2",
        amr: ["pwd", "otp"]
      }
    });
    const reviewPrincipal = createWebSessionAuthenticatedPrincipal(
      reviewSession, "infinyx-api", nowForSession
    );
    reviewApp = express();
    reviewApp.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = reviewPrincipal;
      next();
    });
    reviewApp.use(express.json());
    reviewApp.use(createPlatformFinanceRouter(financePool, {
      requiredAcr: "urn:rinovyx:loa:2",
      requiredAmr: "otp",
      maxAgeSeconds: 300
    }, () => nowForSession));
  }, 30_000);

  afterAll(async () => {
    await tenantPool?.end();
    await financePool?.end();
    if (adminPool) {
      for (const role of [tenantRole, financeRole]) {
        if (role) {
          await adminPool.query(`DROP OWNED BY ${role}`);
          await adminPool.query(`DROP ROLE ${role}`);
        }
      }
      await adminPool.end();
    }
  });

  it("persists a validated finance snapshot and denies direct application-role access", async () => {
    const count = await adminPool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM rinovyx_order_finance_snapshots
        WHERE tenant_id = $1 AND order_id = $2::uuid`,
      [tenantId, orderId]
    );
    expect(count.rows[0]?.count).toBe("1");
    const denied = await financePool.query(
      "SELECT count(*) FROM rinovyx_order_finance_snapshots"
    ).catch(error => error);
    expect((denied as { code?: string }).code).toBe("42501");
  });

  it("lists buyer deposit evidence and requires fresh MFA plus a separate bank reference to verify it", async () => {
    const queue = await request(financeApp).get("/finance/order-deposit-submissions");
    expect(queue.status).toBe(200);
    expect(queue.body.submissions).toHaveLength(2);
    expect(queue.body.submissions).toEqual(expect.arrayContaining([
      expect.objectContaining({
        depositSubmissionId: submissionId,
        orderId,
        amountMinorUnits: "1000",
        currencyCode: "IRR",
        paymentReference: "BUYER-REFERENCE-001"
      })
    ]));

    const verified = await request(financeApp)
      .post(`/finance/order-deposit-submissions/${submissionId}/verify`)
      .send({ bankTransactionReference: "BANK-STATEMENT-ROW-987" });
    expect(verified.status).toBe(200);
    expect(verified.body).toMatchObject({ verified: true, idempotent: false, orderId, commissionSetoffRecorded: true });

    const retry = await request(financeApp)
      .post(`/finance/order-deposit-submissions/${submissionId}/verify`)
      .send({ bankTransactionReference: "BANK-STATEMENT-ROW-987" });
    expect(retry.status).toBe(200);
    expect(retry.body.idempotent).toBe(true);
    expect(retry.body.commissionSetoffRecorded).toBe(true);

    const duplicateReference = await request(financeApp)
      .post(`/finance/order-deposit-submissions/${duplicateSubmissionId}/verify`)
      .send({ bankTransactionReference: "BANK-STATEMENT-ROW-987" });
    expect(duplicateReference.status).toBe(409);
    expect(duplicateReference.body.error).toBe("bank_transaction_reference_already_used");

    const duplicateOrderDeposit = await request(financeApp)
      .post(`/finance/order-deposit-submissions/${duplicateSubmissionId}/verify`)
      .send({ bankTransactionReference: "BANK-STATEMENT-ROW-988" });
    expect(duplicateOrderDeposit.status).toBe(409);
    expect(duplicateOrderDeposit.body.error).toBe("order_deposit_already_verified");

    const remaining = await request(financeApp).get("/finance/order-deposit-submissions");
    expect(remaining.status).toBe(200);
    expect(remaining.body.submissions).toHaveLength(1);

    const rejected = await request(reviewApp)
      .post(`/finance/order-deposit-submissions/${duplicateSubmissionId}/reject`)
      .send({ reason: "Duplicate deposit evidence after the order deposit was verified" });
    expect(rejected.status).toBe(200);
    expect(rejected.body.rejected).toBe(true);

    const finalQueue = await request(financeApp).get("/finance/order-deposit-submissions");
    expect(finalQueue.status).toBe(200);
    expect(finalQueue.body.submissions).toHaveLength(0);

    const fulfilled = await request(orderApp)
      .post(`/store/orders/${orderId}/fulfill`)
      .query({ tenantId })
      .send({});
    expect(fulfilled.status).toBe(200);

    const sellerReceipt = await request(orderApp)
      .post(`/store/orders/${orderId}/seller-direct-balance/received`)
      .query({ tenantId })
      .send({ idempotencyKey: "seller-direct-balance-receipt-001" });
    expect(sellerReceipt.status).toBe(200);
    expect(sellerReceipt.body).toMatchObject({
      recorded: true,
      idempotent: false,
      evidenceStatus: "seller_reported"
    });

    const sellerReceiptRetry = await request(orderApp)
      .post(`/store/orders/${orderId}/seller-direct-balance/received`)
      .query({ tenantId })
      .send({ idempotencyKey: "seller-direct-balance-receipt-001" });
    expect(sellerReceiptRetry.status).toBe(200);
    expect(sellerReceiptRetry.body).toMatchObject({
      recorded: true,
      idempotent: true,
      evidenceStatus: "seller_reported"
    });

    const events = await adminPool.query<{
      event_type: string; amount_minor_units: string; evidence_reference: string;
      actor_user_id: string; metadata: Record<string, unknown>;
    }>(
      `SELECT event_type, amount_minor_units::text, evidence_reference,
              actor_user_id::text, metadata
         FROM rinovyx_order_finance_events
        WHERE tenant_id = $1 AND order_id = $2::uuid`,
      [tenantId, orderId]
    );
    expect(events.rows).toHaveLength(4);
    const verifiedEvent = events.rows.find(event => event.event_type === "deposit_manually_verified");
    const rejectedEvent = events.rows.find(event => event.event_type === "deposit_manually_rejected");
    expect(verifiedEvent).toMatchObject({
      amount_minor_units: "1000",
      evidence_reference: "BANK-STATEMENT-ROW-987",
      actor_user_id: financeUserId
    });
    expect(verifiedEvent?.metadata).toMatchObject({
      depositSubmissionId: submissionId,
      verificationMethod: "manual_bank_activity_review"
    });
    expect(rejectedEvent).toMatchObject({
      amount_minor_units: "1000",
      actor_user_id: reviewerUserId
    });
    expect(rejectedEvent?.metadata).toMatchObject({
      depositSubmissionId: duplicateSubmissionId,
      reason: "Duplicate deposit evidence after the order deposit was verified"
    });
    const setoffEvent = events.rows.find(event => event.event_type === "seller_commission_setoff_recorded");
    expect(setoffEvent).toMatchObject({
      amount_minor_units: "1000",
      actor_user_id: financeUserId
    });
    expect(setoffEvent?.metadata).toMatchObject({
      depositSubmissionId: submissionId,
      sellerAuthorizationId: "seller-agreement-001",
      sellerAuthorizationVersion: "v1",
      commissionPolicyVersion: "category-policy-v1",
      categoryAllocations: [{
        categoryId: "home_goods",
        commissionRateBps: 1000,
        commissionBasisMinorUnits: "10000",
        commissionMinorUnits: "1000"
      }]
    });
    const sellerReceiptEvent = events.rows.find(event => event.event_type === "seller_direct_balance_reported_received");
    expect(sellerReceiptEvent).toMatchObject({
      amount_minor_units: "9000",
      actor_user_id: sellerUserId,
      evidence_reference: null
    });
    expect(sellerReceiptEvent?.metadata).toMatchObject({
      receiptStatus: "seller_reported",
      reportedBySeller: true
    });
  });
});
