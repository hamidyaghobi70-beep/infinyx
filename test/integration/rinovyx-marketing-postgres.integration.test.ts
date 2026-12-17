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
    app.use(createRinovyxOrderRouter(appPool, undefined, undefined, orderInventoryCapability.port, undefined, orderStateTransitionCapability.port));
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
    ownerApp.use(createRinovyxOrderRouter(appPool, undefined, undefined, orderInventoryCapability.port, undefined, orderStateTransitionCapability.port));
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

  it("records seller-reported direct payment attestation without platform review scheduling", async () => {
    const created = await request(ownerApp)
      .post("/store/orders")
      .query({ tenantId })
      .send({ items: [{ productId, quantity: 1 }] });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const orderId = created.body.orderId as string;

    const confirmed = await request(ownerApp)
      .post(`/store/orders/${orderId}/confirm`)
      .query({ tenantId })
      .send({});
    expect(confirmed.status).toBe(200);

    const idempotencyKey = `receipt-${randomUUID()}`;
    const first = await request(ownerApp)
      .post(`/store/orders/${orderId}/payment-receipt`)
      .query({ tenantId })
      .send({ idempotencyKey });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect(first.body.receipt).toMatchObject({
      orderId,
      amountMinorUnits: "125000",
      currencyCode: "IRR",
      assertionType: "seller_full_payment"
    });
    expect(first.body.receipt).toMatchObject({
      evidenceType: "seller_attestation",
      verificationState: "seller_reported_unverified",
      fundsFlow: "buyer_to_seller_direct",
      independentlyVerified: false,
      platformReceivedFunds: false,
      reviewDueAt: null,
      dueAt: null
    });

    const replay = await request(ownerApp)
      .post(`/store/orders/${orderId}/payment-receipt`)
      .query({ tenantId })
      .send({ idempotencyKey });
    expect(replay.status).toBe(200);
    expect(replay.body.replayed).toBe(true);
    expect(replay.body.receipt.receiptId).toBe(first.body.receipt.receiptId);
    expect(replay.body.receipt.receivedAt).toBe(first.body.receipt.receivedAt);
    expect(replay.body.receipt.dueAt).toBeNull();

    const conflictingKey = `receipt-${randomUUID()}`;
    const conflict = await request(ownerApp)
      .post(`/store/orders/${orderId}/payment-receipt`)
      .query({ tenantId })
      .send({ idempotencyKey: conflictingKey });
    expect(conflict.status).toBe(409);

    const managerDenied = await request(app)
      .post(`/store/orders/${orderId}/payment-receipt`)
      .query({ tenantId })
      .send({ idempotencyKey: `receipt-${randomUUID()}` });
    expect(managerDenied.status).toBe(404);

    const stored = await adminPool.query<{
      recorded_by_user_id: string; amount_minor_units: string;
    }>(
      `SELECT recorded_by_user_id::text, amount_minor_units::text
         FROM rinovyx_order_payment_receipts
        WHERE tenant_id = $1 AND order_id = $2::uuid`,
      [tenantId, orderId]
    );
    expect(stored.rows).toHaveLength(1);
    expect(stored.rows[0]).toMatchObject({
      recorded_by_user_id: ownerUserId,
      amount_minor_units: "125000"
    });
    const outbox = await adminPool.query(
      `SELECT job_id FROM rinovyx_commission_suspension_outbox
        WHERE tenant_id = $1 AND receipt_id = $2::uuid`,
      [tenantId, first.body.receipt.receiptId]
    );
    expect(outbox.rows).toHaveLength(0);

    // The historical outbox's lease guards remain tested using an isolated
    // fixture. The live seller attestation above must not enqueue this work.
    const fixtureJobId = randomUUID();
    const receiptDeadline = await adminPool.query<{ due_at: Date | string }>(
      `SELECT (received_at + interval '24 hours')::text AS due_at
         FROM rinovyx_order_payment_receipts
        WHERE tenant_id = $1 AND receipt_id = $2::uuid`,
      [tenantId, first.body.receipt.receiptId]
    );
    const fixtureDueAt = receiptDeadline.rows[0]?.due_at;
    expect(fixtureDueAt).toBeTruthy();
    await adminPool.query(
      `INSERT INTO rinovyx_commission_suspension_outbox
        (job_id, tenant_id, receipt_id, due_at, next_attempt_at)
       VALUES ($1::uuid, $2, $3::uuid, $4::timestamptz, $4::timestamptz)`,
      [fixtureJobId, tenantId, first.body.receipt.receiptId, fixtureDueAt]
    );
    await expect(adminPool.query(
      `UPDATE rinovyx_order_payment_receipts SET amount_minor_units = 1
        WHERE tenant_id = $1 AND order_id = $2::uuid`,
      [tenantId, orderId]
    )).rejects.toThrow(/immutable/u);

    await expect(adminPool.query(
      `UPDATE rinovyx_commission_suspension_outbox
          SET attempt_count = max_attempts + 1
        WHERE tenant_id = $1 AND receipt_id = $2::uuid`,
      [tenantId, first.body.receipt.receiptId]
    )).rejects.toThrow(/attempt count/u);
    await expect(adminPool.query(
      `UPDATE rinovyx_commission_suspension_outbox
          SET next_attempt_at = due_at - interval '1 second'
        WHERE tenant_id = $1 AND receipt_id = $2::uuid`,
      [tenantId, first.body.receipt.receiptId]
    )).rejects.toThrow(/cannot precede/u);
    await expect(adminPool.query(
      `UPDATE rinovyx_commission_suspension_outbox
          SET due_at = due_at + interval '1 second'
        WHERE tenant_id = $1 AND receipt_id = $2::uuid`,
      [tenantId, first.body.receipt.receiptId]
    )).rejects.toThrow(/identity is immutable/u);

    await expect(adminPool.query(
      `UPDATE rinovyx_commission_suspension_outbox
          SET state = 'processing',
              attempt_count = attempt_count + 1,
              locked_by = 'premature-test-worker',
              locked_until = now() + interval '1 minute'
        WHERE tenant_id = $1 AND receipt_id = $2::uuid`,
      [tenantId, first.body.receipt.receiptId]
    )).rejects.toThrow(/not due for claim/u);

    const outboxPrivileges = await adminPool.query<{
      insert_allowed: boolean;
      select_allowed: boolean;
      update_allowed: boolean;
      delete_allowed: boolean;
      claim_allowed: boolean;
      recovery_allowed: boolean;
      transition_allowed: boolean;
    }>(
      `SELECT
         has_table_privilege('infinyx_app', 'public.rinovyx_commission_suspension_outbox', 'INSERT') AS insert_allowed,
         has_table_privilege('infinyx_app', 'public.rinovyx_commission_suspension_outbox', 'SELECT') AS select_allowed,
         has_table_privilege('infinyx_app', 'public.rinovyx_commission_suspension_outbox', 'UPDATE') AS update_allowed,
         has_table_privilege('infinyx_app', 'public.rinovyx_commission_suspension_outbox', 'DELETE') AS delete_allowed,
         has_function_privilege('infinyx_app', 'public.claim_rinovyx_commission_suspension_outbox(text,text,integer,integer)', 'EXECUTE') AS claim_allowed,
         has_function_privilege('infinyx_app', 'public.recover_expired_rinovyx_commission_suspension_outbox(text,integer)', 'EXECUTE') AS recovery_allowed,
         has_function_privilege('infinyx_app', 'public.transition_rinovyx_commission_suspension_outbox_lease(text,uuid,text,uuid,text,integer,timestamp with time zone,text)', 'EXECUTE') AS transition_allowed`
    );
    expect(outboxPrivileges.rows[0]).toEqual({
      insert_allowed: true,
      select_allowed: false,
      update_allowed: false,
      delete_allowed: false,
      claim_allowed: false,
      recovery_allowed: false,
      transition_allowed: false
    });

    const job = await adminPool.query<{ job_id: string; due_at: string }>(
      `SELECT job_id::text, due_at::text FROM rinovyx_commission_suspension_outbox
        WHERE tenant_id = $1 AND receipt_id = $2::uuid`,
      [tenantId, first.body.receipt.receiptId]
    );
    const jobId = job.rows[0]?.job_id;
    const exactDueAt = job.rows[0]?.due_at;
    expect(jobId).toBeTruthy();
    expect(exactDueAt).toBeTruthy();
    const workerId = `lease-test-${randomUUID()}`;
    const leaseToken = randomUUID();

    // Insert a processing fixture directly: the source receipt is intentionally
    // less than 24 hours old, so a real pending-to-processing claim must be refused.
    await adminPool.query(
      `DELETE FROM rinovyx_commission_suspension_outbox
        WHERE tenant_id = $1 AND job_id = $2::uuid`,
      [tenantId, jobId]
    );
    await adminPool.query(
      `INSERT INTO rinovyx_commission_suspension_outbox
        (job_id, tenant_id, receipt_id, due_at, next_attempt_at, state,
         attempt_count, max_attempts, locked_by, locked_until, lease_token)
       VALUES ($1::uuid, $2, $3::uuid, $4::timestamptz, $4::timestamptz,
               'processing', 1, 12, $5, clock_timestamp() + interval '30 seconds', $6::uuid)`,
      [jobId, tenantId, first.body.receipt.receiptId, exactDueAt, workerId, leaseToken]
    );

    const leaseClient = await adminPool.connect();
    try {
      await leaseClient.query("SELECT set_config('app.tenant_id', $1, false)", [tenantId]);
      const renewed = await leaseClient.query<{ transitioned: boolean }>(
        `SELECT public.transition_rinovyx_commission_suspension_outbox_lease(
          $1::text, $2::uuid, $3::text, $4::uuid, 'renew', 60, NULL, NULL
        ) AS transitioned`,
        [tenantId, jobId, workerId, leaseToken]
      );
      expect(renewed.rows[0]?.transitioned).toBe(true);

      const staleToken = await leaseClient.query<{ transitioned: boolean }>(
        `SELECT public.transition_rinovyx_commission_suspension_outbox_lease(
          $1::text, $2::uuid, $3::text, $4::uuid, 'renew', 60, NULL, NULL
        ) AS transitioned`,
        [tenantId, jobId, workerId, randomUUID()]
      );
      expect(staleToken.rows[0]?.transitioned).toBe(false);

      const retried = await leaseClient.query<{ transitioned: boolean }>(
        `SELECT public.transition_rinovyx_commission_suspension_outbox_lease(
          $1::text, $2::uuid, $3::text, $4::uuid, 'retry', NULL, $5::timestamptz, 'transient_test'
        ) AS transitioned`,
        [tenantId, jobId, workerId, leaseToken, new Date(Date.now() + 5000)]
      );
      expect(retried.rows[0]?.transitioned).toBe(true);

      const prematureClaim = await leaseClient.query(
        `SELECT * FROM public.claim_rinovyx_commission_suspension_outbox($1, $2, 1, 30)`,
        [tenantId, workerId]
      );
      expect(prematureClaim.rows).toHaveLength(0);
    } finally {
      leaseClient.release();
    }

    const retriedRow = await adminPool.query<{
      state: string; attempt_count: number; locked_by: string | null; lease_token: string | null;
    }>(
      `SELECT state, attempt_count, locked_by, lease_token::text
         FROM rinovyx_commission_suspension_outbox
        WHERE tenant_id = $1 AND job_id = $2::uuid`,
      [tenantId, jobId]
    );
    expect(retriedRow.rows[0]).toMatchObject({
      state: "pending",
      attempt_count: 1,
      locked_by: null,
      lease_token: null
    });

    // Exercise expired-lease recovery and its retry ceiling without waiting
    // for the 24-hour payment deadline.
    await adminPool.query(
      `DELETE FROM rinovyx_commission_suspension_outbox
        WHERE tenant_id = $1 AND job_id = $2::uuid`,
      [tenantId, jobId]
    );
    await adminPool.query(
      `INSERT INTO rinovyx_commission_suspension_outbox
        (job_id, tenant_id, receipt_id, due_at, next_attempt_at, state,
         attempt_count, max_attempts, locked_by, locked_until, lease_token)
       VALUES ($1::uuid, $2, $3::uuid, $4::timestamptz, $4::timestamptz,
               'processing', 2, 12, $5, clock_timestamp() - interval '1 second', $6::uuid)`,
      [jobId, tenantId, first.body.receipt.receiptId, exactDueAt, workerId, randomUUID()]
    );

    const recoveryClients = await Promise.all([adminPool.connect(), adminPool.connect()]);
    try {
      await Promise.all(recoveryClients.map(client =>
        client.query("SELECT set_config('app.tenant_id', $1, false)", [tenantId])
      ));
      const recoveries = await Promise.all(recoveryClients.map(client =>
        client.query<{ recovered: number }>(
          `SELECT public.recover_expired_rinovyx_commission_suspension_outbox($1, 10) AS recovered`,
          [tenantId]
        )
      ));
      expect(recoveries.reduce((sum, result) => sum + Number(result.rows[0]?.recovered ?? 0), 0)).toBe(1);
    } finally {
      recoveryClients.forEach(client => client.release());
    }

    const recovered = await adminPool.query<{
      state: string; attempt_count: number; locked_by: string | null;
      lease_token: string | null; last_error_code: string | null;
    }>(
      `SELECT state, attempt_count, locked_by, lease_token::text, last_error_code
         FROM rinovyx_commission_suspension_outbox
        WHERE tenant_id = $1 AND job_id = $2::uuid`,
      [tenantId, jobId]
    );
    expect(recovered.rows[0]).toMatchObject({
      state: "pending",
      attempt_count: 2,
      locked_by: null,
      lease_token: null,
      last_error_code: "lease_expired"
    });

    await adminPool.query(
      `DELETE FROM rinovyx_commission_suspension_outbox
        WHERE tenant_id = $1 AND job_id = $2::uuid`,
      [tenantId, jobId]
    );
    await adminPool.query(
      `INSERT INTO rinovyx_commission_suspension_outbox
        (job_id, tenant_id, receipt_id, due_at, next_attempt_at, state,
         attempt_count, max_attempts, locked_by, locked_until, lease_token)
       VALUES ($1::uuid, $2, $3::uuid, $4::timestamptz, $4::timestamptz,
               'processing', 1, 1, $5, clock_timestamp() - interval '1 second', $6::uuid)`,
      [jobId, tenantId, first.body.receipt.receiptId, exactDueAt, workerId, randomUUID()]
    );
    const exhausted = await adminPool.query<{ recovered: number }>(
      `SELECT public.recover_expired_rinovyx_commission_suspension_outbox($1, 10) AS recovered`,
      [tenantId]
    );
    expect(exhausted.rows[0]?.recovered).toBe(1);
    const deadLetter = await adminPool.query<{ state: string; attempt_count: number; last_error_code: string | null }>(
      `SELECT state, attempt_count, last_error_code
         FROM rinovyx_commission_suspension_outbox
        WHERE tenant_id = $1 AND job_id = $2::uuid`,
      [tenantId, jobId]
    );
    expect(deadLetter.rows[0]).toMatchObject({
      state: "dead_letter",
      attempt_count: 1,
      last_error_code: "lease_expired_attempts_exhausted"
    });

    // Positive claim-path fixture: create a valid confirmed order and a
    // database receipt older than 24 hours, without altering production rows.
    const dueOrder = await request(ownerApp)
      .post("/store/orders")
      .query({ tenantId })
      .send({ items: [{ productId, quantity: 1 }] });
    expect(dueOrder.status, JSON.stringify(dueOrder.body)).toBe(201);
    const dueOrderId = dueOrder.body.orderId as string;
    const dueOrderConfirmed = await request(ownerApp)
      .post(`/store/orders/${dueOrderId}/confirm`)
      .query({ tenantId })
      .send({});
    expect(dueOrderConfirmed.status).toBe(200);

    const dueReceiptId = randomUUID();
    const dueJobId = randomUUID();
    await adminPool.query(
      `INSERT INTO rinovyx_order_payment_receipts
         (receipt_id, tenant_id, order_id, amount_minor_units, currency_code,
          currency_minor_unit_exponent, received_at, recorded_by_user_id, idempotency_key)
       VALUES ($1::uuid, $2, $3::uuid, 125000, 'IRR', 0,
               clock_timestamp() - interval '25 hours', $4::uuid, $5)`,
      [dueReceiptId, tenantId, dueOrderId, ownerUserId, `due-claim-${randomUUID()}`]
    );
    await adminPool.query(
      `INSERT INTO rinovyx_commission_suspension_outbox
         (job_id, tenant_id, receipt_id, due_at, next_attempt_at)
       SELECT $1::uuid, $2, receipt_id,
              received_at + interval '24 hours',
              received_at + interval '24 hours'
         FROM rinovyx_order_payment_receipts
        WHERE tenant_id = $2 AND receipt_id = $3::uuid`,
      [dueJobId, tenantId, dueReceiptId]
    );

    const claimClients = await Promise.all([adminPool.connect(), adminPool.connect()]);
    let claimResults: Array<{ rows: Array<{ job_id: string; lease_token: string; locked_until: string; attempt_count: number }> }> = [];
    try {
      await Promise.all(claimClients.map(client =>
        client.query("SELECT set_config('app.tenant_id', $1, false)", [tenantId])
      ));
      claimResults = await Promise.all(claimClients.map(client =>
        client.query<{
          job_id: string; lease_token: string; locked_until: string; attempt_count: number;
        }>(
          `SELECT job_id::text, lease_token::text, locked_until::text, attempt_count
             FROM public.claim_rinovyx_commission_suspension_outbox($1, $2, 1, 30)`,
          [tenantId, `claim-test-${randomUUID()}`]
        )
      ));
    } finally {
      claimClients.forEach(client => client.release());
    }
    const claimedRows = claimResults.flatMap(result => result.rows);
    expect(claimedRows).toHaveLength(1);
    expect(claimedRows[0]).toMatchObject({
      job_id: dueJobId,
      attempt_count: 1
    });
    expect(claimedRows[0]?.lease_token).toBeTruthy();

    const claimedState = await adminPool.query<{
      state: string; attempt_count: number; locked_by: string | null; lease_token: string | null;
    }>(
      `SELECT state, attempt_count, locked_by, lease_token::text
         FROM rinovyx_commission_suspension_outbox
        WHERE tenant_id = $1 AND job_id = $2::uuid`,
      [tenantId, dueJobId]
    );
    expect(claimedState.rows[0]).toMatchObject({
      state: "processing",
      attempt_count: 1,
      lease_token: claimedRows[0]?.lease_token
    });
  });

  it("creates, activates, attributes and reports a campaign using real PostgreSQL rows", async () => {
    const plan = await request(app)
      .post("/marketing/agent/draft")
      .query({ tenantId })
      .set("Idempotency-Key", "integration-draft-" + randomUUID())
      .send({ productId, channel: "instagram" });
    expect(plan.status).toBe(200);
    expect(plan.body.draft.mode).toBe("local_rules_no_external_ai");
    expect(plan.body.draft.caption).toBeTruthy();

    const created = await request(app)
      .post("/marketing/campaigns")
      .query({ tenantId })
      .send({
        name: "PostgreSQL integration campaign",
        objective: "Verify end-to-end campaign attribution",
        channel: "instagram",
        contentDraft: plan.body.draft.caption ?? "Integration draft"
      });
    expect(created.status).toBe(201);
    const campaignId = created.body.campaign.campaignId as string;
    const sourceCode = created.body.campaign.sourceCode as string;
    expect(sourceCode).toMatch(/^[A-Z0-9]{12}$/u);

    const activated = await request(app)
      .patch(`/marketing/campaigns/${campaignId}`)
      .query({ tenantId })
      .send({ status: "active" });
    expect(activated.status).toBe(200);
    expect(activated.body.campaign.status).toBe("active");

    const lead = await request(app)
      .post("/store/customers")
      .query({ tenantId })
      .send({
        recordType: "lead",
        name: "PostgreSQL Attributed Lead",
        source: "instagram",
        sourceCode
      });
    expect(lead.status).toBe(201);
    const customerId = lead.body.customerId as string;

    const order = await request(app)
      .post("/store/orders")
      .query({ tenantId })
      .send({ customerId, items: [{ productId, quantity: 2 }] });
    expect(order.status).toBe(201);
    const orderId = order.body.orderId as string;

    const confirmed = await request(app)
      .post(`/store/orders/${orderId}/confirm`)
      .query({ tenantId })
      .send({});
    expect(confirmed.status).toBe(200);

    for (const expectedFulfillmentStatus of ["preparing", "dispatched", "completed"]) {
      const advanced = await request(ownerApp)
        .post(`/store/orders/${orderId}/fulfillment/advance`)
        .query({ tenantId: tenantId })
        .send({});
      expect(advanced.status, JSON.stringify(advanced.body)).toBe(200);
      expect(advanced.body.fulfillmentStatus).toBe(expectedFulfillmentStatus);
    }

    const fulfilled = await request(ownerApp)
      .post(`/store/orders/${orderId}/fulfill`)
      .query({ tenantId })
      .send({});
    expect(fulfilled.status).toBe(200);

    const assessmentWithoutReceipt = await request(ownerApp)
      .post(`/commission/orders/${orderId}/assess`)
      .query({ tenantId })
      .send({});
    expect(assessmentWithoutReceipt.status).toBe(409);
    expect(assessmentWithoutReceipt.body).toEqual({ error: "payment_receipt_required" });

    const receipt = await request(ownerApp)
      .post(`/store/orders/${orderId}/payment-receipt`)
      .query({ tenantId })
      .send({ idempotencyKey: `commission-receipt-${randomUUID()}` });
    expect(receipt.status).toBe(201);

    const assessmentAfterReceipt = await request(ownerApp)
      .post(`/commission/orders/${orderId}/assess`)
      .query({ tenantId })
      .send({});
    // Receipt validation has passed; the next fail-closed gate is the
    // intentionally unconfigured Founder-approved commission rate.
    expect(assessmentAfterReceipt.status).toBe(409);
    expect(assessmentAfterReceipt.body).toEqual({ error: "commission_rate_not_configured" });

    const persisted = await adminPool.query<{
      customer_campaign_id: string | null;
      order_campaign_id: string | null;
      order_status: string;
      order_total: string;
    }>(
      `SELECT c.campaign_id::text AS customer_campaign_id,
              o.campaign_id::text AS order_campaign_id,
              o.status AS order_status,
              o.total_minor_units::text AS order_total
         FROM customers c
         JOIN orders o ON o.tenant_id = c.tenant_id AND o.customer_id = c.customer_id
        WHERE c.tenant_id = $1 AND c.customer_id = $2::uuid AND o.order_id = $3::uuid`,
      [tenantId, customerId, orderId]
    );
    expect(persisted.rows).toEqual([{
      customer_campaign_id: campaignId,
      order_campaign_id: campaignId,
      order_status: "fulfilled",
      order_total: "250000"
    }]);

    const report = await request(app)
      .get("/marketing/agent/performance")
      .query({ tenantId });
    expect(report.status).toBe(200);
    expect(report.body.campaigns).toHaveLength(1);
    expect(report.body.campaigns[0]).toMatchObject({
      campaignId,
      leads: 1,
      customers: 0,
      attributedOrders: 1,
      recordedOrderValuesByCurrency: [{
        currencyCode: "IRR",
        currencyMinorUnitExponent: 0,
        attributedOrders: 1,
        recordedOrderValueMinorUnits: "250000"
      }]
    });

    const audit = await adminPool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM security_audit_events
        WHERE tenant_id = $1
          AND resource_id IN ($2, $3, $4)`,
      [tenantId, campaignId, customerId, orderId]
    );
    expect(Number(audit.rows[0]?.count ?? "0")).toBeGreaterThanOrEqual(4);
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

  it("rejects foreign-tenant campaign codes and denies a tenant without membership", async () => {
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
    expect(leaked.status).toBe(404);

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

  it("keeps Rina prospect review tenant-scoped and never sends outreach on approval", async () => {
    const leadId = randomUUID();
    await adminPool.query(
      `INSERT INTO public.rinovyx_rina_leads
        (lead_id, tenant_id, user_id, source, source_fingerprint, public_url, observed_at,
         intent, category_match, seller_can_fulfil, explicit_business_contact_invitation,
         score, priority, reasons)
       VALUES ($1::uuid, $2, $3::uuid, 'instagram', $4, 'https://www.instagram.com/p/rina-review-test/',
               clock_timestamp(), 'asking_for_price', 'exact', true, true, 83, 'high',
               '["قصد خرید صریح", "تطابق دسته"]'::jsonb)`,
      [leadId, tenantId, userId, "a".repeat(64)]
    );
    await adminPool.query(
      `INSERT INTO public.rinovyx_rina_lead_events
        (event_id, tenant_id, user_id, lead_id, actor_user_id, event_type)
       VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $3::uuid, 'discovered')`,
      [randomUUID(), tenantId, userId, leadId]
    );

    const listed = await request(app).get("/marketing/agent/leads").query({ tenantId });
    expect(listed.status, JSON.stringify(listed.body)).toBe(200);
    expect(listed.body.leads).toContainEqual(expect.objectContaining({
      leadId, source: "instagram", priority: "high", reviewState: "pending"
    }));
    expect(listed.body.policy).toMatchObject({
      externalOutreachEnabled: false,
      automaticMessagingEnabled: false,
      automaticPublicationEnabled: false,
      reviewApprovalMeansSellerReviewedOnly: true
    });

    const foreign = await request(app).get("/marketing/agent/leads").query({ tenantId: foreignTenantId });
    expect(foreign.status).toBe(404);

    const reviewed = await request(app)
      .post(`/marketing/agent/leads/${leadId}/review`)
      .query({ tenantId })
      .send({ decision: "approved" });
    expect(reviewed.status, JSON.stringify(reviewed.body)).toBe(200);
    expect(reviewed.body).toMatchObject({
      leadId, reviewState: "approved", externalOutreachPerformed: false, publicationPerformed: false
    });

    const replay = await request(app)
      .post(`/marketing/agent/leads/${leadId}/review`)
      .query({ tenantId })
      .send({ decision: "approved" });
    expect(replay.status).toBe(409);

    const stored = await adminPool.query<{ review_state: string; reviewed_by: string }>(
      `SELECT review_state, reviewed_by::text FROM public.rinovyx_rina_leads
        WHERE tenant_id = $1 AND lead_id = $2::uuid`,
      [tenantId, leadId]
    );
    expect(stored.rows[0]).toEqual({ review_state: "approved", reviewed_by: userId });

    const events = await adminPool.query<{ event_type: string; previous_state: string | null; next_state: string | null }>(
      `SELECT event_type, previous_state, next_state FROM public.rinovyx_rina_lead_events
        WHERE tenant_id = $1 AND lead_id = $2::uuid ORDER BY created_at, event_id`,
      [tenantId, leadId]
    );
    expect(events.rows.map(row => row.event_type)).toEqual(["discovered", "review_approved"]);
    expect(events.rows[1]).toMatchObject({ previous_state: "pending", next_state: "approved" });

    await expect(adminPool.query(
      `UPDATE public.rinovyx_rina_lead_events SET metadata = '{"tampered":true}'::jsonb
        WHERE tenant_id = $1 AND lead_id = $2::uuid`,
      [tenantId, leadId]
    )).rejects.toThrow(/append-only/u);
  });

});
