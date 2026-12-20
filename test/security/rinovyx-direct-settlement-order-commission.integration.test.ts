import { createHash, randomBytes, randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { createRinovyxPublicStorefrontRouter } from "../../src/api/rinovyx-public-storefront-router.js";
import { createRinovyxOrderRouter } from "../../src/api/rinovyx-order-router.js";
import { createRinovyxFulfillmentRouter } from "../../src/api/rinovyx-fulfillment-router.js";
import { createRinovyxCommissionRouter } from "../../src/api/rinovyx-commission-router.js";
import { createTestPrincipal } from "./test-principal.js";
import { CoreEngine } from "../../src/core/core-engine.js";
import { createRinovyxOrderReadCapability } from "../../src/core/rinovyx-order-read-capability.js";
import { createRinovyxOrderInventoryCapability } from "../../src/core/rinovyx-order-inventory-capability.js";
import { createRinovyxOrderStateTransitionCapability } from "../../src/core/rinovyx-order-state-transition-capability.js";
import { createRinovyxOrderFulfillmentCapability } from "../../src/core/rinovyx-order-fulfillment-capability.js";

const databaseUrl = process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe = describe.skipIf(!databaseUrl);
const priorBaseDomain = process.env.RINOVYX_BASE_DOMAIN;
const priorEncryptionKey = process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY;

postgresDescribe("RINOVYX V1 deposit order PostgreSQL acceptance", () => {
  const admin = new Pool({ connectionString: databaseUrl, max: 4 });
  let appPool: Pool | null = null;
  let appRoleName: string | null = null;
  let core: CoreEngine | null = null;
  afterAll(async () => {
    await core?.stop();
    await appPool?.end();
    if (appRoleName) {
      await admin.query(`REVOKE infinyx_app FROM ${appRoleName}`).catch(() => undefined);
      await admin.query(`DROP ROLE IF EXISTS ${appRoleName}`).catch(() => undefined);
    }
    await admin.end();
  });
  afterEach(() => {
    if (priorBaseDomain === undefined) delete process.env.RINOVYX_BASE_DOMAIN;
    else process.env.RINOVYX_BASE_DOMAIN = priorBaseDomain;
    if (priorEncryptionKey === undefined) delete process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY;
    else process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY = priorEncryptionKey;
  });

  it("records an encrypted deposit order and prevents seller confirmation or duplicate commission before verified payment", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY = Buffer.alloc(32, 0x5a).toString("base64");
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
        WHERE policy.policy_version = 'rinovyx-flat-7-percent-v1'
          AND rate.category_code = 'apparel_bags_shoes'`
    );
    expect(policy.rows).toHaveLength(1);
    const termsDigest = policy.rows[0]!.terms_digest;
    const rateBps = Number(policy.rows[0]!.rate_bps);
    expect(rateBps).toBe(700);

    const acceptanceClient = await admin.connect();
    try {
      await acceptanceClient.query("BEGIN");
      await acceptanceClient.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      await acceptanceClient.query(
        `INSERT INTO rinovyx_store_commission_policy_acceptances
           (acceptance_id, tenant_id, policy_version, accepted_by_user_id, presented_terms_digest)
         VALUES ($1::uuid, $2, 'rinovyx-flat-7-percent-v1', $3::uuid, $4)`,
        [randomUUID(), tenantId, userId, termsDigest]
      );
      await acceptanceClient.query("COMMIT");
    } catch (error) {
      await acceptanceClient.query("ROLLBACK");
      throw error;
    } finally {
      acceptanceClient.release();
    }

    const contractVersion = "test-deposit-" + randomUUID().replaceAll("-", "").slice(0, 16);
    const contractSnapshot = ("TEST-ONLY published deposit terms; never use outside this isolated integration test. ").repeat(20);
    const contractHash = createHash("sha256").update(contractSnapshot, "utf8").digest("hex");
    await admin.query(
      `INSERT INTO rinovyx_deposit_contract_versions
         (contract_version, contract_snapshot, contract_sha256, active_from)
       VALUES ($1, $2, $3, clock_timestamp())`,
      [contractVersion, contractSnapshot, contractHash]
    );
    const depositAcceptanceClient = await admin.connect();
    try {
      await depositAcceptanceClient.query("BEGIN");
      await depositAcceptanceClient.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      await depositAcceptanceClient.query("SELECT set_config('app.user_id', $1, true)", [userId]);
      await depositAcceptanceClient.query(
        `INSERT INTO rinovyx_store_deposit_terms_acceptances
           (acceptance_id, tenant_id, accepted_by_user_id, contract_version,
            contract_snapshot, contract_sha256, accepted_rate_policy_version,
            accepted_rate_terms_digest, verified_phone_sha256, otp_event_id,
            identity_verification_ref, identity_verified_at, phone_verified_at)
         VALUES ($1::uuid, $2, $3::uuid, $4, $5, $6, 'rinovyx-flat-7-percent-v1',
                 $7, $8, $9, $10, clock_timestamp(), clock_timestamp())`,
        [
          randomUUID(), tenantId, userId, contractVersion, contractSnapshot, contractHash,
          termsDigest, createHash("sha256").update("+989120000001").digest("hex"),
          "test-otp-" + randomUUID(), "test-identity-" + randomUUID()
        ]
      );
      await depositAcceptanceClient.query("COMMIT");
    } catch (error) {
      await depositAcceptanceClient.query("ROLLBACK");
      throw error;
    } finally {
      depositAcceptanceClient.release();
    }

    const acceptedDepositTerms = await admin.query<{ acceptance_id: string }>(
      `SELECT acceptance.acceptance_id
         FROM rinovyx_store_deposit_terms_acceptances acceptance
        WHERE acceptance.tenant_id = $1
          AND acceptance.accepted_by_user_id = $2::uuid
          AND acceptance.accepted_at <= clock_timestamp()
          AND acceptance.contract_version = (
            SELECT contract_version FROM rinovyx_deposit_contract_versions
             WHERE active_from <= clock_timestamp()
             ORDER BY active_from DESC LIMIT 1
          )
          AND EXISTS (
            SELECT 1 FROM tenant_memberships membership
             WHERE membership.tenant_id = acceptance.tenant_id
               AND membership.internal_user_id = acceptance.accepted_by_user_id
               AND membership.status = 'active'
               AND membership.role IN ('owner', 'admin')
          )`,
      [tenantId, userId]
    );
    expect(acceptedDepositTerms.rows).toHaveLength(1);
    const acceptedRatePolicy = await admin.query<{ accepted_rate_policy_version: string; rate_bps: number }>(
      `SELECT acceptance.accepted_rate_policy_version, rate.rate_bps
         FROM rinovyx_store_deposit_terms_acceptances acceptance
         JOIN rinovyx_commission_category_rates rate
           ON rate.policy_version = acceptance.accepted_rate_policy_version
          AND rate.category_code = 'apparel_bags_shoes'
        WHERE acceptance.tenant_id = $1 AND acceptance.accepted_by_user_id = $2::uuid`,
      [tenantId, userId]
    );
    expect(acceptedRatePolicy.rows).toEqual([{ accepted_rate_policy_version: "rinovyx-flat-7-percent-v1", rate_bps: 700 }]);

    appRoleName = `rinovyx_direct_${randomUUID().replaceAll("-", "")}`;
    const appPassword = randomBytes(32).toString("hex");
    await admin.query(
      `CREATE ROLE ${appRoleName} LOGIN PASSWORD '${appPassword}'
       NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`
    );
    await admin.query(`GRANT USAGE ON SCHEMA public TO ${appRoleName}`);
    await admin.query(`GRANT infinyx_app TO ${appRoleName}`);
    // Mirror the tenant-scoped CRUD grants used by the RLS integration role.
    // Membership and suspension reads remain function-only; audit append is
    // supplied by migration 087.
    await admin.query(
      `GRANT SELECT, INSERT, UPDATE, DELETE
         ON TABLE tenants, products, customers, customer_follow_ups, orders, order_items
         TO ${appRoleName}`
    );
    const appUrl = new URL(databaseUrl!);
    appUrl.username = appRoleName;
    appUrl.password = appPassword;
    appPool = new Pool({ connectionString: appUrl.toString(), max: 4 });

    core = new CoreEngine();
    const orderReadCapability = createRinovyxOrderReadCapability();
    const orderInventoryCapability = createRinovyxOrderInventoryCapability();
    const orderStateTransitionCapability = createRinovyxOrderStateTransitionCapability();
    const orderFulfillmentCapability = createRinovyxOrderFulfillmentCapability(orderStateTransitionCapability.port);
    core.register({ id: "rinovyx-order-fulfillment", version: "1.0.0" });
    core.register(orderInventoryCapability.module);
    core.register(orderStateTransitionCapability.module);
    core.register(orderFulfillmentCapability.module);
    core.register(orderReadCapability.module);
    await core.initialize();
    await core.start();

    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createRinovyxPublicStorefrontRouter(appPool));
    app.use(createRinovyxOrderRouter(appPool, orderReadCapability.port, undefined, orderInventoryCapability.port, undefined, orderStateTransitionCapability.port));
    app.use(createRinovyxFulfillmentRouter(appPool, undefined, orderFulfillmentCapability.port));
    app.use(createRinovyxCommissionRouter(appPool));

    const functionDiagnostics = await admin.query(`
      SELECT p.pronargs, pg_get_userbyid(p.proowner) AS function_owner,
             p.prosecdef AS security_definer,
             has_table_privilege(p.proowner, 'public.orders', 'INSERT') AS owner_can_insert_orders
        FROM pg_proc p
       WHERE p.oid IN (
         'public.rinovyx_submit_encrypted_direct_settlement_order_intent(text,text,text,text,text,jsonb,text,text,text,boolean)'::regprocedure,
         'public.rinovyx_submit_encrypted_direct_settlement_order_intent(text,text,text,text,text,jsonb,text,text,text,boolean,text)'::regprocedure
       )
       ORDER BY p.pronargs
    `);
    console.log("RINOVYX encrypted order writer owner diagnostics", functionDiagnostics.rows);

    const writerDiagnostics = await admin.query(`
      SELECT pg_get_userbyid(writer.proowner) AS writer_owner,
             pg_get_userbyid(orders_table.relowner) AS orders_owner,
             has_table_privilege(writer.proowner, 'public.orders', 'INSERT') AS writer_can_insert,
             has_table_privilege(writer.proowner, 'public.orders', 'SELECT') AS writer_can_select,
             has_table_privilege('infinyx_app', 'public.orders', 'INSERT') AS app_can_insert,
             writer.prosecdef AS writer_security_definer,
             trigger_owner.rolname AS attribution_trigger_owner,
             has_table_privilege(attribution_trigger.proowner, 'public.orders', 'SELECT') AS trigger_can_select_orders,
             has_table_privilege(attribution_trigger.proowner, 'public.customers', 'UPDATE') AS trigger_can_update_customers,
             has_table_privilege(attribution_trigger.proowner, 'public.rinovyx_storefront_attribution_proofs', 'UPDATE') AS trigger_can_update_proofs,
             (SELECT role.rolname FROM pg_proc contact_fn JOIN pg_roles role ON role.oid = contact_fn.proowner
               WHERE contact_fn.oid = 'public.rinovyx_get_storefront_buyer_contact_ciphertext(text,uuid)'::regprocedure) AS contact_owner,
             (SELECT has_table_privilege(contact_fn.proowner, 'public.orders', 'SELECT') FROM pg_proc contact_fn
               WHERE contact_fn.oid = 'public.rinovyx_get_storefront_buyer_contact_ciphertext(text,uuid)'::regprocedure) AS contact_can_select_orders
        FROM pg_proc writer
        JOIN pg_class orders_table ON orders_table.oid = 'public.orders'::regclass
        JOIN pg_proc attribution_trigger
          ON attribution_trigger.oid = 'public.rinovyx_apply_storefront_attribution_before_order_snapshot()'::regprocedure
        JOIN pg_roles trigger_owner ON trigger_owner.oid = attribution_trigger.proowner
       WHERE writer.oid = 'public.rinovyx_submit_encrypted_direct_settlement_order_intent(text,text,text,text,text,jsonb,text,text,text,boolean)'::regprocedure
    `);
    console.log("RINOVYX order-writer privilege diagnostics", writerDiagnostics.rows[0]);
    const orderTriggers = await admin.query(`
      SELECT trigger_row.tgname AS trigger_name,
             pg_get_triggerdef(trigger_row.oid) AS trigger_definition,
             pg_get_userbyid(function_row.proowner) AS trigger_function_owner,
             function_row.prosecdef AS trigger_security_definer
        FROM pg_trigger trigger_row
        JOIN pg_proc function_row ON function_row.oid = trigger_row.tgfoid
       WHERE trigger_row.tgrelid = 'public.orders'::regclass
         AND NOT trigger_row.tgisinternal
       ORDER BY trigger_row.tgname
    `);
    console.log("RINOVYX order trigger diagnostics", orderTriggers.rows);

    const referralCode = randomUUID().replaceAll("-", "").slice(0, 20).toUpperCase();
    await admin.query(
      `INSERT INTO public.rinovyx_growth_links
         (link_id, tenant_id, link_code, link_kind, channel, created_by_user_id)
       VALUES ($1::uuid, $2, $3, 'store', 'seller_social', $4::uuid)`,
      [randomUUID(), tenantId, referralCode, userId]
    );
    const proofResponse = await request(app)
      .post("/api/public/storefront/attribution-proof")
      .set("Host", `${slug}.rinovyx.ir`)
      .send({ referralCode });
    expect(proofResponse.status, JSON.stringify(proofResponse.body)).toBe(201);

    const intent = await request(app)
      .post("/api/public/storefront/orders")
      .set("Host", `${slug}.rinovyx.ir`)
      .send({
        name: "Synthetic Buyer",
        phone: "+989120000001",
        address: "خیابان نمونه، پلاک ۱۲",
        items: [{ productId, quantity: 1 }],
        idempotencyKey: `direct-e2e-${randomUUID()}`,
        termsVersion: "storefront-deposit-v1",
        termsAccepted: true,
        shareContactWithSeller: true,
        attributionProof: proofResponse.body.proof
      });

    expect(intent.status, JSON.stringify(intent.body)).toBe(201);
    expect(intent.body).toMatchObject({
      status: "payment_not_enabled",
      buyerPaysSellerDirectly: false,
      paymentRequiredThroughRinovyx: true
    });
    const orderId = String(intent.body.orderId);

    const storedContact = await admin.query<{
      buyer_name: string;
      buyer_email: string | null;
      buyer_phone: string | null;
      buyer_notes: string | null;
      buyer_name_ciphertext: string;
      buyer_phone_ciphertext: string | null;
      shipping_consent_at: Date | string | null;
      customer_name: string;
      customer_email: string | null;
      customer_phone: string | null;
    }>(
      `SELECT private_contact.buyer_name, private_contact.buyer_email,
              private_contact.buyer_phone, private_contact.buyer_notes,
              private_contact.buyer_name_ciphertext, private_contact.buyer_phone_ciphertext,
              orders.buyer_shipping_details_shared_at AS shipping_consent_at,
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
    expect(storedContact.rows[0]!.shipping_consent_at).not.toBeNull();

    const sellerContactBeforeConfirmation = await request(app)
      .get(`/store/orders/${orderId}/buyer-contact`)
      .query({ tenantId });
    // Even valid seller-social provenance and buyer consent do not disclose
    // private contact while the order remains a draft.
    expect(sellerContactBeforeConfirmation.status).toBe(404);
    expect(sellerContactBeforeConfirmation.body).toEqual({ error: "buyer_contact_not_available" });

    const shippingBeforeConfirmation = await request(app)
      .get(`/store/orders/${orderId}/shipping-details`)
      .query({ tenantId });
    expect(shippingBeforeConfirmation.status).toBe(404);
    expect(shippingBeforeConfirmation.body).toEqual({ error: "buyer_shipping_details_not_available" });

    // A genuine seller-owned referral proof is issued by the server and must
    // be consumed before the immutable order snapshot is written.
    const growthLinkId = randomUUID();
    const referredReferralCode = randomBytes(8).toString("hex").toUpperCase();
    await admin.query(
      `INSERT INTO rinovyx_growth_links
        (link_id, tenant_id, link_code, link_kind, channel, created_by_user_id)
       VALUES ($1::uuid, $2, $3, 'store', 'seller_social', $4::uuid)`,
      [growthLinkId, tenantId, referredReferralCode, userId]
    );
    const issuedProof = await request(app)
      .post("/api/public/storefront/attribution-proof")
      .set("Host", `${slug}.rinovyx.ir`)
      .send({ referralCode: referredReferralCode });
    expect(issuedProof.status).toBe(201);
    expect(issuedProof.body.proof).toMatch(/^[A-Za-z0-9_-]{43}$/u);

    const referredIntent = await request(app)
      .post("/api/public/storefront/orders")
      .set("Host", `${slug}.rinovyx.ir`)
      .send({
        name: "Verified Referral Buyer",
        phone: "+989120000002",
        address: "خیابان نمونه، پلاک ۱۲",
        items: [{ productId, quantity: 1 }],
        idempotencyKey: `direct-referral-e2e-${randomUUID()}`,
        termsVersion: "storefront-deposit-v1",
        termsAccepted: true,
        shareContactWithSeller: true,
        attributionProof: issuedProof.body.proof
      });
    expect(referredIntent.status).toBe(201);
    const referredOrderId = String(referredIntent.body.orderId);
    const referredSnapshot = await admin.query(
      `SELECT acquisition_class_snapshot, acquisition_channel_snapshot,
              acquisition_evidence_id_snapshot::text, acquisition_actor_snapshot
         FROM orders
        WHERE tenant_id = $1 AND order_id = $2::uuid`,
      [tenantId, referredOrderId]
    );
    expect(referredSnapshot.rows).toEqual([{
      acquisition_class_snapshot: "seller_owned_channel",
      acquisition_channel_snapshot: "other",
      acquisition_evidence_id_snapshot: growthLinkId,
      acquisition_actor_snapshot: "seller"
    }]);
    const proofDigest = createHash("sha256").update(issuedProof.body.proof, "utf8").digest("hex");
    const consumedProof = await admin.query(
      `SELECT consumed_at, consumed_order_id::text
         FROM rinovyx_storefront_attribution_proofs
        WHERE proof_digest_hex = $1`,
      [proofDigest]
    );
    expect(consumedProof.rows).toHaveLength(1);
    expect(consumedProof.rows[0]!.consumed_at).not.toBeNull();
    expect(consumedProof.rows[0]!.consumed_order_id).toBe(referredOrderId);

    const referredContactBeforeConfirmation = await request(app)
      .get(`/store/orders/${referredOrderId}/buyer-contact`)
      .query({ tenantId });
    expect(referredContactBeforeConfirmation.status).toBe(404);
    expect(referredContactBeforeConfirmation.body).toEqual({ error: "buyer_contact_not_available" });

    const replayedProofIntent = await request(app)
      .post("/api/public/storefront/orders")
      .set("Host", `${slug}.rinovyx.ir`)
      .send({
        name: "Replayed Referral Buyer",
        phone: "+989120000003",
        address: "خیابان نمونه، پلاک ۱۲",
        items: [{ productId, quantity: 1 }],
        idempotencyKey: `direct-referral-replay-${randomUUID()}`,
        termsVersion: "storefront-deposit-v1",
        termsAccepted: true,
        shareContactWithSeller: true,
        attributionProof: issuedProof.body.proof
      });
    // A consumed proof must fail closed: replay cannot create an order or
    // silently downgrade the order's acquisition provenance to unknown.
    expect(replayedProofIntent.status).toBe(403);
    expect(replayedProofIntent.body).toEqual({
      error: "seller_social_referral_invalid_or_expired"
    });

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

    const confirm = await request(app)
      .post(`/store/orders/${orderId}/confirm`)
      .query({ tenantId })
      .send({ confirmSubtotalOnly: true });
    expect(confirm.status, JSON.stringify(confirm.body)).toBe(409);
    expect(confirm.body).toEqual({ error: "deposit_payment_not_verified" });

    const sellerContactAfterBlockedConfirmation = await request(app)
      .get(`/store/orders/${orderId}/buyer-contact`)
      .query({ tenantId });
    expect(sellerContactAfterBlockedConfirmation.status).toBe(404);
    expect(sellerContactAfterBlockedConfirmation.body).toEqual({ error: "buyer_contact_not_available" });

    const shippingAfterBlockedConfirmation = await request(app)
      .get(`/store/orders/${orderId}/shipping-details`)
      .query({ tenantId });
    expect(shippingAfterBlockedConfirmation.status).toBe(404);
    expect(shippingAfterBlockedConfirmation.body).toEqual({ error: "buyer_shipping_details_not_available" });

    const duplicateCommission = await request(app)
      .post(`/commission/orders/${orderId}/assess`)
      .query({ tenantId })
      .send({});
    expect(duplicateCommission.status).toBe(409);
    expect(duplicateCommission.body).toEqual({ error: "deposit_share_already_collected" });

    const persisted = await admin.query<{
      status: string;
      deposit_minor_units: string;
      seller_remaining_minor_units: string;
      verified_deposit_events: string;
      commission_assessments: string;
      financial_snapshots: string;
    }>(
      `SELECT orders.status,
              deposit_snapshot.deposit_minor_units::text AS deposit_minor_units,
              deposit_snapshot.seller_remaining_minor_units::text AS seller_remaining_minor_units,
              (SELECT count(*)::text FROM rinovyx_deposit_ledger_events event
                WHERE event.tenant_id = orders.tenant_id AND event.order_id = orders.order_id
                  AND event.event_type = 'deposit_verified') AS verified_deposit_events,
              (SELECT count(*)::text FROM rinovyx_commission_assessments assessment
                WHERE assessment.tenant_id = orders.tenant_id AND assessment.order_id = orders.order_id) AS commission_assessments,
              (SELECT count(*)::text FROM rinovyx_order_financial_snapshots snapshot
                WHERE snapshot.tenant_id = orders.tenant_id AND snapshot.order_id = orders.order_id) AS financial_snapshots
         FROM orders
         JOIN rinovyx_deposit_order_snapshots deposit_snapshot
           ON deposit_snapshot.tenant_id = orders.tenant_id AND deposit_snapshot.order_id = orders.order_id
        WHERE orders.tenant_id = $1 AND orders.order_id = $2::uuid`,
      [tenantId, orderId]
    );
    expect(persisted.rows).toEqual([{
      status: "draft",
      deposit_minor_units: String((1_000_000n * BigInt(rateBps) + 5_000n) / 10_000n),
      seller_remaining_minor_units: String(1_000_000n - ((1_000_000n * BigInt(rateBps) + 5_000n) / 10_000n)),
      verified_deposit_events: "0",
      commission_assessments: "0",
      financial_snapshots: "0"
    }]);
  });
});
