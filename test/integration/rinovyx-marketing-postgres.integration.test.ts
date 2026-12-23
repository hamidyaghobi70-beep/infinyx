import { randomBytes, randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { createTestPrincipal } from "../security/test-principal.js";
import { createRinovyxMarketingRouter } from "../../src/api/rinovyx-marketing-router.js";
import { createRinovyxMarketingAgentRouter } from "../../src/api/rinovyx-marketing-agent-router.js";
import { createRinovyxCustomerRouter } from "../../src/api/rinovyx-customer-router.js";
import { createRinovyxOrderRouter } from "../../src/api/rinovyx-order-router.js";
import { createRinovyxFulfillmentRouter } from "../../src/api/rinovyx-fulfillment-router.js";
import { createRinovyxCommissionRouter } from "../../src/api/rinovyx-commission-router.js";
import { CoreEngine } from "../../src/core/core-engine.js";
import { createRinovyxBusinessReadinessModules } from "../../src/core/rinovyx-business-readiness-modules.js";
import { createRinovyxMarketingAgentCapability } from "../../src/core/rinovyx-marketing-agent-capability.js";
import { createRinovyxOrderInventoryCapability } from "../../src/core/rinovyx-order-inventory-capability.js";
import { createRinovyxOrderStateTransitionCapability } from "../../src/core/rinovyx-order-state-transition-capability.js";
import { createRinovyxOrderFulfillmentCapability } from "../../src/core/rinovyx-order-fulfillment-capability.js";

const databaseUrl = process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe = describe.skipIf(!databaseUrl);

postgresDescribe("RINOVYX marketing workflow on disposable PostgreSQL", () => {
  let adminPool: Pool;
  let appPool: Pool;
  let roleName: string;
  let tenantId: string;
  let foreignTenantId: string;
  let userId: string;
  let ownerUserId: string;
  let productId: string;
  let app: express.Express;
  let ownerApp: express.Express;
  let core: CoreEngine | undefined;

  beforeAll(async () => {
    adminPool = new Pool({ connectionString: databaseUrl, ssl: false });
    roleName = `rinovyx_marketing_${randomUUID().replaceAll("-", "")}`;
    const password = randomBytes(32).toString("hex");
    tenantId = `marketing-${randomUUID()}`;
    foreignTenantId = `foreign-${randomUUID()}`;
    userId = randomUUID();
    ownerUserId = randomUUID();
    productId = randomUUID();

    await adminPool.query(
      `CREATE ROLE ${roleName} LOGIN PASSWORD '${password}' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`
    );
    await adminPool.query(`GRANT USAGE ON SCHEMA public TO ${roleName}`);
    await adminPool.query(`GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO ${roleName}`);
    await adminPool.query(`GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO ${roleName}`);
    await adminPool.query(`GRANT infinyx_app TO ${roleName}`);

    await adminPool.query(
      `INSERT INTO tenants (id, name, currency_code, currency_minor_unit_exponent)
       VALUES ($1, 'RINOVYX Marketing Integration Store', 'IRR', 0),
              ($2, 'RINOVYX Foreign Store', 'USD', 2)`,
      [tenantId, foreignTenantId]
    );
    await adminPool.query("INSERT INTO users (id) VALUES ($1), ($2)", [userId, ownerUserId]);
    await adminPool.query(
      `INSERT INTO tenant_memberships (tenant_id, user_id, internal_user_id, role)
       VALUES ($1, $2::text, $2::uuid, 'manager')`,
      [tenantId, userId]
    );
    await adminPool.query(
      `INSERT INTO tenant_memberships (tenant_id, user_id, internal_user_id, role)
       VALUES ($1, $2::text, $2::uuid, 'owner')`,
      [tenantId, ownerUserId]
    );
    await adminPool.query(
      `INSERT INTO products (product_id, tenant_id, name, description, sku, price_minor_units)
       VALUES ($1::uuid, $2, 'Integration Test Product', 'Disposable PostgreSQL test product', 'RINOVYX-IT-01', 125000)`,
      [productId, tenantId]
    );

    const foreignCampaignId = randomUUID();
    await adminPool.query(
      `INSERT INTO marketing_campaigns
         (campaign_id, tenant_id, name, objective, channel, status, source_code)
       VALUES ($1::uuid, $2, 'Foreign tenant campaign', 'Isolation test', 'instagram', 'active', 'FOREIGN123456')`,
      [foreignCampaignId, foreignTenantId]
    );

    const appUrl = new URL(databaseUrl!);
    appUrl.username = roleName;
    appUrl.password = password;
    appPool = new Pool({ connectionString: appUrl.toString(), ssl: false });

    const principal = await createTestPrincipal({
      issuer: "https://issuer.rinovyx.integration.test",
      audience: "rinovyx-integration-test",
      subject: "rinovyx-marketing-integration-user",
      userId
    });
    core = new CoreEngine();
    core.register({ id: "rinovyx-postgres-pool", version: "1.0.0" });
    for (const module of createRinovyxBusinessReadinessModules(adminPool)) {
      core.register(module);
    }
    const marketingCapability = createRinovyxMarketingAgentCapability();
    const orderInventoryCapability = createRinovyxOrderInventoryCapability();
    const orderStateTransitionCapability = createRinovyxOrderStateTransitionCapability();
    const orderFulfillmentCapability = createRinovyxOrderFulfillmentCapability(orderStateTransitionCapability.port);
    core.register(marketingCapability.module);
    core.register(orderInventoryCapability.module);
    core.register(orderStateTransitionCapability.module);
    core.register(orderFulfillmentCapability.module);
    await core.initialize();
    await core.start();

    app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createRinovyxMarketingRouter(appPool));
    app.use(createRinovyxMarketingAgentRouter(appPool, marketingCapability.port));
    app.use(createRinovyxCustomerRouter(appPool));
    app.use(createRinovyxOrderRouter(appPool, undefined, undefined, orderInventoryCapability.port, orderStateTransitionCapability.port));
    app.use(createRinovyxFulfillmentRouter(appPool, undefined, orderFulfillmentCapability.port));

    const ownerPrincipal = await createTestPrincipal({
      issuer: "https://issuer.rinovyx.integration.test",
      audience: "rinovyx-integration-test",
      subject: "rinovyx-payment-owner-integration-user",
      userId: ownerUserId
    });
    ownerApp = express();
    ownerApp.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = ownerPrincipal;
      next();
    });
    ownerApp.use(express.json());
    ownerApp.use(createRinovyxOrderRouter(appPool, undefined, undefined, orderInventoryCapability.port, orderStateTransitionCapability.port));
    ownerApp.use(createRinovyxFulfillmentRouter(appPool, undefined, orderFulfillmentCapability.port));
    ownerApp.use(createRinovyxCommissionRouter(appPool));
  }, 30_000);

  afterAll(async () => {
    await core?.stop();
    await appPool?.end();
    if (adminPool) {
      if (roleName) {
        await adminPool.query(`DROP OWNED BY ${roleName}`);
        await adminPool.query(`DROP ROLE ${roleName}`);
      }
      await adminPool.end();
    }
  });

  it("keeps seller payment receipt and separate commission assessment disabled", async () => {
    const created = await request(ownerApp).post("/store/orders")
      .query({ tenantId }).send({ items: [{ productId, quantity: 1 }] });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const orderId = created.body.orderId as string;

    const confirmed = await request(ownerApp).post(`/store/orders/${orderId}/confirm`)
      .query({ tenantId }).send({});
    expect(confirmed.status).toBe(200);

    const receipt = await request(ownerApp).post(`/store/orders/${orderId}/payment-receipt`)
      .query({ tenantId }).send({ idempotencyKey: `legacy-receipt-${randomUUID()}` });
    expect(receipt.status).toBe(410);
    expect(receipt.body).toEqual({ error: "seller_payment_receipt_not_in_v1" });

    const assessment = await request(ownerApp).post(`/commission/orders/${orderId}/assess`)
      .query({ tenantId }).send({});
    expect(assessment.status).toBe(410);
    expect(assessment.body).toEqual({ error: "seller_commission_remittance_not_in_v1" });

    const persisted = await adminPool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM rinovyx_order_payment_receipts WHERE tenant_id = $1 AND order_id = $2::uuid",
      [tenantId, orderId]
    );
    expect(persisted.rows[0]?.count).toBe(0);
  });

  it("generates simple Rina product copy and keeps campaign planning and performance disabled", async () => {
    const draft = await request(app)
      .post("/marketing/agent/draft")
      .query({ tenantId })
      .set("Idempotency-Key", "integration-draft-" + randomUUID())
      .send({ productId, channel: "instagram" });
    expect(draft.status, JSON.stringify(draft.body)).toBe(200);
    expect(draft.body.draft.variants).toHaveLength(3);
    expect(draft.body.draft.callToAction).toEqual(expect.any(String));
    expect(draft.body.draft.missingInformation).toEqual(expect.any(Array));
    expect(draft.body.draft.safetyNotes).toEqual(expect.any(Array));
    expect(draft.body.draft).not.toHaveProperty("campaignBrief");
    expect(draft.body.draft).not.toHaveProperty("marketingIntelligence");
    expect(draft.body.draft).not.toHaveProperty("agentReviewChecklist");

    const campaignId = randomUUID();
    const disabled = await Promise.all([
      request(app).get("/marketing/campaigns").query({ tenantId }),
      request(app).post("/marketing/campaigns").query({ tenantId }).send({ name: "legacy" }),
      request(app).patch(`/marketing/campaigns/${campaignId}`).query({ tenantId }).send({ status: "active" }),
      request(app).post(`/marketing/campaigns/${campaignId}/generate-draft`).query({ tenantId }).send({}),
      request(app).get("/marketing/agent/performance").query({ tenantId })
    ]);
    for (const response of disabled) expect(response.status).toBe(410);

    const campaigns = await adminPool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM marketing_campaigns WHERE tenant_id = $1",
      [tenantId]
    );
    expect(campaigns.rows[0]?.count).toBe(0);
  });

  it("rolls back a customer write when its audit event cannot be persisted", async () => {
    await adminPool.query(
      "CREATE OR REPLACE FUNCTION rinovyx_test_reject_customer_audit() " +
      "RETURNS trigger LANGUAGE plpgsql AS 'BEGIN " +
      "IF NEW.resource_type = ''customer'' THEN " +
      "RAISE EXCEPTION ''forced audit persistence failure''; " +
      "END IF; RETURN NEW; END;'"
    );
    await adminPool.query(`
      CREATE TRIGGER rinovyx_test_reject_customer_audit_trigger
      BEFORE INSERT ON security_audit_events
      FOR EACH ROW EXECUTE FUNCTION rinovyx_test_reject_customer_audit()`);

    try {
      const failed = await request(app)
        .post("/store/customers")
        .query({ tenantId })
        .send({
          recordType: "customer",
          name: "Must Roll Back With Audit Failure",
          source: "manual"
        });
      expect(failed.status).toBe(500);

      const persisted = await adminPool.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM customers
          WHERE tenant_id = $1 AND name = 'Must Roll Back With Audit Failure'`,
        [tenantId]
      );
      expect(persisted.rows[0]?.count).toBe("0");
    } finally {
      await adminPool.query(
        "DROP TRIGGER IF EXISTS rinovyx_test_reject_customer_audit_trigger ON security_audit_events"
      );
      await adminPool.query("DROP FUNCTION IF EXISTS rinovyx_test_reject_customer_audit()");
    }
  });

  it("rejects foreign-tenant legacy source codes and denies a tenant without membership", async () => {
    const rejected = await request(app)
      .post("/store/customers")
      .query({ tenantId })
      .send({
        recordType: "lead",
        name: "Must Not Be Attributed",
        source: "instagram",
        sourceCode: "FOREIGN123456"
      });
    expect(rejected.status).toBe(422);
    expect(rejected.body).toEqual({ error: "campaign_not_attributable" });

    const leaked = await request(app)
      .get("/marketing/agent/performance")
      .query({ tenantId: foreignTenantId });
    expect(leaked.status).toBe(410);

    const noLeak = await adminPool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM customers
        WHERE tenant_id = $1 AND name = 'Must Not Be Attributed'`,
      [tenantId]
    );
    expect(noLeak.rows[0]?.count).toBe("0");

    // The application role must not see tenant-owned campaigns without a
    // transaction-scoped tenant context, even when it has table privileges.
    const rlsHidden = await appPool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM marketing_campaigns WHERE tenant_id = $1",
      [foreignTenantId]
    );
    expect(rlsHidden.rows[0]?.count).toBe("0");
  });

  it("retains lead source on the customer but does not attribute an order or purchase to a campaign", async () => {
    const campaignId = randomUUID();
    await adminPool.query(
      `INSERT INTO marketing_campaigns
         (campaign_id, tenant_id, name, objective, channel, status, source_code)
       VALUES ($1::uuid, $2, 'Lead source only', 'V1 boundary test', 'instagram', 'active', 'TENANT123456')`,
      [campaignId, tenantId]
    );

    const customer = await request(app).post("/store/customers").query({ tenantId }).send({
      recordType: "customer",
      name: "Lead Source Only Customer",
      source: "instagram",
      sourceCode: "TENANT123456"
    });
    expect(customer.status, JSON.stringify(customer.body)).toBe(201);

    const order = await request(ownerApp).post("/store/orders").query({ tenantId }).send({
      customerId: customer.body.customerId,
      items: [{ productId, quantity: 1 }]
    });
    expect(order.status, JSON.stringify(order.body)).toBe(201);

    const customerSource = await adminPool.query<{ campaign_id: string | null }>(
      "SELECT campaign_id::text AS campaign_id FROM customers WHERE tenant_id = $1 AND customer_id = $2::uuid",
      [tenantId, customer.body.customerId]
    );
    expect(customerSource.rows[0]?.campaign_id).toBe(campaignId);

    const orderSource = await adminPool.query<{ campaign_id: string | null }>(
      "SELECT campaign_id::text AS campaign_id FROM orders WHERE tenant_id = $1 AND order_id = $2::uuid",
      [tenantId, order.body.orderId]
    );
    expect(orderSource.rows[0]?.campaign_id).toBeNull();
  });

  it("blocks real tenant writes during suspension and restores them only after lift", async () => {
    const statementId = randomUUID();
    const suspensionId = randomUUID();
    const now = new Date();
    const minimumUntil = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    await adminPool.query(
      `INSERT INTO rinovyx_daily_settlement_statements
         (statement_id, tenant_id, settlement_date, currency_code,
          currency_minor_unit_exponent, gross_commission_minor_units,
          amount_due_minor_units, state, closed_at)
       VALUES ($1::uuid, $2, CURRENT_DATE - 2, 'IRR', 0, 5000, 5000, 'closed', now())`,
      [statementId, tenantId]
    );
    await adminPool.query(
      `INSERT INTO rinovyx_merchant_service_suspensions
         (suspension_id, tenant_id, statement_id, suspended_at, cutoff_at, minimum_until)
       VALUES ($1::uuid, $2, $3::uuid, $4::timestamptz, $4::timestamptz, $5::timestamptz)`,
      [suspensionId, tenantId, statementId, now.toISOString(), minimumUntil.toISOString()]
    );

    const blocked = await request(app)
      .post("/store/customers")
      .query({ tenantId })
      .send({ recordType: "customer", name: "Suspended Write Must Fail", source: "manual" });
    expect(blocked.status).toBe(423);
    expect(blocked.body).toEqual({ error: "merchant_suspended" });

    const deniedAudit = await adminPool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM security_audit_events
        WHERE tenant_id = $1 AND resource_type = 'rinovyx.merchant_suspension'
          AND resource_id = $2 AND reason_code = 'merchant_suspended'`,
      [tenantId, suspensionId]
    );
    expect(deniedAudit.rows[0]?.count).toBe("1");

    await adminPool.query(
      `UPDATE rinovyx_merchant_service_suspensions
          SET lifted_at = now(), lift_reason = 'integration_test'
        WHERE tenant_id = $1 AND suspension_id = $2::uuid`,
      [tenantId, suspensionId]
    );
    const restored = await request(app)
      .post("/store/customers")
      .query({ tenantId })
      .send({ recordType: "customer", name: "Write After Suspension Lift", source: "manual" });
    expect(restored.status).toBe(201);

    const persisted = await adminPool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM customers
        WHERE tenant_id = $1 AND name = 'Suspended Write Must Fail'`,
      [tenantId]
    );
    expect(persisted.rows[0]?.count).toBe("0");
  });
  it("persists agentic operation idempotency, single dispatch, result replay and immutable audit events", async () => {
    const operationId = randomUUID();
    const idempotencyKey = "engine-" + randomUUID();
    const reservationId = randomUUID();
    const fingerprint = "a".repeat(64);
    const resultFingerprint = "b".repeat(64);

    const runTenant = async <Result>(work: (client: import("pg").PoolClient) => Promise<Result>) => {
      const client = await appPool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
        await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
        const result = await work(client);
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    };

    await runTenant(async client => {
      const reserved = await client.query<{ reservation_id: string; replay: boolean }>(
        `SELECT reservation_id::text, replay
           FROM public.rinovyx_agentic_engine_reserve($1,$2,$3,$4,$5,$6::uuid)`,
        [tenantId, operationId, idempotencyKey, "marketing_draft", fingerprint, reservationId]
      );
      expect(reserved.rows).toEqual([{ reservation_id: reservationId, replay: false }]);

    });

    const concurrentClaims = await Promise.all([0, 1].map(() => runTenant(async client =>
      client.query<{ dispatched: boolean }>(
        "SELECT public.rinovyx_agentic_engine_mark_dispatched($1,$2::uuid,$3) AS dispatched",
        [tenantId, reservationId, fingerprint]
      )
    )));
    expect(concurrentClaims.map(result => result.rows[0]?.dispatched).sort()).toEqual([false, true]);

    await runTenant(async client => {
      await client.query(
        "SELECT public.rinovyx_agentic_engine_complete($1,$2::uuid,$3,$4,$5,$6,$7::jsonb)",
        [tenantId, reservationId, fingerprint, 1, "operation", resultFingerprint, JSON.stringify({ caption: "draft" })]
      );
      const completed = await client.query<{
        result: { caption: string }; usage_quantity: string; usage_unit: string;
      }>(
        `SELECT result, usage_quantity::text, usage_unit
           FROM public.rinovyx_agentic_engine_get_completed($1,$2,$3)`,
        [tenantId, operationId, fingerprint]
      );
      expect(completed.rows).toEqual([{
        result: { caption: "draft" }, usage_quantity: "1", usage_unit: "operation"
      }]);

      const replay = await client.query<{ reservation_id: string; replay: boolean }>(
        `SELECT reservation_id::text, replay
           FROM public.rinovyx_agentic_engine_reserve($1,$2,$3,$4,$5,$6::uuid)`,
        [tenantId, operationId, idempotencyKey, "marketing_draft", fingerprint, randomUUID()]
      );
      expect(replay.rows).toEqual([{ reservation_id: reservationId, replay: true }]);
    });

    await expect(runTenant(async client => client.query(
      `SELECT * FROM public.rinovyx_agentic_engine_reserve($1,$2,$3,$4,$5,$6::uuid)`,
      [tenantId, operationId, idempotencyKey, "marketing_draft", "c".repeat(64), randomUUID()]
    ))).rejects.toThrow(/idempotency or fingerprint conflict/u);

    await expect(runTenant(async client => client.query(
      "SELECT public.rinovyx_agentic_engine_mark_dispatched($1,$2::uuid,$3)",
      [foreignTenantId, reservationId, fingerprint]
    ))).rejects.toThrow(/authorization invalid/u);

    const events = await adminPool.query<{ event_type: string }>(
      `SELECT event_type FROM public.rinovyx_agentic_engine_operation_events
        WHERE tenant_id=$1 AND reservation_id=$2::uuid
        ORDER BY created_at,event_id`,
      [tenantId, reservationId]
    );
    expect(events.rows.map(row => row.event_type)).toEqual(["RESERVED", "DISPATCHED", "COMPLETED"]);
    await expect(adminPool.query(
      `UPDATE public.rinovyx_agentic_engine_operation_events
          SET metadata = '{"tampered":true}'::jsonb
        WHERE tenant_id=$1 AND reservation_id=$2::uuid`,
      [tenantId, reservationId]
    )).rejects.toThrow(/append-only/u);

    const privileges = await adminPool.query<{
      operations_select: boolean; operations_insert: boolean;
      events_select: boolean; events_update: boolean;
    }>(
      `SELECT has_table_privilege('infinyx_app','public.rinovyx_agentic_engine_operations','SELECT') AS operations_select,
              has_table_privilege('infinyx_app','public.rinovyx_agentic_engine_operations','INSERT') AS operations_insert,
              has_table_privilege('infinyx_app','public.rinovyx_agentic_engine_operation_events','SELECT') AS events_select,
              has_table_privilege('infinyx_app','public.rinovyx_agentic_engine_operation_events','UPDATE') AS events_update`
    );
    expect(privileges.rows[0]).toEqual({
      operations_select: false, operations_insert: false,
      events_select: false, events_update: false
    });
  });

  it("moves an explicitly approved Rina prospect into the seller CRM atomically", async () => {
    const leadId = randomUUID();
    await adminPool.query(
      `INSERT INTO public.rinovyx_rina_leads
         (lead_id, tenant_id, user_id, source, source_fingerprint, public_url, observed_at,
          intent, category_match, seller_can_fulfil, score, priority, reasons)
       VALUES ($1::uuid, $2, $3::uuid, 'instagram', $4, $5, clock_timestamp(),
               'looking_to_buy', 'exact', true, 92, 'high', $6::jsonb)`,
      [leadId, tenantId, userId, randomBytes(32).toString("hex"),
       "https://www.instagram.com/p/rinovyx-public-signal/",
       JSON.stringify(["درخواست صریح قیمت", "تطابق مستقیم با دسته محصول"])]
    );

    const listed = await request(app).get("/marketing/agent/leads").query({ tenantId });
    expect(listed.status, JSON.stringify(listed.body)).toBe(200);
    expect(listed.body.count).toBe(1);
    expect(listed.body.leads[0]).toMatchObject({
      leadId, source: "instagram", intent: "looking_to_buy", priority: "high"
    });

    const approved = await request(app)
      .post(`/marketing/agent/leads/${leadId}/review`)
      .query({ tenantId })
      .send({ decision: "approved" });
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body).toMatchObject({ reviewed: true, crmCustomerId: expect.any(String) });

    const crm = await adminPool.query<{ record_type: string; source: string; name: string; notes: string }>(
      `SELECT record_type, source, name, notes FROM public.customers
        WHERE tenant_id = $1 AND customer_id = $2::uuid`,
      [tenantId, approved.body.crmCustomerId]
    );
    expect(crm.rows).toHaveLength(1);
    expect(crm.rows[0]).toMatchObject({ record_type: "lead", source: "instagram" });
    expect(crm.rows[0]?.name).toContain("سرنخ رینا");
    expect(crm.rows[0]?.notes).toContain("https://www.instagram.com/p/rinovyx-public-signal/");

    const event = await adminPool.query<{ metadata: { crmCustomerId?: string } }>(
      `SELECT metadata FROM public.rinovyx_rina_lead_events
        WHERE tenant_id = $1 AND lead_id = $2::uuid AND event_type = 'review_approved'`,
      [tenantId, leadId]
    );
    expect(event.rows[0]?.metadata.crmCustomerId).toBe(approved.body.crmCustomerId);

    const duplicate = await request(app)
      .post(`/marketing/agent/leads/${leadId}/review`)
      .query({ tenantId })
      .send({ decision: "approved" });
    expect(duplicate.status).toBe(404);
    const duplicateCount = await adminPool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM public.customers WHERE tenant_id = $1 AND name LIKE 'سرنخ رینا%'",
      [tenantId]
    );
    expect(duplicateCount.rows[0]?.count).toBe(1);
  });


  it("records a seller rejection without creating a CRM lead", async () => {
    const leadId = randomUUID();
    await adminPool.query(
      `INSERT INTO public.rinovyx_rina_leads
         (lead_id, tenant_id, user_id, source, source_fingerprint, public_url, observed_at,
          intent, category_match, seller_can_fulfil, score, priority, reasons)
       VALUES ($1::uuid, $2, $3::uuid, 'web', $4, $5, clock_timestamp(),
               'general_interest', 'adjacent', true, 48, 'low', $6::jsonb)`,
      [leadId, tenantId, userId, randomBytes(32).toString("hex"),
       "https://example.com/public-interest-signal",
       JSON.stringify(["محتوای عمومی مرتبط؛ قصد خرید قطعی احراز نشده"])]
    );

    const rejected = await request(app)
      .post(`/marketing/agent/leads/${leadId}/review`)
      .query({ tenantId })
      .send({ decision: "rejected" });
    expect(rejected.status, JSON.stringify(rejected.body)).toBe(200);
    expect(rejected.body).toEqual({ reviewed: true, crmCustomerId: null });

    const crm = await adminPool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM public.customers WHERE tenant_id = $1 AND name = $2",
      [tenantId, "سرنخ رینا · " + leadId.slice(0, 8)]
    );
    expect(crm.rows[0]?.count).toBe(0);

    const event = await adminPool.query<{ event_type: string; next_state: string }>(
      `SELECT event_type, next_state FROM public.rinovyx_rina_lead_events
        WHERE tenant_id = $1 AND lead_id = $2::uuid ORDER BY created_at DESC LIMIT 1`,
      [tenantId, leadId]
    );
    expect(event.rows[0]).toEqual({ event_type: "review_rejected", next_state: "rejected" });
  });
});
