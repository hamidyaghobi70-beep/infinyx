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
import { assertMerchantGrowthServicesNotSuspended, MerchantServiceSuspendedError } from "../../src/api/rinovyx-merchant-service-guard.js";
import { runRinovyxSuspensionSweep } from "../../src/core/rinovyx-suspension-worker.js";
import { getRinovyxSettlementDate } from "../../src/core/rinovyx-daily-settlement-policy.js";

const databaseUrl = process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe = describe.skipIf(!databaseUrl);

postgresDescribe("RINOVYX marketing workflow on disposable PostgreSQL", () => {
  let adminPool: Pool;
  let appPool: Pool;
  let workerPool: Pool;
  let roleName: string;
  let workerRoleName: string;
  let tenantId: string;
  let foreignTenantId: string;
  let userId: string;
  let foreignUserId: string;
  let productId: string;
  let attributedOrderId: string;
  let attributedCampaignId: string;
  let app: express.Express;

  beforeAll(async () => {
    adminPool = new Pool({ connectionString: databaseUrl, ssl: false });
    roleName = `rinovyx_marketing_${randomUUID().replaceAll("-", "")}`;
    workerRoleName = `rinovyx_worker_${randomUUID().replaceAll("-", "")}`;
    const password = randomBytes(32).toString("hex");
    const workerPassword = randomBytes(32).toString("hex");
    tenantId = `marketing-${randomUUID()}`;
    foreignTenantId = `foreign-${randomUUID()}`;
    userId = randomUUID();
    foreignUserId = randomUUID();
    productId = randomUUID();

    await adminPool.query(
      `CREATE ROLE ${roleName} LOGIN PASSWORD '${password}' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`
    );
    await adminPool.query(`GRANT USAGE ON SCHEMA public TO ${roleName}`);
    await adminPool.query(`GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO ${roleName}`);
    await adminPool.query(`GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO ${roleName}`);
    await adminPool.query(`GRANT infinyx_app TO ${roleName}`);
    await adminPool.query(
      `CREATE ROLE ${workerRoleName} LOGIN PASSWORD '${workerPassword}' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`
    );
    await adminPool.query(`GRANT USAGE ON SCHEMA public TO ${workerRoleName}`);
    await adminPool.query(`GRANT infinyx_rinovyx_worker TO ${workerRoleName}`);

    await adminPool.query(
      `INSERT INTO tenants (id, name, currency_code, currency_minor_unit_exponent)
       VALUES ($1, 'RINOVYX Marketing Integration Store', 'IRR', 0),
              ($2, 'RINOVYX Foreign Store', 'USD', 2)`,
      [tenantId, foreignTenantId]
    );
    await adminPool.query("INSERT INTO users (id) VALUES ($1), ($2)", [userId, foreignUserId]);
    await adminPool.query(
      `INSERT INTO tenant_memberships (tenant_id, user_id, internal_user_id, role)
       VALUES ($1, $2::text, $2::uuid, 'manager')`,
      [tenantId, userId]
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
    const workerUrl = new URL(databaseUrl!);
    workerUrl.username = workerRoleName;
    workerUrl.password = workerPassword;
    workerPool = new Pool({ connectionString: workerUrl.toString(), ssl: false });

    await expect(
      appPool.query("SELECT * FROM public.list_rinovyx_suspension_tenant_ids()")
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      appPool.query("SELECT * FROM public.list_rinovyx_due_settlement_jobs()")
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      appPool.query("SELECT public.process_rinovyx_due_suspension($1)", [tenantId])
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      appPool.query("SELECT public.process_rinovyx_due_settlement($1, CURRENT_DATE - 1)", [tenantId])
    ).rejects.toMatchObject({ code: "42501" });

    const workerTablePrivileges = await adminPool.query<{ can_read_statements: boolean; can_read_assessments: boolean }>(
      `SELECT
         has_table_privilege($1, 'public.rinovyx_daily_settlement_statements', 'SELECT') AS can_read_statements,
         has_table_privilege($1, 'public.rinovyx_commission_assessments', 'SELECT') AS can_read_assessments`,
      [workerRoleName]
    );
    expect(workerTablePrivileges.rows[0]).toEqual({
      can_read_statements: false,
      can_read_assessments: false
    });

    const principal = await createTestPrincipal({
      issuer: "https://issuer.rinovyx.integration.test",
      audience: "rinovyx-integration-test",
      subject: "rinovyx-marketing-integration-user",
      userId
    });
    app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createRinovyxMarketingRouter(appPool));
    app.use(createRinovyxMarketingAgentRouter(appPool));
    app.use(createRinovyxCustomerRouter(appPool));
    app.use(createRinovyxOrderRouter(appPool));
  }, 30_000);

  afterAll(async () => {
    await appPool?.end();
    await workerPool?.end();
    if (adminPool) {
      if (roleName) {
        await adminPool.query(`DROP OWNED BY ${roleName}`);
        await adminPool.query(`DROP ROLE ${roleName}`);
      }
      if (workerRoleName) {
        await adminPool.query(`DROP OWNED BY ${workerRoleName}`);
        await adminPool.query(`DROP ROLE ${workerRoleName}`);
      }
      await adminPool.end();
    }
  });

  it("creates, activates, attributes and reports a campaign using real PostgreSQL rows", async () => {
    const plan = await request(app)
      .post("/marketing/agent/plan")
      .query({ tenantId })
      .send({ productId, channel: "instagram" });
    expect(plan.status).toBe(200);
    expect(plan.body.plan.mode).toBe("local_rules_no_external_ai");
    expect(plan.body.plan.contentVariants).toHaveLength(3);

    const created = await request(app)
      .post("/marketing/campaigns")
      .query({ tenantId })
      .send({
        name: "PostgreSQL integration campaign",
        objective: "Verify end-to-end campaign attribution",
        channel: "instagram",
        contentDraft: plan.body.plan.contentVariants[0]?.text ?? "Integration draft"
      });
    expect(created.status).toBe(201);
    const campaignId = created.body.campaign.campaignId as string;
    attributedCampaignId = campaignId;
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
    attributedOrderId = orderId;

    const confirmed = await request(app)
      .post(`/store/orders/${orderId}/confirm`)
      .query({ tenantId })
      .send({});
    expect(confirmed.status).toBe(200);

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
      order_status: "confirmed",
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
  it("serializes a concurrent growth-service check behind suspension start in PostgreSQL", async () => {
    const statementId = randomUUID();
    const first = await appPool.connect();
    const second = await appPool.connect();
    let firstOpen = false;
    let secondOpen = false;
    let suspensionInserted = false;
    let guardedCheck: Promise<void> | undefined;
    try {
      await adminPool.query(
        "INSERT INTO rinovyx_daily_settlement_statements (statement_id, tenant_id, settlement_date, currency_code, currency_minor_unit_exponent, amount_due_minor_units, state) VALUES ($1::uuid, $2, CURRENT_DATE, 'IRR', 0, 100, 'overdue')",
        [statementId, tenantId]
      );
      await first.query("BEGIN");
      firstOpen = true;
      await first.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      await first.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", ["rinovyx-service:" + tenantId]);
      await second.query("BEGIN");
      secondOpen = true;
      await second.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      const secondPid = await second.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
      guardedCheck = assertMerchantGrowthServicesNotSuspended({
        query: async <Row = Record<string, unknown>>(sql: string, values: readonly unknown[] = []) =>
          (await second.query(sql, [...values])).rows as Row[]
      }, tenantId);
      let waitingForLock = false;
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const activity = await adminPool.query<{ wait_event_type: string | null }>(
          "SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1", [secondPid.rows[0]!.pid]
        );
        if (activity.rows[0]?.wait_event_type === "Lock") { waitingForLock = true; break; }
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      expect(waitingForLock).toBe(true);
      await first.query(
        "INSERT INTO rinovyx_merchant_service_suspensions (suspension_id, tenant_id, statement_id, suspended_at, cutoff_at, minimum_until) VALUES ($1::uuid, $2, $3::uuid, now(), now(), now() + interval '24 hours')",
        [randomUUID(), tenantId, statementId]
      );
      suspensionInserted = true;
      await first.query("COMMIT");
      firstOpen = false;
      await expect(guardedCheck).rejects.toBeInstanceOf(MerchantServiceSuspendedError);
      await second.query("ROLLBACK");
      secondOpen = false;
    } finally {
      if (firstOpen) await first.query("ROLLBACK");
      if (guardedCheck) await guardedCheck.catch(() => undefined);
      if (secondOpen) await second.query("ROLLBACK");
      first.release();
      second.release();
      if (suspensionInserted) await adminPool.query("DELETE FROM rinovyx_merchant_service_suspensions WHERE tenant_id = $1 AND statement_id = $2::uuid", [tenantId, statementId]);
      await adminPool.query("DELETE FROM rinovyx_daily_settlement_statements WHERE tenant_id = $1 AND statement_id = $2::uuid", [tenantId, statementId]);
    }
  });

  it("automatically suspends overdue unpaid tenants, skips disputes and verified payments, and is idempotent", async () => {
    const paidTenantId = `paid-${randomUUID()}`;
    const dueStatementId = randomUUID();
    const disputedStatementId = randomUUID();
    const paidStatementId = randomUUID();
    const paymentSubmissionId = randomUUID();
    const extensionStatementId = randomUUID();
    const settlementDate = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Tehran", year: "numeric", month: "2-digit", day: "2-digit"
    }).format(new Date(Date.now() - 72 * 60 * 60 * 1000));

    await adminPool.query(
      `INSERT INTO tenants (id, name, currency_code, currency_minor_unit_exponent)
       VALUES ($1, 'RINOVYX Paid Worker Test Store', 'IRR', 0)`,
      [paidTenantId]
    );
    await adminPool.query(
      `INSERT INTO rinovyx_daily_settlement_statements
         (statement_id, tenant_id, settlement_date, currency_code,
          currency_minor_unit_exponent, gross_commission_minor_units,
          adjustment_minor_units, amount_due_minor_units,
          disputed_amount_minor_units, state, closed_at)
       VALUES
         ($1::uuid, $2, $5::date, 'IRR', 0, 1000, 0, 1000, 0, 'closed', now() - interval '72 hours'),
         ($3::uuid, $4, $5::date, 'IRR', 0, 1000, 0, 1000, 0, 'disputed', now() - interval '72 hours'),
         ($6::uuid, $7, $5::date, 'IRR', 0, 1000, 0, 1000, 0, 'closed', now() - interval '72 hours')`,
      [dueStatementId, tenantId, disputedStatementId, foreignTenantId,
        settlementDate, paidStatementId, paidTenantId]
    );
    await adminPool.query(
      `INSERT INTO rinovyx_settlement_payment_submissions
         (payment_submission_id, tenant_id, statement_id, amount_minor_units,
          currency_code, idempotency_key, state, submitted_by_user_id, verified_by_user_id, verified_at)
       VALUES ($1::uuid, $2, $3::uuid, 1000, 'IRR', $6, 'verified', $4::uuid, $5::uuid, now())`,
      [paymentSubmissionId, paidTenantId, paidStatementId, userId, foreignUserId, `worker-paid:${paymentSubmissionId}`]
    );

    try {
      const storedPayment = await adminPool.query<{ state: string; amount_minor_units: string }>(
        `SELECT state, amount_minor_units::text AS amount_minor_units
           FROM rinovyx_settlement_payment_submissions
          WHERE payment_submission_id = $1::uuid`,
        [paymentSubmissionId]
      );
      expect(storedPayment.rows[0]).toMatchObject({ state: "verified", amount_minor_units: "1000" });

      const candidateRows = await workerPool.query<{ tenant_id: string }>(
        "SELECT tenant_id FROM public.list_rinovyx_suspension_tenant_ids()"
      );
      const candidateTenantIds = candidateRows.rows.map(row => row.tenant_id);
      expect(candidateTenantIds).not.toContain(foreignTenantId);
      expect(candidateTenantIds).not.toContain(paidTenantId);

      const firstRun = await runRinovyxSuspensionSweep(workerPool);
      expect(firstRun.checked_count).toBeGreaterThanOrEqual(1);
      expect(firstRun.suspended_count).toBeGreaterThanOrEqual(1);
      expect(firstRun.failed_count).toBe(0);

      const suspensions = await adminPool.query<{ tenant_id: string; cutoff_at: Date; minimum_until: Date }>(
        `SELECT tenant_id, cutoff_at, minimum_until
           FROM rinovyx_merchant_service_suspensions
          WHERE tenant_id = ANY($1::text[])`,
        [[tenantId, foreignTenantId, paidTenantId]]
      );
      expect(suspensions.rows).toHaveLength(1);
      expect(suspensions.rows[0]?.tenant_id).toBe(tenantId);
      expect(suspensions.rows[0]!.minimum_until.getTime() - suspensions.rows[0]!.cutoff_at.getTime())
        .toBe(24 * 60 * 60 * 1000);

      const audit = await adminPool.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM security_audit_events
          WHERE tenant_id = $1 AND resource_type = 'rinovyx.merchant_suspension'`,
        [tenantId]
      );
      expect(audit.rows[0]?.count).toBe("1");

      const laterSettlementDate = new Date(
        Date.parse(`${settlementDate}T00:00:00.000Z`) + 24 * 60 * 60 * 1000
      ).toISOString().slice(0, 10);
      await adminPool.query(
        `INSERT INTO rinovyx_daily_settlement_statements
           (statement_id, tenant_id, settlement_date, currency_code,
            currency_minor_unit_exponent, gross_commission_minor_units,
            adjustment_minor_units, amount_due_minor_units,
            disputed_amount_minor_units, state, closed_at)
         VALUES ($1::uuid, $2, $3::date, 'IRR', 0, 500, 0, 500, 0, 'closed', now() - interval '48 hours')`,
        [extensionStatementId, tenantId, laterSettlementDate]
      );

      const extensionRun = await runRinovyxSuspensionSweep(workerPool);
      expect(extensionRun.extended_count).toBeGreaterThanOrEqual(1);
      expect(extensionRun.failed_count).toBe(0);

      const extended = await adminPool.query<{ statement_id: string; cutoff_at: Date; minimum_until: Date }>(
        `SELECT statement_id::text AS statement_id, cutoff_at, minimum_until
           FROM rinovyx_merchant_service_suspensions
          WHERE tenant_id = $1`,
        [tenantId]
      );
      expect(extended.rows[0]?.statement_id).toBe(extensionStatementId);
      expect(extended.rows[0]!.minimum_until.getTime() - extended.rows[0]!.cutoff_at.getTime())
        .toBe(24 * 60 * 60 * 1000);
      const extensionAudit = await adminPool.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM security_audit_events
          WHERE tenant_id = $1 AND resource_type = 'rinovyx.merchant_suspension_extended'`,
        [tenantId]
      );
      expect(extensionAudit.rows[0]?.count).toBe("1");

      const thirdRun = await runRinovyxSuspensionSweep(workerPool);
      expect(thirdRun.failed_count).toBe(0);
      expect(thirdRun.skipped_count).toBeGreaterThanOrEqual(1);
    } finally {
      await adminPool.query(
        "DELETE FROM rinovyx_merchant_service_suspensions WHERE tenant_id = $1",
        [tenantId]
      );
      await adminPool.query(
        "DELETE FROM rinovyx_settlement_payment_submissions WHERE payment_submission_id = $1::uuid",
        [paymentSubmissionId]
      );
      await adminPool.query(
        "DELETE FROM rinovyx_daily_settlement_statements WHERE statement_id = ANY($1::uuid[])",
        [[dueStatementId, disputedStatementId, paidStatementId, extensionStatementId]]
      );
      await adminPool.query("DELETE FROM tenants WHERE id = $1", [paidTenantId]);
    }
  });

  it("automatically closes a due Tehran settlement before suspending the unpaid merchant", async () => {
    const settlementDate = (() => {
      const current = getRinovyxSettlementDate(new Date());
      const [year, month, day] = current.split("-").map(Number);
      return new Date(Date.UTC(year!, month! - 1, day! - 3)).toISOString().slice(0, 10);
    })();
    const assessmentId = randomUUID();
    const earlierStatementId = randomUUID();
    const earlierSettlementDate = new Date(Date.parse(`${settlementDate}T00:00:00.000Z`) - 24 * 60 * 60 * 1000)
      .toISOString().slice(0, 10);
    await adminPool.query(
      `INSERT INTO rinovyx_daily_settlement_statements
         (statement_id, tenant_id, settlement_date, currency_code,
          currency_minor_unit_exponent, gross_commission_minor_units,
          adjustment_minor_units, amount_due_minor_units,
          disputed_amount_minor_units, state, closed_at)
       VALUES ($1::uuid, $2, $3::date, 'IRR', 0, 500, 0, 500, 0, 'closed', now())`,
      [earlierStatementId, tenantId, earlierSettlementDate]
    );

    await adminPool.query(
      "UPDATE orders SET status = 'fulfilled', fulfilled_at = now(), updated_at = now() " +
      "WHERE tenant_id = $1 AND order_id = $2::uuid AND status = 'confirmed'",
      [tenantId, attributedOrderId]
    );
    await adminPool.query(
      `INSERT INTO rinovyx_commission_assessments
         (assessment_id, tenant_id, order_id, campaign_id, currency_code,
          currency_minor_unit_exponent, eligible_net_minor_units, rate_bps,
          commission_minor_units, settlement_date, state)
       VALUES ($1::uuid, $2, $3::uuid, $4::uuid, 'IRR', 0, 250000, 100,
               1000, $5::date, 'payable')`,
      [assessmentId, tenantId, attributedOrderId, attributedCampaignId, settlementDate]
    );

    try {
      const prematureSuspension = await workerPool.query<{ result: { kind: string } }>(
        "SELECT public.process_rinovyx_due_suspension($1) AS result", [tenantId]
      );
      expect(prematureSuspension.rows[0]?.result.kind).toBe("skipped");

      const firstRun = await runRinovyxSuspensionSweep(workerPool);
      expect(firstRun.settlement_jobs_checked_count).toBe(1);
      expect(firstRun.settlement_statements_closed_count).toBe(1);
      expect(firstRun.settlement_jobs_failed_count).toBe(0);
      expect(firstRun.suspended_count).toBe(1);
      expect(firstRun.failed_count).toBe(0);

      const statement = await adminPool.query<{
        state: string; amount_due_minor_units: string; closed_at: Date | null;
      }>(
        `SELECT state, amount_due_minor_units::text AS amount_due_minor_units, closed_at
           FROM rinovyx_daily_settlement_statements
          WHERE tenant_id = $1 AND settlement_date = $2::date AND currency_code = 'IRR'`,
        [tenantId, settlementDate]
      );
      expect(statement.rows[0]).toMatchObject({
        state: "closed",
        amount_due_minor_units: "1000"
      });
      expect(statement.rows[0]?.closed_at).toBeTruthy();

      const itemCount = await adminPool.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM rinovyx_daily_settlement_items
          WHERE tenant_id = $1 AND assessment_id = $2::uuid`,
        [tenantId, assessmentId]
      );
      expect(itemCount.rows[0]?.count).toBe("1");

      const suspension = await adminPool.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM rinovyx_merchant_service_suspensions
          WHERE tenant_id = $1 AND statement_id = (
            SELECT statement_id FROM rinovyx_daily_settlement_statements
             WHERE tenant_id = $1 AND settlement_date = $2::date AND currency_code = 'IRR'
          ) AND lifted_at IS NULL`,
        [tenantId, settlementDate]
      );
      expect(suspension.rows[0]?.count).toBe("1");

      const audit = await adminPool.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM security_audit_events
          WHERE tenant_id = $1 AND resource_type = 'rinovyx.daily_settlement'
            AND resource_id = $2`,
        [tenantId, settlementDate]
      );
      expect(audit.rows[0]?.count).toBe("1");

      const secondRun = await runRinovyxSuspensionSweep(workerPool);
      expect(secondRun.settlement_jobs_checked_count).toBe(0);
      expect(secondRun.failed_count).toBe(0);
    } finally {
      await adminPool.query(
        "DELETE FROM rinovyx_merchant_service_suspensions WHERE tenant_id = $1",
        [tenantId]
      );
      await adminPool.query(
        "DELETE FROM rinovyx_daily_settlement_items WHERE tenant_id = $1 AND assessment_id = $2::uuid",
        [tenantId, assessmentId]
      );
      await adminPool.query(
        "DELETE FROM rinovyx_daily_settlement_statements WHERE tenant_id = $1 AND settlement_date = $2::date AND currency_code = 'IRR'",
        [tenantId, settlementDate]
      );
      await adminPool.query(
        "DELETE FROM rinovyx_daily_settlement_statements WHERE tenant_id = $1 AND statement_id = $2::uuid",
        [tenantId, earlierStatementId]
      );
      await adminPool.query(
        "DELETE FROM rinovyx_commission_assessments WHERE tenant_id = $1 AND assessment_id = $2::uuid",
        [tenantId, assessmentId]
      );
    }
  });

});
