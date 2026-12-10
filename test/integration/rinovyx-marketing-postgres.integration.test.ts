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
import { createRinovyxStoreRouter } from "../../src/api/rinovyx-store-router.js";

const databaseUrl = process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe = describe.skipIf(!databaseUrl);

postgresDescribe("RINOVYX marketing workflow on disposable PostgreSQL", () => {
  let adminPool: Pool;
  let appPool: Pool;
  let roleName: string;
  let tenantId: string;
  let foreignTenantId: string;
  let userId: string;
  let productId: string;
  let app: express.Express;

  beforeAll(async () => {
    adminPool = new Pool({ connectionString: databaseUrl, ssl: false });
    roleName = `rinovyx_marketing_${randomUUID().replaceAll("-", "")}`;
    const password = randomBytes(32).toString("hex");
    tenantId = `marketing-${randomUUID()}`;
    foreignTenantId = `foreign-${randomUUID()}`;
    userId = randomUUID();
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
    await adminPool.query("INSERT INTO users (id) VALUES ($1)", [userId]);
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
    app.use(createRinovyxStoreRouter(appPool));
  }, 30_000);

  afterAll(async () => {
    await appPool?.end();
    if (adminPool) {
      if (roleName) {
        await adminPool.query(`DROP OWNED BY ${roleName}`);
        await adminPool.query(`DROP ROLE ${roleName}`);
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

  it("enforces the 3-active-product free-tier limit atomically for concurrent creates and restores", async () => {
    const capacityTenantId = `capacity-${randomUUID()}`;
    await adminPool.query(
      "INSERT INTO tenants (id, name, currency_code, currency_minor_unit_exponent) VALUES ($1, 'Capacity Integration Store', 'IRR', 0)",
      [capacityTenantId]
    );
    await adminPool.query(
      `INSERT INTO tenant_memberships (tenant_id, user_id, internal_user_id, role)
       VALUES ($1, $2::text, $2::uuid, 'manager')`,
      [capacityTenantId, userId]
    );
    const seededIds = Array.from({ length: 2 }, () => randomUUID());
    for (const [index, id] of seededIds.entries()) {
      await adminPool.query(
        `INSERT INTO products (product_id, tenant_id, name, price_minor_units)
         VALUES ($1::uuid, $2, $3, 100)`,
        [id, capacityTenantId, `Capacity Seed ${index + 1}`]
      );
    }

    const createProduct = (name: string) => request(app)
      .post("/store/products")
      .query({ tenantId: capacityTenantId })
      .send({ name, price: "1" });

    const concurrent = await Promise.all([
      createProduct("Concurrent Product A"),
      createProduct("Concurrent Product B")
    ]);
    expect(concurrent.map(result => result.status).sort()).toEqual([201, 409]);
    const rejected = concurrent.find(result => result.status === 409);
    expect(rejected?.body).toMatchObject({
      error: "product_capacity_reached",
      limit: 3,
      activeCount: 3
    });

    const archivedId = seededIds[0]!;
    const archived = await request(app)
      .patch(`/store/products/${archivedId}/archive`)
      .query({ tenantId: capacityTenantId })
      .send({ archived: true });
    expect(archived.status).toBe(200);
    expect(archived.body.status).toBe("archived");

    const afterArchive = await createProduct("Product After Archive");
    expect(afterArchive.status).toBe(201);

    const restore = await request(app)
      .patch(`/store/products/${archivedId}/archive`)
      .query({ tenantId: capacityTenantId })
      .send({ archived: false });
    expect(restore.status).toBe(409);
    expect(restore.body).toMatchObject({
      error: "product_capacity_reached",
      limit: 20,
      activeCount: 20
    });

    await expect(
      adminPool.query(
        `INSERT INTO products (product_id, tenant_id, name, price_minor_units)
         VALUES ($1::uuid, $2, 'Direct Database Overflow', 100)`,
        [randomUUID(), capacityTenantId]
      )
    ).rejects.toThrow(/at most 3 active products/u);

    // An active product cannot be moved into a full tenant to bypass the API limit.
    const sourceTenantId = `capacity-move-source-${randomUUID()}`;
    const movingProductId = randomUUID();
    await adminPool.query(
      "INSERT INTO tenants (id, name, currency_code, currency_minor_unit_exponent) VALUES ($1, 'Capacity Move Source', 'IRR', 0)",
      [sourceTenantId]
    );
    await adminPool.query(
      `INSERT INTO products (product_id, tenant_id, name, price_minor_units)
       VALUES ($1::uuid, $2, 'Product That Must Not Move Into Full Tenant', 100)`,
      [movingProductId, sourceTenantId]
    );
    await expect(
      adminPool.query(
        "UPDATE products SET tenant_id = $1 WHERE product_id = $2::uuid",
        [capacityTenantId, movingProductId]
      )
    ).rejects.toThrow(/at most 20 active products/u);

    // Pre-archived imports do not consume capacity and remain permitted.
    const archivedImportId = randomUUID();
    await adminPool.query(
      `INSERT INTO products (product_id, tenant_id, name, price_minor_units, archived_at)
       VALUES ($1::uuid, $2, 'Pre-archived Product Import', 100, now())`,
      [archivedImportId, capacityTenantId]
    );
    const capacityAfterArchivedImport = await adminPool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM products WHERE tenant_id = $1 AND archived_at IS NULL",
      [capacityTenantId]
    );
    expect(capacityAfterArchivedImport.rows[0]?.count).toBe("3");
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
});
