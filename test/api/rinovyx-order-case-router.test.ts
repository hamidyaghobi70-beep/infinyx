import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createRinovyxOrderCaseRouter } from "../../src/api/rinovyx-order-case-router.js";
import { createTestPrincipal } from "../security/test-principal.js";

const pool = {
  connect: async () => { throw new Error("Database must not be accessed by boundary tests."); },
  query: async () => { throw new Error("Database must not be accessed by boundary tests."); }
};
const tenantId = "00000000-0000-4000-8000-000000000010";
const orderId = "00000000-0000-4000-8000-000000000011";
const caseId = "00000000-0000-4000-8000-000000000012";
const userId = "00000000-0000-4000-8000-000000000001";

function authorizedPool() {
  const client = {
    async query<Row>(sql: string): Promise<{ rows: Row[]; rowCount: number }> {
      if (sql.includes("infinyx_get_current_tenant_membership")) {
        return { rows: [{
          membership_id: "00000000-0000-4000-8000-000000000020",
          role: "owner", status: "active", generation: 1, version: "1"
        } as Row], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    release() {}
  };
  return {
    connect: async () => client,
    async query<Row>(): Promise<{ rows: Row[]; rowCount: number }> {
      return { rows: [], rowCount: 0 };
    }
  };
}

async function app(authenticated = true) {
  const app = express();
  if (authenticated) {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test", audience: "infinyx-test",
      subject: "rinovyx-order-case-test", userId
    });
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
  }
  app.use(express.json());
  app.use(createRinovyxOrderCaseRouter(pool as never));
  return app;
}

describe("RINOVYX seller order case API boundary", () => {
  it("fails closed when the Core order-case capability is missing", async () => {
    const app = express();
    const principal = await createTestPrincipal({
      issuer: "https://identity.infinyx.test",
      audience: "infinyx-api",
      subject: "order-case-test",
      userId,
      tenantId
    });
    app.use((request: Request, _response: Response, next: NextFunction) => {
      request.auth = { payload: { sub: principal.subject, iss: principal.issuer, aud: principal.audience } } as never;
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createRinovyxOrderCaseRouter(authorizedPool() as never));
    const response = await request(app)
      .get(`/store/orders/${orderId}/customer-cases`)
      .query({ tenantId });

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "order_case_capability_unavailable" });
  });

  it("requires authentication", async () => {
    const response = await request(await app(false)).get(`/store/orders/${orderId}/customer-cases`).query({ tenantId });
    expect(response.status).toBe(401);
  });

  it("rejects malformed order and case identifiers before database access", async () => {
    const server = await app();
    const response = await request(server).post("/store/orders/not-a-uuid/customer-cases/not-a-uuid/respond")
      .query({ tenantId }).send({ responseCode: "received" });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_order_case_id" });
  });

  it("accepts only structured response codes and rejects free text or forged fields", async () => {
    const server = await app();
    const response = await request(server).post(`/store/orders/${orderId}/customer-cases/${caseId}/respond`)
      .query({ tenantId }).send({ responseCode: "resolved", message: "Send your address", state: "closed" });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_order_case_response" });
  });
});
