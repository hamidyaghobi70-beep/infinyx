import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createRinovyxFulfillmentRouter } from "../../src/api/rinovyx-fulfillment-router.js";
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

async function authenticatedApp(pool: unknown = unusedPool) {
  const principal = await createTestPrincipal({
    issuer: "https://issuer.infinyx.test", audience: "infinyx-test",
    subject: "rinovyx-fulfillment-api-test",
    userId: "00000000-0000-4000-8000-000000000001"
  });
  const app = express();
  app.use((_request, response, next) => { response.locals.authenticatedPrincipal = principal; next(); });
  app.use(express.json());
  app.use(createRinovyxFulfillmentRouter(pool as never));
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
  it("advances a confirmed seller order through preparation, dispatch and completion exactly once", async () => {
    const { pool, calls, state } = createFulfillmentPool();
    const app = await authenticatedApp(pool);
    const url = "/store/orders/00000000-0000-4000-8000-000000000050/fulfillment/advance";
    const first = await request(app).post(url).query({ tenantId: "tenant-a" }).send({ note: "Preparing" });
    const second = await request(app).post(url).query({ tenantId: "tenant-a" }).send({ note: "Dispatched" });
    const third = await request(app).post(url).query({ tenantId: "tenant-a" }).send({ note: "Completed" });
    const replay = await request(app).post(url).query({ tenantId: "tenant-a" }).send({});

    expect(first.status).toBe(200);
    expect(first.body.fulfillmentStatus).toBe("preparing");
    expect(second.body.fulfillmentStatus).toBe("dispatched");
    expect(third.body.fulfillmentStatus).toBe("completed");
    expect(replay.status).toBe(409);
    expect(replay.body).toEqual({ error: "fulfillment_already_completed" });
    expect(state).toEqual({ orderStatus: "fulfilled", fulfillmentStatus: "completed" });
    expect(calls.filter(call => call.sql.includes("INSERT INTO rinovyx_order_fulfillment_events"))).toHaveLength(3);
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
