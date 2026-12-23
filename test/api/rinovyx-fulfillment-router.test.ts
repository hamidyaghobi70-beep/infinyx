import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createRinovyxFulfillmentRouter } from "../../src/api/rinovyx-fulfillment-router.js";
import { RinovyxOrderReadCapabilityUnavailableError, type RinovyxOrderReadCapabilityPort } from "../../src/core/rinovyx-order-read-capability.js";
import { RinovyxOrderFulfillmentCapabilityUnavailableError, type RinovyxOrderFulfillmentCapabilityPort } from "../../src/core/rinovyx-order-fulfillment-capability.js";
import { createTestPrincipal } from "../security/test-principal.js";

const unusedPool = {
  connect: async () => { throw new Error("Database must not be accessed."); },
  query: async () => { throw new Error("Database must not be accessed."); }
};

function createFulfillmentPool() {
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  const state = { orderStatus: "confirmed", fulfillmentStatus: "not_started" };
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      calls.push({ sql, values });
      if (sql.includes("infinyx_get_current_tenant_membership")) {
        return { rows: [{ membership_id: "00000000-0000-4000-8000-000000000020", role: "owner", generation: 1, version: "1" }], rowCount: 1 };
      }
      if (sql.includes("rinovyx_record_delivery_notice")) {
        return { rows: [{ result: { status: "awaiting_buyer", replayed: false, deadlineAt: "2026-12-20T20:00:00.000Z" } }], rowCount: 1 };
      }
      if (sql.includes("rinovyx_request_seller_delivery_deadline_extension")) {
        return { rows: [{ result: { status: "pending", requestId: "00000000-0000-4000-8000-000000000060", proposedDeadlineAt: "2026-12-24T20:00:00.000Z", expiresAt: "2026-12-23T20:00:00.000Z", replayed: false } }], rowCount: 1 };
      }
      if (sql.includes("FROM orders") && sql.includes("FOR UPDATE")) {
        return { rows: [{ status: state.orderStatus, fulfillment_status: state.fulfillmentStatus }], rowCount: 1 };
      }
      if (sql.includes("UPDATE orders SET fulfillment_status")) {
        state.fulfillmentStatus = String(values[0]);
        if (state.fulfillmentStatus === "completed") state.orderStatus = "fulfilled";
        return { rows: [], rowCount: 1 };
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
    calls,
    state
  };
}

async function authenticatedApp(
  pool: unknown = unusedPool,
  orderReadCapability?: RinovyxOrderReadCapabilityPort,
  orderFulfillmentCapability?: RinovyxOrderFulfillmentCapabilityPort
) {
  const principal = await createTestPrincipal({
    issuer: "https://issuer.infinyx.test", audience: "infinyx-test",
    subject: "rinovyx-fulfillment-api-test",
    userId: "00000000-0000-4000-8000-000000000001"
  });
  const app = express();
  app.use((_request, response, next) => { response.locals.authenticatedPrincipal = principal; next(); });
  app.use(express.json());
  app.use(createRinovyxFulfillmentRouter(pool as never, orderReadCapability, orderFulfillmentCapability));
  return app;
}
describe("RINOVYX seller fulfilment API", () => {
  it("requires authentication", async () => {
    const app = express();
    app.use(express.json());
    app.use(createRinovyxFulfillmentRouter(unusedPool as never));
    const response = await request(app).post("/store/orders/00000000-0000-4000-8000-000000000002/fulfillment/advance")
      .query({ tenantId: "tenant-a" }).send({});
    expect(response.status).toBe(401);
  });
  it("rejects malformed tenant/order IDs before database access", async () => {
    const app = await authenticatedApp();
    const badTenant = await request(app).get("/store/orders/00000000-0000-4000-8000-000000000002/fulfillment")
      .query({ tenantId: " " });
    const badOrder = await request(app).get("/store/orders/not-a-uuid/fulfillment")
      .query({ tenantId: "tenant-a" });
    expect(badTenant.status).toBe(400);
    expect(badOrder.status).toBe(400);
  });
  it("delegates fulfillment history reads to Core after the existing order.read boundary", async () => {
    const { pool, calls } = createFulfillmentPool();
    const orderId = "00000000-0000-4000-8000-000000000050";
    const readFulfillment = vi.fn(async (_transaction: unknown, principal: unknown, requestedOrderId: string) => {
      expect((principal as { userId: string }).userId).toBe("00000000-0000-4000-8000-000000000001");
      expect(requestedOrderId).toBe(orderId);
      return {
        current: { status: "confirmed" as const, fulfillment_status: "preparing" as const },
        events: [{
          previous_status: "not_started",
          new_status: "preparing",
          note: "Preparing order",
          occurred_at: new Date("2026-12-16T08:30:00.000Z")
        }]
      };
    });
    const capability = {
      readOrder: vi.fn(async () => null),
      readOrders: vi.fn(async () => []),
      readFulfillment
    } as unknown as RinovyxOrderReadCapabilityPort;
    const app = await authenticatedApp(pool, capability);

    const response = await request(app).get(`/store/orders/${orderId}/fulfillment`)
      .query({ tenantId: "tenant-a" });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      fulfillmentStatus: "preparing",
      history: [{
        from: "not_started",
        to: "preparing",
        note: "Preparing order",
        occurredAt: "2026-12-16T08:30:00.000Z"
      }]
    });
    expect(readFulfillment).toHaveBeenCalledOnce();
    expect(readFulfillment.mock.calls[0]).toHaveLength(3);
    expect(calls.some(call => call.sql.includes("infinyx_get_current_tenant_membership"))).toBe(true);
    expect(calls.some(call => call.sql.includes("FROM rinovyx_order_fulfillment_events"))).toBe(false);
  });

  it("fails closed when the lifecycle-owned order-read Core capability is missing", async () => {
    const { pool, calls } = createFulfillmentPool();
    const app = await authenticatedApp(pool);
    const response = await request(app)
      .get("/store/orders/00000000-0000-4000-8000-000000000050/fulfillment")
      .query({ tenantId: "tenant-a" });
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "order_read_capability_unavailable" });
    expect(calls.some(call => call.sql.includes("FROM orders"))).toBe(false);
    expect(calls.some(call => call.sql.includes("FROM rinovyx_order_fulfillment_events"))).toBe(false);
  });

  it("maps a stopped order-read Core capability to HTTP 503", async () => {
    const { pool } = createFulfillmentPool();
    const readFulfillment = vi.fn(async () => {
      throw new RinovyxOrderReadCapabilityUnavailableError();
    });
    const capability = {
      readOrder: vi.fn(async () => null),
      readOrders: vi.fn(async () => []),
      readFulfillment
    } as unknown as RinovyxOrderReadCapabilityPort;
    const app = await authenticatedApp(pool, capability);
    const response = await request(app)
      .get("/store/orders/00000000-0000-4000-8000-000000000050/fulfillment")
      .query({ tenantId: "tenant-a" });
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "order_read_capability_unavailable" });
    expect(readFulfillment).toHaveBeenCalledOnce();
  });

  it("advances a confirmed seller order through Core for preparation, dispatch and completion exactly once", async () => {
    const { pool, state } = createFulfillmentPool();
    const advanceFulfillment = vi.fn(async () => {
      if (state.fulfillmentStatus === "dispatched") return { status: "delivery_confirmation_required" as const };
      if (state.fulfillmentStatus === "completed") return { status: "terminal" as const };
      const following = state.fulfillmentStatus === "not_started" ? "preparing" : "dispatched";
      state.fulfillmentStatus = following;
      return { status: "advanced" as const, fulfillmentStatus: following as "preparing" | "dispatched" };
    });
    const capability = { advanceFulfillment } as unknown as RinovyxOrderFulfillmentCapabilityPort;
    const app = await authenticatedApp(pool, undefined, capability);
    const url = "/store/orders/00000000-0000-4000-8000-000000000050/fulfillment/advance";
    const first = await request(app).post(url).query({ tenantId: "tenant-a" }).send({ note: "Preparing" });
    const second = await request(app).post(url).query({ tenantId: "tenant-a" }).send({ note: "Dispatched" });
    const third = await request(app).post(url).query({ tenantId: "tenant-a" }).send({ note: "Delivery notice" });

    expect(first.status).toBe(200);
    expect(first.body.fulfillmentStatus).toBe("preparing");
    expect(second.body.fulfillmentStatus).toBe("dispatched");
    expect(third.status).toBe(409);
    expect(third.body).toEqual({ error: "delivery_confirmation_required" });
    expect(state).toEqual({ orderStatus: "confirmed", fulfillmentStatus: "dispatched" });
    expect(advanceFulfillment).toHaveBeenCalledTimes(3);
  });


  it("fails closed when the lifecycle-owned fulfillment Core capability is missing", async () => {
    const { pool, calls } = createFulfillmentPool();
    const app = await authenticatedApp(pool);
    const response = await request(app)
      .post("/store/orders/00000000-0000-4000-8000-000000000050/fulfillment/advance")
      .query({ tenantId: "tenant-a" }).send({ note: "Preparing" });
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "order_fulfillment_core_unavailable" });
    expect(calls.some(call => call.sql.includes("FROM orders") && call.sql.includes("FOR UPDATE"))).toBe(false);
    expect(calls.some(call => call.sql.includes("UPDATE orders SET"))).toBe(false);
  });

  it("maps a stopped fulfillment Core capability to HTTP 503", async () => {
    const { pool } = createFulfillmentPool();
    const advanceFulfillment = vi.fn(async () => { throw new RinovyxOrderFulfillmentCapabilityUnavailableError(); });
    const capability = { advanceFulfillment } as unknown as RinovyxOrderFulfillmentCapabilityPort;
    const app = await authenticatedApp(pool, undefined, capability);
    const response = await request(app)
      .post("/store/orders/00000000-0000-4000-8000-000000000050/fulfillment/advance")
      .query({ tenantId: "tenant-a" }).send({ note: "Preparing" });
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "order_fulfillment_capability_unavailable" });
    expect(advanceFulfillment).toHaveBeenCalledOnce();
  });

  it("delegates fulfillment transitions to the lifecycle-owned Core capability after order.update authorization", async () => {
    const { pool, calls } = createFulfillmentPool();
    const orderId = "00000000-0000-4000-8000-000000000050";
    const advanceFulfillment = vi.fn(async (_transaction: unknown, principal: unknown, requestedOrderId: string, note: string | null) => {
      expect((principal as { userId: string }).userId).toBe("00000000-0000-4000-8000-000000000001");
      expect(requestedOrderId).toBe(orderId);
      expect(note).toBe("Preparing");
      return { status: "advanced" as const, fulfillmentStatus: "preparing" as const };
    });
    const capability = { advanceFulfillment } as unknown as RinovyxOrderFulfillmentCapabilityPort;
    const app = await authenticatedApp(pool, undefined, capability);

    const response = await request(app).post(`/store/orders/${orderId}/fulfillment/advance`)
      .query({ tenantId: "tenant-a" }).send({ note: "Preparing" });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ fulfillmentStatus: "preparing" });
    expect(advanceFulfillment).toHaveBeenCalledOnce();
    expect(calls.some(call => call.sql.includes("infinyx_get_current_tenant_membership"))).toBe(true);
    expect(calls.some(call => call.sql.includes("FROM orders") && call.sql.includes("FOR UPDATE"))).toBe(false);
    expect(calls.some(call => call.sql.includes("INSERT INTO security_audit_events"))).toBe(true);
  });

  it("delegates seller delivery notice to the lifecycle-owned Core capability inside the authorized tenant transaction", async () => {
    const { pool, calls } = createFulfillmentPool();
    const orderId = "00000000-0000-4000-8000-000000000050";
    const recordDeliveryNotice = vi.fn(async (_tx: unknown, principal: unknown, requestedOrderId: string, key: string) => {
      expect((principal as { userId: string }).userId).toBe("00000000-0000-4000-8000-000000000001");
      expect(requestedOrderId).toBe(orderId);
      expect(key).toBe("delivery-notice-key-0001");
      return { status: "awaiting_buyer" as const, replayed: false, deadlineAt: "2026-12-20T20:00:00.000Z" };
    });
    const capability = { recordDeliveryNotice } as unknown as RinovyxOrderFulfillmentCapabilityPort;
    const app = await authenticatedApp(pool, undefined, capability);
    const response = await request(app)
      .post(`/store/orders/${orderId}/delivery-notice`)
      .query({ tenantId: "tenant-a" })
      .send({ idempotencyKey: "delivery-notice-key-0001" });

    expect(response.status).toBe(200);
    expect(response.body.status).toBe("awaiting_buyer");
    expect(recordDeliveryNotice).toHaveBeenCalledOnce();
    expect(calls.some(call => call.sql.includes("infinyx_get_current_tenant_membership"))).toBe(true);
    expect(calls.some(call => call.sql.includes("rinovyx_record_delivery_notice"))).toBe(false);
    expect(calls.some(call => call.sql.includes("INSERT INTO security_audit_events"))).toBe(true);
  });

  it("records a seller-proposed delivery extension inside the authorized tenant transaction", async () => {
    const { pool, calls } = createFulfillmentPool();
    const orderId = "00000000-0000-4000-8000-000000000050";
    const app = await authenticatedApp(pool);
    const response = await request(app)
      .post("/store/orders/" + orderId + "/delivery-deadline-extension")
      .query({ tenantId: "tenant-a" })
      .send({
        extensionHours: 24,
        reason: "Carrier pickup was delayed",
        idempotencyKey: "delivery-extension-key-0001"
      });

    expect(response.status).toBe(201);
    expect(response.body.status).toBe("pending");
    expect(calls.some(call => call.sql.includes("infinyx_get_current_tenant_membership"))).toBe(true);
    expect(calls.some(call => call.sql.includes("rinovyx_request_seller_delivery_deadline_extension"))).toBe(true);
    expect(calls.some(call => call.sql.includes("INSERT INTO security_audit_events"))).toBe(true);
  });

  it("rejects malformed delivery extension requests before database access", async () => {
    const app = await authenticatedApp();
    const url = "/store/orders/00000000-0000-4000-8000-000000000050/delivery-deadline-extension";
    const malformed = await request(app).post(url).query({ tenantId: "tenant-a" })
      .send({ extensionHours: 73, reason: "short", idempotencyKey: "short" });
    const extra = await request(app).post(url).query({ tenantId: "tenant-a" })
      .send({ extensionHours: 12, reason: "A valid reason here", idempotencyKey: "delivery-extension-key-0002", buyerAccepted: true });
    expect(malformed.status).toBe(400);
    expect(extra.status).toBe(400);
  });

  it("maps an already-recorded delivery notice to a recoverable conflict", async () => {
    const { pool } = createFulfillmentPool();
    const recordDeliveryNotice = vi.fn(async () => ({
      status: "notice_already_recorded" as const,
      replayed: true,
      noticeAt: "2026-12-20T18:00:00.000Z",
      deadlineAt: "2026-12-20T20:00:00.000Z"
    }));
    const capability = { recordDeliveryNotice } as unknown as RinovyxOrderFulfillmentCapabilityPort;
    const app = await authenticatedApp(pool, undefined, capability);
    const response = await request(app)
      .post("/store/orders/00000000-0000-4000-8000-000000000050/delivery-notice")
      .query({ tenantId: "tenant-a" })
      .send({ idempotencyKey: "delivery-notice-key-0002" });
    expect(response.status).toBe(409);
    expect(response.body).toEqual({
      error: "delivery_notice_already_recorded",
      noticeAt: "2026-12-20T18:00:00.000Z",
      deadlineAt: "2026-12-20T20:00:00.000Z"
    });
    expect(recordDeliveryNotice).toHaveBeenCalledOnce();
  });

  it("fails closed when the lifecycle-owned Core capability is unavailable for a delivery notice", async () => {
    const { pool, calls } = createFulfillmentPool();
    const app = await authenticatedApp(pool);
    const response = await request(app)
      .post("/store/orders/00000000-0000-4000-8000-000000000050/delivery-notice")
      .query({ tenantId: "tenant-a" })
      .send({ idempotencyKey: "delivery-notice-key-0001" });
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "order_fulfillment_core_unavailable" });
    expect(calls.some(call => call.sql.includes("rinovyx_record_delivery_notice"))).toBe(false);
  });

  it("rejects malformed seller delivery notice requests before database access", async () => {
    const app = await authenticatedApp();
    const url = "/store/orders/00000000-0000-4000-8000-000000000050/delivery-notice";
    const malformed = await request(app).post(url).query({ tenantId: "tenant-a" }).send({ idempotencyKey: "short" });
    const extra = await request(app).post(url).query({ tenantId: "tenant-a" }).send({ idempotencyKey: "delivery-notice-key-0001", arbitrary: true });
    expect(malformed.status).toBe(400);
    expect(extra.status).toBe(400);
  });

  it("rejects unknown fields and unsafe notes", async () => {
    const app = await authenticatedApp();
    const url = "/store/orders/00000000-0000-4000-8000-000000000002/fulfillment/advance";
    const unknown = await request(app).post(url).query({ tenantId: "tenant-a" }).send({ arbitrary: true });
    const note = await request(app).post(url).query({ tenantId: "tenant-a" }).send({ note: "x".repeat(501) });
    expect(unknown.status).toBe(400);
    expect(note.status).toBe(400);
  });
});
