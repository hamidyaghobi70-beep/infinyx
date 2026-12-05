import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createTenantRouter } from "../../src/api/tenant-router.js";
import { createTestPrincipal } from "../security/test-principal.js";

const unusedPool = {
  connect: async () => { throw new Error("Database must not be accessed."); },
  query: async () => { throw new Error("Database must not be accessed."); }
};

describe("tenant profile API boundary", () => {
  it("rejects requests without a trusted authenticated principal", async () => {
    const app = express();
    app.use(createTenantRouter(unusedPool as never));

    const response = await request(app)
      .get("/tenant/profile")
      .query({ tenantId: "tenant-a" });

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "unauthorized" });
  });

  it("rejects malformed tenant selectors before database access", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "tenant-profile-test",
      userId: "00000000-0000-4000-8000-000000000001"
    });
    const app = express();
    app.use((request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(createTenantRouter(unusedPool as never));

    const response = await request(app)
      .get("/tenant/profile")
      .query({ tenantId: " " });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_tenant_selector" });
  });
});
