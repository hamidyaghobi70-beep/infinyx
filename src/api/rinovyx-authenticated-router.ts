import { Router } from "express";
import type { Store } from "express-rate-limit";
import type { Pool } from "pg";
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
import type { RinovyxSellerStoreCapabilityPort } from "../core/rinovyx-seller-store-capability.js";
import type { RinovyxCustomerReadCapabilityPort } from "../core/rinovyx-customer-read-capability.js";
import type { RinovyxCustomerWriteCapabilityPort } from "../core/rinovyx-customer-write-capability.js";
import type { RinovyxFollowUpCapabilityPort } from "../core/rinovyx-follow-up-capability.js";
import type { RinovyxGrowthReadCapabilityPort } from "../core/rinovyx-growth-read-capability.js";
import type { RinovyxDashboardReadCapabilityPort } from "../core/rinovyx-dashboard-read-capability.js";
import type { RinovyxOrderReadCapabilityPort } from "../core/rinovyx-order-read-capability.js";
import type { RinovyxOrderDraftCapabilityPort } from "../core/rinovyx-order-draft-capability.js";
import type { RinovyxOrderInventoryCapabilityPort } from "../core/rinovyx-order-inventory-capability.js";
import type { RinovyxOrderFulfillmentCapabilityPort } from "../core/rinovyx-order-fulfillment-capability.js";
import type { RinovyxOrderPaymentReceiptCapabilityPort } from "../core/rinovyx-order-payment-receipt-capability.js";
import type { RinovyxOrderStateTransitionCapabilityPort } from "../core/rinovyx-order-state-transition-capability.js";
import type { RinovyxOrderCaseCapabilityPort } from "../core/rinovyx-order-case-capability.js";
import type { RinovyxMarketingAgentCapabilityPort } from "../core/rinovyx-marketing-agent-capability.js";
import type { RinovyxMarketingAnalyticsCapabilityPort } from "../core/rinovyx-marketing-analytics-capability.js";
import type { RinovyxMarketingRecoveryCapabilityPort } from "../core/rinovyx-marketing-recovery-capability.js";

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
  companionRateLimitStore?: Store,
  sellerStoreCapability?: RinovyxSellerStoreCapabilityPort,
  orderReadCapability?: RinovyxOrderReadCapabilityPort,
  orderDraftCapability?: RinovyxOrderDraftCapabilityPort,
  orderFulfillmentCapability?: RinovyxOrderFulfillmentCapabilityPort,
  orderInventoryCapability?: RinovyxOrderInventoryCapabilityPort,
  marketingAgentCapability?: RinovyxMarketingAgentCapabilityPort,
  marketingAnalyticsCapability?: RinovyxMarketingAnalyticsCapabilityPort,
  marketingRecoveryCapability?: RinovyxMarketingRecoveryCapabilityPort,
  orderPaymentReceiptCapability?: RinovyxOrderPaymentReceiptCapabilityPort,
  orderStateTransitionCapability?: RinovyxOrderStateTransitionCapabilityPort,
  orderCaseCapability?: RinovyxOrderCaseCapabilityPort,
  customerReadCapability?: RinovyxCustomerReadCapabilityPort,
  customerWriteCapability?: RinovyxCustomerWriteCapabilityPort,
  followUpCapability?: RinovyxFollowUpCapabilityPort,
  growthReadCapability?: RinovyxGrowthReadCapabilityPort,
  dashboardReadCapability?: RinovyxDashboardReadCapabilityPort
): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();
  router.use("/platform", createPlatformFinanceRouter(pool, mfaPolicy));
  // Companion turns are authenticated and CSRF-protected by the parent /api boundary.
  router.use(createRinovyxCompanionRouter(companionRateLimitStore));
  router.use(createTenantRouter(pool));
  router.use(createRinovyxWorkspaceRouter(pool));
  router.use(createRinovyxDashboardRouter(pool, dashboardReadCapability));
  router.use(createRinovyxGrowthRouter(pool, growthReadCapability));
  router.use(createRinovyxStoreRouter(pool, sellerStoreCapability));
  router.use(createRinovyxInventoryRouter(pool, sellerStoreCapability));
  router.use(createRinovyxFulfillmentRouter(pool, orderReadCapability, orderFulfillmentCapability));
  router.use(createRinovyxCustomerRouter(pool, customerReadCapability, customerWriteCapability));
  router.use(createRinovyxFollowUpRouter(pool, marketingRecoveryCapability, followUpCapability));
  router.use(createRinovyxOrderRouter(
    pool, orderReadCapability, orderDraftCapability, orderInventoryCapability,
    orderPaymentReceiptCapability, orderStateTransitionCapability
  ));
  router.use(createRinovyxOrderCaseRouter(pool, orderCaseCapability));
  router.use(createRinovyxMarketingRouter(pool));
  router.use(createRinovyxMarketingAgentRouter(pool, marketingAgentCapability));
  router.use(createRinovyxAnalyticsAgentRouter(pool, marketingAnalyticsCapability));
  router.use(createRinovyxSalesAssistantRouter(pool));
  router.use(createRinovyxCommissionRouter(pool));
  router.use(createRinovyxSuspensionRouter(pool));
  router.use(createRinovyxDisputeRouter(pool));
  router.use(createRinovyxAdjustmentRouter(pool));
  return router;
}
