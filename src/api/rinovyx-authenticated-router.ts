import { Router } from "express";
import type { Pool } from "pg";
import { createRinovyxCustomerRouter } from "./rinovyx-customer-router.js";
import { createRinovyxDashboardRouter } from "./rinovyx-dashboard-router.js";
import { createRinovyxOrderRouter } from "./rinovyx-order-router.js";
import { createRinovyxStoreRouter } from "./rinovyx-store-router.js";
import { createRinovyxProductImageRouter } from "./rinovyx-product-image-router.js";
import type { RinovyxMediaDependencies } from "../storage/rinovyx-media-dependencies.js";
import { createRinovyxPaymentInstructionRouter } from "./rinovyx-payment-instruction-router.js";
import { createRinovyxFollowUpRouter } from "./rinovyx-follow-up-router.js";
import { createRinovyxMarketingRouter } from "./rinovyx-marketing-router.js";
import { createRinovyxMarketingAgentRouter } from "./rinovyx-marketing-agent-router.js";
import { createRinovyxSalesAssistantRouter } from "./rinovyx-sales-assistant-router.js";
import { createRinovyxCommissionRouter } from "./rinovyx-commission-router.js";
import { createRinovyxSuspensionRouter } from "./rinovyx-suspension-router.js";
import { createRinovyxDisputeRouter } from "./rinovyx-dispute-router.js";
import { createRinovyxAdjustmentRouter } from "./rinovyx-adjustment-router.js";
import { createTenantRouter } from "./tenant-router.js";
import { createRinovyxWorkspaceRouter } from "./rinovyx-workspace-router.js";
import { createPlatformFinanceRouter } from "./platform-finance-router.js";
import type { PlatformFinanceMfaPolicy } from "../security/mfa-assurance.js";
import type { PlatformFinanceMfaAssertionIssuer } from "../security/platform-finance-mfa-assertion.js";
import { createMetaInstagramOAuthRouter, type MetaInstagramOAuthRouterOptions } from "./meta-instagram-oauth-router.js";

/**
 * Compose the complete manual RINOVYX MVP API under the authenticated /api
 * boundary. Every child router independently enforces trusted-principal,
 * membership, permission, tenant-transaction and RLS checks.
 *
 * This factory does not activate the router by itself: the host must mount it
 * through createAuthenticatedApiApp so session authentication and CSRF run
 * before route handlers and request-body parsing.
 */
export function createRinovyxAuthenticatedApiRouter(
  pool: Pool,
  mfaPolicy?: PlatformFinanceMfaPolicy,
  productMedia?: RinovyxMediaDependencies,
  platformFinancePool?: Pool,
  financeMfaAssertionIssuer?: PlatformFinanceMfaAssertionIssuer,
  metaInstagramOAuth?: Omit<MetaInstagramOAuthRouterOptions, "pool">
): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();
  if (platformFinancePool) {
    router.use("/platform", createPlatformFinanceRouter(
      platformFinancePool, mfaPolicy, undefined, productMedia, financeMfaAssertionIssuer
    ));
  } else {
    // Finance operations remain unavailable until a separately provisioned
    // LOGIN role is supplied; never fall back to the ordinary application pool.
    router.use("/platform", (_request, response) => {
      response.status(503).set("Cache-Control", "no-store, private")
        .json({ error: "platform_finance_unavailable" });
    });
  }
  if (metaInstagramOAuth) {
    router.use("/integrations/meta", createMetaInstagramOAuthRouter({ pool, ...metaInstagramOAuth }));
  }
  router.use(createTenantRouter(pool));
  router.use(createRinovyxWorkspaceRouter(pool));
  router.use(createRinovyxDashboardRouter(pool));
  router.use(createRinovyxStoreRouter(pool));
  router.use(createRinovyxProductImageRouter(pool, productMedia));
  router.use(createRinovyxPaymentInstructionRouter(pool));
  router.use(createRinovyxCustomerRouter(pool));
  router.use(createRinovyxFollowUpRouter(pool));
  router.use(createRinovyxOrderRouter(pool));
  router.use(createRinovyxMarketingRouter(pool));
  router.use(createRinovyxMarketingAgentRouter(pool));
  router.use(createRinovyxSalesAssistantRouter(pool));
  router.use(createRinovyxCommissionRouter(pool));
  router.use(createRinovyxSuspensionRouter(pool));
  router.use(createRinovyxDisputeRouter(pool));
  router.use(createRinovyxAdjustmentRouter(pool));
  return router;
}
