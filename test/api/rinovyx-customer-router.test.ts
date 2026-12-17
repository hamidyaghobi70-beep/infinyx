import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createRinovyxCustomerRouter } from "../../src/api/rinovyx-customer-router.js";
import { createRinovyxCustomerWriteCapability } from "../../src/core/rinovyx-customer-write-capability.js";
import { createTestPrincipal } from "../security/test-principal.js";

const tenantId = "00000000-0000-4000-8000-000000000010";
const campaignId = "00000000-0000-4000-8000-000000000030";
const userId = "00000000-0000-4000-8000-000000000001";
const unusedPool = {
  connect: async () => { throw new Error("Database must not be accessed."); },
  query: async () => { throw new Error("Database must not be accessed."); }
};

function createCustomerPool(attributable = true, sourceForUpdate = "website") {
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      calls.push({ sql, values });
      if (sql.includes("infinyx_get_current_tenant_membership")) {
        return { rows: [{ membership_id: "00000000-0000-4000-8000-000000000020", role: "manager", generation: 1, version: "1" }], rowCount: 1 };
      }
      if (sql.includes("FROM marketing_campaigns")) {
        return { rows: attributable ? [{ campaign_id: campaignId }] : [], rowCount: attributable ? 1 : 0 };
      }
      if (sql.includes("SELECT source FROM customers")) {
        return { rows: [{ source: sourceForUpdate }], rowCount: 1 };
      }
      if (sql.includes("FROM customers") && sql.includes("ORDER BY created_at DESC")) {
        return { rows: [
          {
            customer_id: "00000000-0000-4000-8000-000000000091",
            record_type: "customer",
            name: "Website Buyer",
            email: "buyer@example.com",
            phone: "+44123456789",
            source: "website",
            notes: "contact me at buyer@example.com",
            archived_at: null,
            created_at: new Date("2026-12-12T10:00:00.000Z"),
            updated_at: new Date("2026-12-12T10:00:00.000Z")
          },
          {
            customer_id: "00000000-0000-4000-8000-000000000092",
            record_type: "customer",
            name: "Manual Customer",
            email: "manual@example.com",
            phone: "+44987654321",
            source: "manual",
            notes: "Seller-entered CRM note",
            archived_at: null,
            created_at: new Date("2026-12-12T09:00:00.000Z"),
            updated_at: new Date("2026-12-12T09:00:00.000Z")
          }
        ], rowCount: 2 };
      }
      if (sql.includes("UPDATE customers SET archived_at")) {\n        return { rows: [{ customer_id: "00000000-0000-4000-8000-000000000091" }], rowCount: 1 };\n      }\n      if (sql.includes("UPDATE customers SET notes")) {
        return { rows: [{ customer_id: "00000000-0000-4000-8000-000000000091" }], rowCount: 1 };
      }
      if (sql.includes("UPDATE customers SET record_type = 'customer'")) {
        return { rows: [{ record_type: "customer" }], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO security_audit_events")) {
        return { rows: [{ event_id: "00000000-0000-4000-8000-000000000040" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    release: () => undefined
  };
  return {
    pool: { connect: async () => client, query: async () => ({ rows: [], rowCount: 0 }) },
    calls
  };
}

async function appWithPool(pool: unknown, customerReadCapability?: { readCustomers: (...args: unknown[]) => Promise<readonly unknown[]> }) {
  const principal = await createTestPrincipal({
    issuer: "https://issuer.infinyx.test",
    audience: "infinyx-test",
    subject: "rinovyx-customer-api-test",
    userId
  });
  const writeCapability = createRinovyxCustomerWriteCapability();
  await writeCapability.module.start?.();
  const app = express();
  app.use((_request, response, next) => {
    response.locals.authenticatedPrincipal = principal;
    next();
  });
  app.use(express.json());
  app.use(createRinovyxCustomerRouter(pool as never, customerReadCapability as never, writeCapability.port));
  return app;
}
async function authenticatedApp() { return appWithPool(unusedPool); }

describe("RINOVYX Lead and Customer API boundary", () => {
  it("fails closed after tenant authorization when the Core customer-read capability is unavailable", async () => {
    const { pool, calls } = createCustomerPool();
    const app = await appWithPool(pool);
    const response = await request(app).get("/store/customers").query({ tenantId });
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "tenant_service_unavailable" });
    expect(calls.some(call => call.sql.includes("infinyx_get_current_tenant_membership"))).toBe(true);
    expect(calls.some(call => call.sql.includes("FROM customers"))).toBe(false);
  });


  it("fails closed after tenant authorization when the Core customer-write capability is unavailable", async () => {
    const { pool, calls } = createCustomerPool();
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-customer-write-unavailable-test",
      userId
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createRinovyxCustomerRouter(pool as never));
    const response = await request(app).post("/store/customers").query({ tenantId })
      .send({ recordType: "lead", name: "Fail closed prospect" });
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "tenant_service_unavailable" });
    expect(calls.some(call => call.sql.includes("infinyx_get_current_tenant_membership"))).toBe(true);
    expect(calls.some(call => call.sql.includes("INSERT INTO customers"))).toBe(false);
  });

  it("rejects unauthenticated reads and writes", async () => {
    const app = express();
    app.use(express.json());
    app.use(createRinovyxCustomerRouter(unusedPool as never));
    const listed = await request(app).get("/store/customers").query({ tenantId: "tenant-a" });
    const created = await request(app).post("/store/customers").query({ tenantId: "tenant-a" })
      .send({ recordType: "lead", name: "Prospect" });
    expect(listed.status).toBe(401);
    expect(created.status).toBe(401);
  });

  it("redacts storefront buyer contacts while preserving seller-entered CRM contacts", async () => {
    const { pool } = createCustomerPool();
    const app = await appWithPool(pool, {
      readCustomers: async (...args: unknown[]) => {
        expect(args[2]).toEqual({ includeArchived: false, recordType: null });
        return [
          {
            customer_id: "00000000-0000-4000-8000-000000000091",
            record_type: "customer", name: "Website Buyer", email: "buyer@example.com",
            phone: "+44123456789", source: "website", notes: "contact me at buyer@example.com",
            archived_at: null, created_at: new Date("2026-12-12T10:00:00.000Z"),
            updated_at: new Date("2026-12-12T10:00:00.000Z")
          },
          {
            customer_id: "00000000-0000-4000-8000-000000000092",
            record_type: "customer", name: "Manual Customer", email: "manual@example.com",
            phone: "+44987654321", source: "manual", notes: "Seller-entered CRM note",
            archived_at: null, created_at: new Date("2026-12-12T09:00:00.000Z"),
            updated_at: new Date("2026-12-12T09:00:00.000Z")
          }
        ];
      }
    });
    const response = await request(app).get("/store/customers").query({ tenantId });

    expect(response.status).toBe(200);
    expect(response.body.customers).toHaveLength(2);
    expect(response.body.customers[0]).toMatchObject({
      name: "Website Buyer",
      source: "website",
      acquisitionClass: "unknown",
      acquisitionChannel: null,
      acquisitionActor: "unverified",
      email: null,
      phone: null,
      notes: null
    });
    expect(response.body.customers[1]).toMatchObject({
      name: "Manual Customer",
      source: "manual",
      acquisitionClass: "unknown",
      acquisitionChannel: null,
      acquisitionActor: "unverified",
      email: "manual@example.com",
      phone: "+44987654321",
      notes: "Seller-entered CRM note"
    });
  });

  it("binds manual CRM update values instead of interpolating them into SQL", async () => {
    const { pool, calls } = createCustomerPool(true, "manual");
    const app = await appWithPool(pool);
    const customerId = "00000000-0000-4000-8000-000000000091";

    const response = await request(app).patch("/store/customers/" + customerId)
      .query({ tenantId }).send({ notes: "Follow up next week", source: "referral" });

    expect(response.status).toBe(200);
    const update = calls.find(call => call.sql.includes("UPDATE customers SET notes"));
    expect(update?.sql).toContain("notes = $1");
    expect(update?.sql).toContain("source = $2");
    expect(update?.sql).toContain("customer_id = $3::uuid AND tenant_id = $4");
    expect(update?.sql).not.toMatch(/customer_id = [0-9]+::uuid/);
    expect(update?.values).toEqual(["Follow up next week", "referral", customerId, tenantId]);
  });

  it("rejects invalid tenant selectors, filters and customer input before database access", async () => {
    const app = await authenticatedApp();
    const tenant = await request(app).get("/store/customers").query({ tenantId: " " });
    const filter = await request(app).get("/store/customers")
      .query({ tenantId: "tenant-a", recordType: "prospect" });
    const email = await request(app).post("/store/customers").query({ tenantId: "tenant-a" })
      .send({ recordType: "lead", name: "Prospect", email: "not-an-email" });
    const source = await request(app).post("/store/customers").query({ tenantId: "tenant-a" })
      .send({ recordType: "lead", name: "Prospect", source: "scraped" });
    const fields = await request(app).post("/store/customers").query({ tenantId: "tenant-a" })
      .send({ recordType: "lead", name: "Prospect", instagramMessages: [] });
    const forgedProvenance = await request(app).post("/store/customers").query({ tenantId: "tenant-a" })
      .send({ recordType: "lead", name: "Prospect", acquisitionClass: "seller_owned_channel" });
    expect(tenant.status).toBe(400);
    expect(filter.status).toBe(400);
    expect(email.status).toBe(400);
    expect(source.status).toBe(400);
    expect(fields.status).toBe(400);
    expect(forgedProvenance.status).toBe(400);
  });

  it("prevents sellers from unredacting or editing website buyer contact data", async () => {
    const { pool, calls } = createCustomerPool();
    const app = await appWithPool(pool);
    const customerId = "00000000-0000-4000-8000-000000000091";

    const sourceChange = await request(app).patch(`/store/customers/${customerId}`)
      .query({ tenantId }).send({ source: "manual" });
    const contactChange = await request(app).patch(`/store/customers/${customerId}`)
      .query({ tenantId }).send({ email: "revealed@example.com" });

    expect(sourceChange.status).toBe(409);
    expect(contactChange.status).toBe(409);
    expect(sourceChange.body).toEqual({ error: "website_buyer_data_managed_by_platform" });
    expect(contactChange.body).toEqual({ error: "website_buyer_data_managed_by_platform" });
    expect(calls.filter(call => call.sql.includes("UPDATE customers SET")).length).toBe(0);
  });

  it("rejects malformed IDs, conversion bodies and archive states", async () => {
    const app = await authenticatedApp();
    const update = await request(app).patch("/store/customers/not-a-uuid")
      .query({ tenantId: "tenant-a" }).send({ name: "Changed" });
    const convert = await request(app).post("/store/customers/not-a-uuid/convert")
      .query({ tenantId: "tenant-a" }).send({});
    const archive = await request(app).patch("/store/customers/00000000-0000-4000-8000-000000000002/archive")
      .query({ tenantId: "tenant-a" }).send({ archived: "yes" });
    expect(update.status).toBe(400);
    expect(convert.status).toBe(400);
    expect(archive.status).toBe(400);
  });

  it("attaches an active campaign to a lead only after tenant-scoped source-code validation", async () => {
    const { pool, calls } = createCustomerPool(true);
    const app = await appWithPool(pool);
    const response = await request(app).post("/store/customers").query({ tenantId })
      .send({ recordType: "lead", name: "مشتری آزمایشی", source: "instagram", sourceCode: "ABC12345" });
    expect(response.status).toBe(201);
    const campaignLookup = calls.find(call => call.sql.includes("FROM marketing_campaigns"));
    expect(campaignLookup?.values).toEqual([tenantId, "ABC12345", "active"]);
    const insert = calls.find(call => call.sql.includes("INSERT INTO customers"));
    expect(insert?.values[1]).toBe(tenantId);
    expect(insert?.values[8]).toBe(campaignId);
    expect(calls.some(call => call.sql.includes("rinovyx_record_seller_campaign_acquisition"))).toBe(false);
    expect(calls.some(call => call.sql.includes("UPDATE customers SET acquisition_class"))).toBe(false);
    expect(calls.some(call => call.sql === "COMMIT")).toBe(true);
  });

  it("archives and restores customer records through Core and records the privileged action", async () => {
    const { pool, calls } = createCustomerPool(true, "manual");
    const app = await appWithPool(pool);
    const customerId = "00000000-0000-4000-8000-000000000091";
    const archived = await request(app).patch(`/store/customers/${customerId}/archive`)
      .query({ tenantId }).send({ archived: true });
    const restored = await request(app).patch(`/store/customers/${customerId}/archive`)
      .query({ tenantId }).send({ archived: false });
    expect(archived.status).toBe(200);
    expect(archived.body).toEqual({ status: "archived" });
    expect(restored.status).toBe(200);
    expect(restored.body).toEqual({ status: "restored" });
    expect(calls.some(call => call.sql.includes("COALESCE(archived_at, now())"))).toBe(true);
    expect(calls.some(call => call.sql.includes("archived_at = NULL"))).toBe(true);
    expect(calls.filter(call => call.sql.includes("INSERT INTO security_audit_events"))).toHaveLength(2);
  });

  it("converts only an active lead within the selected tenant and audits the change", async () => {
    const { pool, calls } = createCustomerPool(true);
    const app = await appWithPool(pool);
    const customerId = "00000000-0000-4000-8000-000000000099";
    const response = await request(app).post(`/store/customers/${customerId}/convert`)
      .query({ tenantId }).send({});
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "converted", recordType: "customer" });
    const conversion = calls.find(call => call.sql.includes("UPDATE customers SET record_type = 'customer'"));
    expect(conversion?.values).toEqual([customerId, tenantId]);
    expect(conversion?.sql).toContain("record_type = 'lead'");
    expect(conversion?.sql).toContain("converted_at = now()");
    expect(conversion?.sql).toContain("archived_at IS NULL");
    expect(calls.some(call => call.sql.includes("INSERT INTO security_audit_events"))).toBe(true);
    expect(calls.some(call => call.sql === "COMMIT")).toBe(true);
  });

  it("rejects unknown or inactive campaign codes without creating a customer record", async () => {
    const { pool, calls } = createCustomerPool(false);
    const app = await appWithPool(pool);
    const response = await request(app).post("/store/customers").query({ tenantId })
      .send({ recordType: "lead", name: "مشتری آزمایشی", sourceCode: "UNKNOWN1" });
    expect(response.status).toBe(422);
    expect(response.body).toEqual({ error: "campaign_not_attributable" });
    expect(calls.some(call => call.sql.includes("INSERT INTO customers"))).toBe(false);
    expect(calls.some(call => call.sql === "COMMIT")).toBe(true);
  });
});
