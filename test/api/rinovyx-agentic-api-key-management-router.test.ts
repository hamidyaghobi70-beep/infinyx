import { Router } from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApiApp } from "../../src/api/app.js";
import { createRinovyxAgenticApiKeyManagementRouter } from "../../src/api/rinovyx-agentic-api-key-management-router.js";

function appWithoutPrincipal() {
  const pool = {
    connect: async () => { throw new Error("should not connect"); },
    query: async () => { throw new Error("should not query"); }
  };
  const middleware = Router();
  middleware.use((_request, _response, next) => next());
  return createApiApp({
    authenticatedApi: {
      middleware,
      router: createRinovyxAgenticApiKeyManagementRouter(pool as never)
    }
  });
}

describe("RINOVYX agentic API key management router", () => {
  it("rejects management access without a verified user principal", async () => {
    const app = appWithoutPrincipal();
    const response = await request(app).get("/api/tenants/tenant-a/agentic-api-keys");
    expect(response.status).toBe(401);
    expect(response.body.error).toBe("unauthorized");
  });

  it("validates key issuance policy before attempting tenant persistence", async () => {
    const app = appWithoutPrincipal();
    const response = await request(app)
      .post("/api/tenants/tenant-a/agentic-api-keys")
      .send({
        label: "integration key",
        scopes: ["admin"],
        expiresInDays: 30
      });
    expect(response.status).toBe(400);
    expect(response.body.error).toBe("invalid_api_key_request");
  });

  it("rejects malformed key identifiers before attempting tenant persistence", async () => {
    const app = appWithoutPrincipal();
    const response = await request(app)
      .delete("/api/tenants/tenant-a/agentic-api-keys/not-a-key");
    expect(response.status).toBe(400);
    expect(response.body.error).toBe("invalid_api_key_request");
  });
});
