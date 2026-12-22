import { describe, expect, it } from "vitest";
import type { Pool } from "pg";
import { createRinovyxAuthenticatedApiRouter } from "../../src/api/rinovyx-authenticated-router.js";

describe("RINOVYX authenticated API router", () => {
  it("composes the approved manual MVP endpoints under the protected /api mount", () => {
    const pool = { connect() {}, query() {} } as unknown as Pool;
    const router = createRinovyxAuthenticatedApiRouter(pool);
    const mounted = router.stack.flatMap(layer => layer.handle.stack ?? []);
    const routes = mounted
      .filter(layer => layer.route)
      .map(layer => ({
        path: layer.route.path,
        methods: Object.keys(layer.route.methods)
      }));

    expect(routes).toEqual([
      { path: "/finance/commission-reviews", methods: ["get"] },
      { path: "/finance/settlements", methods: ["get"] },
      { path: "/finance/capabilities", methods: ["get"] },
      { path: "/finance/deposit-declarations", methods: ["get"] },
      { path: "/finance/deposit-declarations/:declarationId", methods: ["get"] },
      { path: "/finance/deposit-declarations/:declarationId/verify", methods: ["post"] },
      { path: "/finance/deposit-declarations/:declarationId/reject", methods: ["post"] },
      { path: "/finance/payment-submissions", methods: ["get"] },
      { path: "/finance/payment-submissions/:paymentSubmissionId", methods: ["get"] },
      { path: "/finance/payment-submissions/:paymentSubmissionId/verify", methods: ["post"] },
      { path: "/finance/payment-submissions/:paymentSubmissionId/reject", methods: ["post"] },
      { path: "/finance/refunds", methods: ["get"] },
      { path: "/finance/refunds/:orderId/:refundReference", methods: ["get"] },
      { path: "/finance/refunds/:orderId/:refundReference/evidence", methods: ["get"] },
      { path: "/finance/refunds/:orderId/beneficiary", methods: ["post"] },
      { path: "/finance/refunds/:orderId/complete", methods: ["post"] },
      { path: "/customer-cases", methods: ["get"] },
      { path: "/customer-cases/:caseId", methods: ["get"] },
      { path: "/purchase-notifications", methods: ["get"] },
      { path: "/purchase-notifications/:notificationId/read", methods: ["post"] },
      { path: "/companion/turn", methods: ["post"] },
      { path: "/tenant", methods: ["post"] },
      { path: "/tenant/profile", methods: ["get"] },
      { path: "/tenant/members", methods: ["get"] },
      { path: "/tenant/members/:membershipId/status", methods: ["patch"] },
      { path: "/workspaces", methods: ["get"] },
      { path: "/workspaces/:tenantId/dashboard", methods: ["get"] },
      { path: "/store/dashboard", methods: ["get"] },
      { path: "/growth/attribution", methods: ["get"] },
      { path: "/growth/referrals", methods: ["get"] },
      { path: "/growth/links", methods: ["get"] },
      { path: "/growth/links", methods: ["post"] },
      { path: "/growth/links/:linkId/qr", methods: ["get"] },
      { path: "/growth/links/:linkId/disable", methods: ["post"] },
      { path: "/store/receiving-details", methods: ["get"] },
      { path: "/store/receiving-details", methods: ["patch"] },
      { path: "/store/profile", methods: ["get"] },
      { path: "/store/profile", methods: ["patch"] },
      { path: "/store/products", methods: ["get"] },
      { path: "/store/products", methods: ["post"] },
      { path: "/store/products/:productId", methods: ["patch"] },
      { path: "/store/products/:productId/archive", methods: ["patch"] },
      { path: "/store/products/:productId/image", methods: ["post"] },
      { path: "/store/products/:productId/image", methods: ["get"] },
      { path: "/store/storefront", methods: ["get"] },
      { path: "/store/storefront", methods: ["patch"] },
      { path: "/store/storefront/publish", methods: ["post"] },
      { path: "/store/storefront/unpublish", methods: ["post"] },
      { path: "/store/products/:productId/inventory", methods: ["get"] },
      { path: "/store/products/:productId/inventory", methods: ["patch"] },
      { path: "/store/orders/:orderId/fulfillment", methods: ["get"] },
      { path: "/store/orders/:orderId/fulfillment/advance", methods: ["post"] },
      { path: "/store/orders/:orderId/delivery-notice", methods: ["post"] },
      { path: "/store/customers", methods: ["get"] },
      { path: "/store/customers", methods: ["post"] },
      { path: "/store/customers/:customerId", methods: ["patch"] },
      { path: "/store/customers/:customerId/convert", methods: ["post"] },
      { path: "/store/customers/:customerId/archive", methods: ["patch"] },
      { path: "/store/follow-ups", methods: ["get"] },
      { path: "/store/follow-ups", methods: ["post"] },
      { path: "/store/follow-ups/:followUpId", methods: ["patch"] },
      { path: "/store/orders/:orderId", methods: ["get"] },
      { path: "/store/orders", methods: ["get"] },
      { path: "/store/orders/:orderId/buyer-contact", methods: ["get"] },
      { path: "/store/orders/:orderId/shipping-details", methods: ["get"] },
      { path: "/store/orders", methods: ["post"] },
      { path: "/store/orders/:orderId", methods: ["patch"] },
      { path: "/store/orders/:orderId/payment-receipt", methods: ["post"] },
      { path: "/store/orders/:orderId/confirm", methods: ["post"] },
      { path: "/store/orders/:orderId/fulfill", methods: ["post"] },
      { path: "/store/orders/:orderId/cancel", methods: ["post"] },
      { path: "/store/orders/:orderId/customer-cases", methods: ["get"] },
      { path: "/store/orders/:orderId/customer-cases/:caseId/respond", methods: ["post"] },
      { path: "/marketing/campaigns", methods: ["get"] },
      { path: "/marketing/campaigns", methods: ["post"] },
      { path: "/marketing/campaigns/:campaignId", methods: ["patch"] },
      { path: "/marketing/campaigns/:campaignId/generate-draft", methods: ["post"] },
      { path: "/marketing/agent/catalog-search", methods: ["get"] },
      { path: "/marketing/agent/catalog/:productId", methods: ["get"] },
      { path: "/marketing/agent/conversation", methods: ["post"] },
      { path: "/marketing/agent/draft", methods: ["post"] },
      { path: "/marketing/agent/performance", methods: ["get"] },
      { path: "/marketing/agent/reply-suggestion", methods: ["post"] },
      { path: "/commission/policy", methods: ["get"] },
      { path: "/commission/policy/accept", methods: ["post"] },
      { path: "/commission/rates", methods: ["post"] },
      { path: "/commission/statements", methods: ["get"] },
      { path: "/commission/receivables", methods: ["get"] },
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

  it("exposes the marketing and seller assistant APIs without deferred analytics or recovery agents", () => {
    const pool = { connect() {}, query() {} } as unknown as Pool;
    const router = createRinovyxAuthenticatedApiRouter(pool);
    const mounted = router.stack.flatMap(layer => layer.handle.stack ?? []);
    const paths = mounted.filter(layer => layer.route).map(layer => layer.route.path);

    expect(paths).toContain("/marketing/agent/draft");
    expect(paths).not.toContain("/marketing/agent/leads");
    expect(paths).not.toContain("/marketing/agent/leads/:leadId/review");
    expect(paths).toContain("/marketing/agent/conversation");
    expect(paths).toContain("/marketing/agent/performance");
    expect(paths).not.toContain("/marketing/agent/analysis/summary");
    expect(paths).not.toContain("/marketing/agent/recovery/suggest");
    expect(paths).toContain("/marketing/agent/reply-suggestion");
    expect(paths).not.toContain("/analytics/agent/summary");
    expect(paths).not.toContain("/sales/assistant/reply-suggestion");
  });

  it("rejects a missing pool before composing route handlers", () => {
    expect(() => createRinovyxAuthenticatedApiRouter(null as never))
      .toThrow("A PostgreSQL pool is required.");
  });
});
