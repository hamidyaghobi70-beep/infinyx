import { describe, expect, it } from "vitest";
import type { Pool } from "pg";
import { createRinovyxAuthenticatedApiRouter } from "../../src/api/rinovyx-authenticated-router.js";

describe("RINOVYX authenticated API router", () => {
  it("composes only the current buyer-paid platform finance and active seller endpoints", () => {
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
      { path: "/finance/capabilities", methods: ["get"] },
      { path: "/finance/deposit-declarations", methods: ["get"] },
      { path: "/finance/deposit-declarations/:declarationId", methods: ["get"] },
      { path: "/finance/deposit-declarations/:declarationId/verify", methods: ["post"] },
      { path: "/finance/deposit-declarations/:declarationId/reject", methods: ["post"] },
      { path: "/finance/buyer-wallet-credit-approvals", methods: ["post"] },
      { path: "/finance/refunds", methods: ["get"] },
      { path: "/finance/refunds/:orderId/:refundReference", methods: ["get"] },
      { path: "/finance/refunds/:orderId/:refundReference/evidence", methods: ["get"] },
      { path: "/finance/refunds/:orderId/beneficiary", methods: ["post"] },
      { path: "/finance/refunds/:orderId/complete", methods: ["post"] },
      { path: "/finance/buyer-fee-cash-declarations", methods: ["get"] },
      { path: "/finance/buyer-fee-cash-declarations/:declarationId/verify", methods: ["post"] },
      { path: "/finance/buyer-fee-cash-declarations/:declarationId/reject", methods: ["post"] },
      { path: "/seller-identity-verifications", methods: ["post"] },
      { path: "/customer-cases", methods: ["get"] },
      { path: "/customer-cases/:caseId", methods: ["get"] },
      { path: "/purchase-notifications", methods: ["get"] },
      { path: "/purchase-notifications/:notificationId/read", methods: ["post"] },
      { path: "/customer-reviews", methods: ["get"] },
      { path: "/customer-reviews/:reviewId/moderate", methods: ["post"] },
      { path: "/tenant", methods: ["post"] },
      { path: "/tenant/profile", methods: ["get"] },
      { path: "/tenant/members", methods: ["get"] },
      { path: "/tenant/members/:membershipId/status", methods: ["patch"] },
      { path: "/buyer/orders/:orderId/claim", methods: ["post"] },
      { path: "/buyer/orders/:orderId/fee-checkout-quote", methods: ["get"] },
      { path: "/buyer/orders/:orderId/fee-checkouts", methods: ["post"] },
      { path: "/buyer/fee-checkouts/:checkoutId/cash-declarations", methods: ["post"] },
      { path: "/buyer/fee-checkouts/:checkoutId/capture", methods: ["post"] },
      { path: "/buyer/wallet", methods: ["get"] },
      { path: "/buyer/wallet/credit-offers", methods: ["get"] },
      { path: "/buyer/wallet/entries", methods: ["get"] },
      { path: "/buyer/saved-items", methods: ["get"] },
      { path: "/buyer/saved-items/products/:productId", methods: ["post"] },
      { path: "/buyer/saved-items/products/:productId", methods: ["delete"] },
      { path: "/buyer/saved-items/sellers/:tenantId", methods: ["post"] },
      { path: "/buyer/saved-items/sellers/:tenantId", methods: ["delete"] },
      { path: "/buyer/preferences", methods: ["get"] },
      { path: "/buyer/preferences", methods: ["put"] },
      { path: "/buyer/saved-searches", methods: ["get"] },
      { path: "/buyer/saved-searches", methods: ["post"] },
      { path: "/buyer/saved-searches/:searchId", methods: ["delete"] },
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
      { path: "/store/orders/:orderId/delivery-deadline-extension", methods: ["post"] },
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
      { path: "/store/reviews", methods: ["get"] },
      { path: "/store/reviews/:reviewId/respond", methods: ["post"] },
      { path: "/marketing/agent/catalog-search", methods: ["get"] },
      { path: "/marketing/agent/catalog/:productId", methods: ["get"] },
      { path: "/marketing/agent/conversation", methods: ["post"] },
      { path: "/marketing/agent/draft", methods: ["post"] },
      { path: "/marketing/agent/prospect-preferences", methods: ["get"] },
      { path: "/marketing/agent/prospect-preferences", methods: ["put"] },
      { path: "/marketing/agent/leads", methods: ["get"] },
      { path: "/marketing/agent/leads/:leadId/review", methods: ["post"] },
      { path: "/marketing/agent/performance", methods: ["get"] },
      { path: "/commission/policy", methods: ["get"] },
      { path: "/commission/policy/accept", methods: ["post"] },
      { path: "/seller/deposit-terms", methods: ["get"] },
      { path: "/seller/deposit-terms/accept", methods: ["post"] },
    ]);
    expect(routes).not.toContainEqual(expect.objectContaining({ path: "/finance/settlements" }));
    expect(routes).not.toContainEqual(expect.objectContaining({ path: "/finance/commission-reviews" }));
    expect(routes).not.toContainEqual(expect.objectContaining({ path: "/commission/receivables" }));
    expect(routes).not.toContainEqual(expect.objectContaining({ path: "/commission/rates" }));
    expect(routes.some(route => String(route.path).startsWith("/commission/orders/"))).toBe(false);
    expect(routes).not.toContainEqual(expect.objectContaining({ path: "/finance/payment-submissions" }));
    expect(routes.some(route => String(route.path).startsWith("/commission/disputes"))).toBe(false);
    expect(routes.some(route => String(route.path).startsWith("/commission/adjustments"))).toBe(false);
    expect(routes.some(route => String(route.path).startsWith("/commission/suspensions"))).toBe(false);
    expect(routes.some(route => String(route.path).startsWith("/commission/statements"))).toBe(false);
  });

  it("exposes the Rina marketing assistant without deferred buyer and seller assistants", () => {
    const pool = { connect() {}, query() {} } as unknown as Pool;
    const router = createRinovyxAuthenticatedApiRouter(pool);
    const mounted = router.stack.flatMap(layer => layer.handle.stack ?? []);
    const paths = mounted.filter(layer => layer.route).map(layer => layer.route.path);

    expect(paths).not.toContain("/companion/turn");
    expect(paths).toContain("/marketing/agent/draft");
    expect(paths).toContain("/marketing/agent/leads");
    expect(paths).toContain("/marketing/agent/leads/:leadId/review");
    expect(paths).toContain("/marketing/agent/conversation");
    expect(paths).toContain("/marketing/agent/performance");
    expect(paths).not.toContain("/marketing/agent/analysis/summary");
    expect(paths).not.toContain("/marketing/agent/recovery/suggest");
    expect(paths).not.toContain("/marketing/agent/reply-suggestion");
    expect(paths).not.toContain("/analytics/agent/summary");
    expect(paths).not.toContain("/sales/assistant/reply-suggestion");
  });

  it("rejects a missing pool before composing route handlers", () => {
    expect(() => createRinovyxAuthenticatedApiRouter(null as never))
      .toThrow("A PostgreSQL pool is required.");
  });
});
