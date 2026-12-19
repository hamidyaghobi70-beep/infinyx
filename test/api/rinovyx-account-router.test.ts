import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import { createRinovyxAccountRouter } from "../../src/api/rinovyx-account-router.js";
import { createTestPrincipal } from "../security/test-principal.js";

const userId = "00000000-0000-4000-8000-000000000001";

async function makeApp(pool: Pool) {
  const principal = await createTestPrincipal({
    issuer: "https://issuer.infinyx.test",
    audience: "infinyx-test",
    subject: "rinovyx-account-api-test",
    userId
  });
  const app = express();
  app.use((_request, response, next) => {
    response.locals.authenticatedPrincipal = principal;
    next();
  });
  app.use(createRinovyxAccountRouter(pool));
  return app;
}

describe("RINOVYX self-service account profile", () => {
  it("returns only the authenticated user's account type and onboarding status", async () => {
    const query = vi.fn(async () => ({
      rows: [{
        account_type: "buyer",
        display_name: "Test Buyer",
        email: "buyer@example.test",
        status: "active",
        created_at: new Date("2026-12-19T10:00:00.000Z")
      }],
      rowCount: 1
    }));
    const app = await makeApp({ query } as unknown as Pool);
    const response = await request(app).get("/account/profile");
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body.account).toMatchObject({
      type: "buyer",
      displayName: "Test Buyer",
      email: "buyer@example.test",
      status: "active"
    });
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("WHERE user_id = $1::uuid"),
      [userId]
    );
  });

  it("returns 404 when the authenticated identity has no onboarding profile", async () => {
    const query = vi.fn(async () => ({ rows: [], rowCount: 0 }));
    const app = await makeApp({ query } as unknown as Pool);
    const response = await request(app).get("/account/profile");
    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "account_profile_not_found" });
  });

  it("rejects requests without a verified session principal", async () => {
    const query = vi.fn(async () => ({ rows: [], rowCount: 0 }));
    const app = express();
    app.use(createRinovyxAccountRouter({ query } as unknown as Pool));
    const response = await request(app).get("/account/profile");
    expect(response.status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });

  it("fails closed when the profile store is unavailable", async () => {
    const query = vi.fn(async () => { throw new Error("database unavailable"); });
    const app = await makeApp({ query } as unknown as Pool);
    const response = await request(app).get("/account/profile");
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "account_profile_unavailable" });
  });
});
