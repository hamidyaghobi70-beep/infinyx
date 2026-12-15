import { Router } from "express";
import type { Store } from "express-rate-limit";
import type { Pool } from "pg";
import type { RinovyxCompanionConversation } from "../core/rinovyx-companion/conversation.js";
import { createRinovyxCustomerRouter } from "./rinovyx-customer-router.js";
import { createRinovyxCompanionRouter } from "./rinovyx-companion-router.js";
import { createRinovyxGrowthRouter } from "./rinovyx-growth-router.js";
import { createRinovyxDashboardRouter } from "./rinovyx-dashboard-router.js";
import { createRinovyxOrderRouter } from "./rinovyx-order-router.js";
import { createRinovyxOrderCaseRouter } from "./rinovyx-order-case-router.js";
import { createRinovyxStoreRouter } from "./rinovyx-store-router.js";
import { createRinovyxInventoryRouter } from "./rinovyx-inventory-router.js";
import { createRinovyxFulfillmentRouter } from "./rinovyx-fulfillment-router.js";
import { createRinovyxFollowUpRouter } from "./rinovyx-follow-up-router.js";
import { createRinovyxMarketingRouter } from "./rinovyx-marketing-router.js";
import { createRinovyxMarketingAgentRouter } from "./rinovyx-marketing-agent-router.js";
import { createRinovyxAnalyticsAgentRouter } from "./rinovyx-analytics-agent-router.js";
import { createRinovyxSalesAssistantRouter } from "./rinovyx-sales-assistant-router.js";
import { createRinovyxCommissionRouter } from "./rinovyx-commission-router.js";
import { createRinovyxSuspensionRouter } from "./rinovyx-suspension-router.js";
import { createRinovyxDisputeRouter } from "./rinovyx-dispute-router.js";
import { createRinovyxAdjustmentRouter } from "./rinovyx-adjustment-router.js";
import { createTenantRouter } from "./tenant-router.js";
import { createRinovyxWorkspaceRouter } from "./rinovyx-workspace-router.js";
import { createPlatformFinanceRouter } from "./platform-finance-router.js";
import type { PlatformFinanceMfaPolicy } from "../security/mfa-assurance.js";

export interface RinovyxAuthenticatedApiRouterOptions {
  readonly pool: Pool;
  readonly mfaPolicy?: PlatformFinanceMfaPolicy;
  readonly companionRateLimitStore?: Store;
  readonly companionConversation?: RinovyxCompanionConversation;
}

/** Compose the complete RINOVYX API under the authenticated /api session and CSRF boundary. */
export function createRinovyxAuthenticatedApiRouter(
  pool: Pool,
  mfaPolicy?: PlatformFinanceMfaPolicy,
  companionRateLimitStore?: Store,
  companionConversation?: RinovyxCompanionConversation
): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();
  router.use("/platform", createPlatformFinanceRouter(pool, mfaPolicy));
  router.use(createRinovyxCompanionRouter(companionRateLimitStore, {
    ...(companionConversation ? { conversation: companionConversation } : {})
  }));
  router.use(createTenantRouter(pool));
  router.use(createRinovyxWorkspaceRouter(pool));
  router.use(createRinovyxDashboardRouter(pool));
  router.use(createRinovyxGrowthRouter(pool));
  router.use(createRinovyxStoreRouter(pool));
  router.use(createRinovyxInventoryRouter(pool));
  router.use(createRinovyxFulfillmentRouter(pool));
  router.use(createRinovyxCustomerRouter(pool));
  router.use(createRinovyxFollowUpRouter(pool));
  router.use(createRinovyxOrderRouter(pool));
  router.use(createRinovyxOrderCaseRouter(pool));
  router.use(createRinovyxMarketingRouter(pool));
  router.use(createRinovyxMarketingAgentRouter(pool));
  router.use(createRinovyxAnalyticsAgentRouter(pool));
  router.use(createRinovyxSalesAssistantRouter(pool));
  router.use(createRinovyxCommissionRouter(pool));
  router.use(createRinovyxSuspensionRouter(pool));
  router.use(createRinovyxDisputeRouter(pool));
  router.use(createRinovyxAdjustmentRouter(pool));
  return router;
}
