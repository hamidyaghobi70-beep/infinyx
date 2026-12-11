import { describe, expect, it } from "vitest";
import express from "express";
import request from "supertest";
import type { Pool } from "pg";
import { createRinovyxAuthenticatedApiRouter } from "../../src/api/rinovyx-authenticated-router.js";

describe("RINOVYX authenticated API router", () => {
  it("composes the approved manual MVP endpoints under the protected /api mount", () => {
    const pool = { connect() {}, query() {} } as unknown as Pool;
    const router = createRinovyxAuthenticatedApiRouter(pool, undefined, undefined, pool);
    const mounted = router.stack.flatMap(layer => layer.handle.stack ?? []);
    const routes = mounted
      .filter(layer => layer.route)
      .map(layer => ({
        path: layer.route.path,
        methods: Object.keys(layer.route.methods)
      }));

    expect(routes).toEqual([
      { path: "/finance/buyer-payment-instructions", methods: ["get"] },
      { path: "/finance/buyer-payment-instructions/:paymentInstructionId/verify", methods: ["post"] },
      { path: "/finance/buyer-payment-instructions/:paymentInstructionId/reject", methods: ["post"] },
      { path: "/finance/buyer-payment-receipts", methods: ["get"] },
      { path: "/finance/buyer-payment-receipts/:receiptId/content", methods: ["get"] },
      { path: "/finance/buyer-payment-receipts/:receiptId/verify", methods: ["post"] },
      { path: "/finance/buyer-payment-receipts/:receiptId/reject", methods: ["post"] },
      { path: "/finance/settlements", methods: ["get"] },
      { path: "/finance/capabilities", methods: ["get"] },
      { path: "/finance/payment-submissions", methods: ["get"] },
      { path: "/finance/payment-submissions/:paymentSubmissionId", methods: ["get"] },
      { path: "/finance/payment-submissions/:paymentSubmissionId/verify", methods: ["post"] },
      { path: "/finance/payment-submissions/:paymentSubmissionId/reject", methods: ["post"] },
      { path: "/tenant", methods: ["post"] },
      { path: "/tenant/profile", methods: ["get"] },
      { path: "/tenant/members", methods: ["get"] },
      { path: "/tenant/members/:membershipId/status", methods: ["patch"] },
      { path: "/workspaces", methods: ["get"] },
      { path: "/workspaces/:tenantId/dashboard", methods: ["get"] },
      { path: "/store/dashboard", methods: ["get"] },
      { path: "/store/profile", methods: ["get"] },
      { path: "/store/profile", methods: ["patch"] },
      { path: "/store/product-categories", methods: ["get"] },
      { path: "/store/products", methods: ["get"] },
      { path: "/store/products", methods: ["post"] },
      { path: "/store/products/:productId", methods: ["patch"] },
      { path: "/store/products/:productId/archive", methods: ["patch"] },
      { path: "/store/products/:productId/images", methods: ["post"] },
      { path: "/store/products/:productId/images", methods: ["get"] },
      { path: "/store/product-images/:imageId/content", methods: ["get"] },
      { path: "/store/payment-instructions", methods: ["get"] },
      { path: "/store/payment-instructions", methods: ["post"] },
      { path: "/store/customers", methods: ["get"] },
      { path: "/store/customers", methods: ["post"] },
      { path: "/store/customers/:customerId", methods: ["patch"] },
      { path: "/store/customers/:customerId/convert", methods: ["post"] },
      { path: "/store/customers/:customerId/archive", methods: ["patch"] },
      { path: "/store/follow-ups/agent/suggest", methods: ["post"] },
      { path: "/store/follow-ups", methods: ["get"] },
      { path: "/store/follow-ups", methods: ["post"] },
      { path: "/store/follow-ups/:followUpId", methods: ["patch"] },
      { path: "/store/orders/:orderId", methods: ["get"] },
      { path: "/store/orders", methods: ["get"] },
      { path: "/store/orders", methods: ["post"] },
      { path: "/store/orders/:orderId", methods: ["patch"] },
      { path: "/store/orders/:orderId/confirm", methods: ["post"] },
      { path: "/store/orders/:orderId/fulfill", methods: ["post"] },
      { path: "/store/orders/:orderId/cancel", methods: ["post"] },
      { path: "/marketing/campaigns", methods: ["get"] },
      { path: "/marketing/campaigns", methods: ["post"] },
      { path: "/marketing/campaigns/:campaignId", methods: ["patch"] },
      { path: "/marketing/campaigns/:campaignId/generate-draft", methods: ["post"] },
      { path: "/marketing/agent/plan", methods: ["post"] },
      { path: "/marketing/agent/performance", methods: ["get"] },
      { path: "/sales/assistant/reply-suggestion", methods: ["post"] },
      { path: "/commission/rates", methods: ["post"] },
      { path: "/commission/statements", methods: ["get"] },
      { path: "/commission/orders/:orderId/assess", methods: ["post"] },
      { path: "/commission/settlements/close", methods: ["post"] },
      { path: "/commission/statements/:statementId/payment-submissions", methods: ["post"] },
      { path: "/commission/payment-submissions/:paymentSubmissionId/verify", methods: ["post"] },
      { path: "/commission/payment-submissions/:paymentSubmissionId/reject", methods: ["post"] },
      { path: "/commission/suspensions/start", methods: ["post"] },
      { path: "/commission/suspensions/reactivate", methods: ["post"] },
      { path: "/commission/disputes", methods: ["get"] },
      { path: "/commission/assessments/:assessmentId/disputes", methods: ["post"] },
      { path: "/commission/disputes/:disputeId/review", methods: ["post"] },
      { path: "/commission/adjustments", methods: ["get"] },
      { path: "/commission/disputes/:disputeId/adjustments", methods: ["post"] },
      { path: "/commission/adjustments/:adjustmentId/approve", methods: ["post"] },
      { path: "/commission/adjustments/:adjustmentId/post", methods: ["post"] }
    ]);
  });

  it("mounts Meta OAuth only when explicitly configured and keeps callback authenticated", async () => {
    const pool = { connect() {}, query() {} } as unknown as Pool;
    const router = createRinovyxAuthenticatedApiRouter(
      pool,
      undefined,
      undefined,
      undefined,
      undefined,
      {
        dashboardEmbedUrl: "https://www.instagram.com/oauth/authorize?client_id=123&redirect_uri=https%3A%2F%2Fapp.example.test%2Fapi%2Fintegrations%2Fmeta%2Finstagram%2Fcallback&response_type=code&scope=instagram_business_basic",
        redirectUri: "https://app.example.test/api/integrations/meta/instagram/callback",
        appSecret: "test-only-secret",
        transactionEncryptionKey: Buffer.alloc(32, 3),
        providerTokenEncryptionKey: Buffer.alloc(32, 4)
      }
    );
    const app = express();
    app.use("/api", router);

    const response = await request(app).get("/api/integrations/meta/instagram/callback")
      .query({ state: "A".repeat(43), code: "test-code" });

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "unauthorized" });

    const start = await request(app).post("/api/integrations/meta/instagram/start")
      .query({ tenantId: "tenant-1" });
    expect(start.status).toBe(401);
    expect(start.headers.location).toBeUndefined();
  });

  it("fails closed for platform finance routes when the dedicated pool is absent", async () => {
    const pool = { connect() {}, query() {} } as unknown as Pool;
    const app = express();
    app.use(createRinovyxAuthenticatedApiRouter(pool));

    const response = await request(app).get("/platform/finance/capabilities");

    expect(response.status).toBe(503);
    expect(response.headers["cache-control"]).toContain("no-store");
    expect(response.body).toEqual({ error: "platform_finance_unavailable" });
  });

  it("rejects a missing pool before composing route handlers", () => {
    expect(() => createRinovyxAuthenticatedApiRouter(null as never))
      .toThrow("A PostgreSQL pool is required.");
  });
});
