import { Router } from "express";
import type { Pool } from "pg";
import { createRinovyxCustomerRouter } from "./rinovyx-customer-router.js";
import { createRinovyxBuyerWalletRouter } from "./rinovyx-buyer-wallet-router.js";
import { createRinovyxBuyerEngagementRouter } from "./rinovyx-buyer-engagement-router.js";
import { createRinovyxGrowthRouter } from "./rinovyx-growth-router.js";
import { createRinovyxDashboardRouter } from "./rinovyx-dashboard-router.js";
import { createRinovyxOrderRouter } from "./rinovyx-order-router.js";
import { createRinovyxOrderCaseRouter } from "./rinovyx-order-case-router.js";
import { createRinovyxSellerReviewRouter } from "./rinovyx-review-router.js";
import { createRinovyxStoreRouter } from "./rinovyx-store-router.js";
import { createRinovyxInventoryRouter } from "./rinovyx-inventory-router.js";
import { createRinovyxFulfillmentRouter } from "./rinovyx-fulfillment-router.js";
import { createRinovyxFollowUpRouter } from "./rinovyx-follow-up-router.js";
import { createRinovyxMarketingRouter } from "./rinovyx-marketing-router.js";
import { createRinovyxMarketingAgentRouter } from "./rinovyx-marketing-agent-router.js";
import { createRinovyxCommissionRouter } from "./rinovyx-commission-router.js";
import { createRinovyxSellerTermsRouter } from "./rinovyx-seller-terms-router.js";
import { createTenantRouter } from "./tenant-router.js";
import { createRinovyxWorkspaceRouter } from "./rinovyx-workspace-router.js";
import { createPlatformFinanceRouter } from "./platform-finance-router.js";
import { createPlatformSellerIdentityRouter } from "./platform-seller-identity-router.js";
import { createPlatformCaseReviewRouter } from "./platform-case-review-router.js";
import { createPlatformPurchaseNotificationRouter } from "./platform-purchase-notification-router.js";
import { createPlatformReviewModerationRouter } from "./platform-review-moderation-router.js";
import { createRinovyxPhoneOtpRouter, type RinovyxPhoneOtpRouterOptions } from "./rinovyx-phone-otp-router.js";
import type { PlatformFinanceMfaPolicy } from "../security/mfa-assurance.js";
import type { RinovyxSellerStoreCapabilityPort } from "../core/rinovyx-seller-store-capability.js";
import type { RinovyxOrderReadCapabilityPort } from "../core/rinovyx-order-read-capability.js";
import type { RinovyxOrderDraftCapabilityPort } from "../core/rinovyx-order-draft-capability.js";
import type { RinovyxOrderInventoryCapabilityPort } from "../core/rinovyx-order-inventory-capability.js";
import type { RinovyxOrderFulfillmentCapabilityPort } from "../core/rinovyx-order-fulfillment-capability.js";
import type { RinovyxOrderStateTransitionCapabilityPort } from "../core/rinovyx-order-state-transition-capability.js";
import type { RinovyxMarketingAgentCapabilityPort } from "../core/rinovyx-marketing-agent-capability.js";
import type { RinovyxRinaConversationCapabilityPort } from "../core/rinovyx-rina-conversation-capability.js";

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
  sellerStoreCapability?: RinovyxSellerStoreCapabilityPort,
  orderReadCapability?: RinovyxOrderReadCapabilityPort,
  orderDraftCapability?: RinovyxOrderDraftCapabilityPort,
  orderFulfillmentCapability?: RinovyxOrderFulfillmentCapabilityPort,
  orderInventoryCapability?: RinovyxOrderInventoryCapabilityPort,
  marketingAgentCapability?: RinovyxMarketingAgentCapabilityPort,
  orderStateTransitionCapability?: RinovyxOrderStateTransitionCapabilityPort,
  rinaConversationCapability?: RinovyxRinaConversationCapabilityPort,
  phoneOtpOptions?: RinovyxPhoneOtpRouterOptions
): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();
  router.use("/platform", createPlatformFinanceRouter(pool, mfaPolicy));
  router.use("/platform", createPlatformSellerIdentityRouter(pool, mfaPolicy));
  router.use("/platform", createPlatformCaseReviewRouter(pool));
  router.use("/platform", createPlatformPurchaseNotificationRouter(pool));
  router.use("/platform", createPlatformReviewModerationRouter(pool));
  router.use(createTenantRouter(pool));
  router.use(createRinovyxBuyerWalletRouter(pool));
  router.use(createRinovyxBuyerEngagementRouter(pool));
  router.use(createRinovyxWorkspaceRouter(pool));
  router.use(createRinovyxDashboardRouter(pool));
  router.use(createRinovyxGrowthRouter(pool));
  router.use(createRinovyxStoreRouter(pool, sellerStoreCapability));
  router.use(createRinovyxInventoryRouter(pool));
  router.use(createRinovyxFulfillmentRouter(pool, orderReadCapability, orderFulfillmentCapability));
  router.use(createRinovyxCustomerRouter(pool));
  router.use(createRinovyxFollowUpRouter(pool));
  router.use(createRinovyxOrderRouter(
    pool, orderReadCapability, orderDraftCapability, orderInventoryCapability,
    orderStateTransitionCapability
  ));
  router.use(createRinovyxOrderCaseRouter(pool));
  router.use(createRinovyxSellerReviewRouter(pool));
  router.use(createRinovyxMarketingRouter());
  router.use(createRinovyxMarketingAgentRouter(pool, marketingAgentCapability, rinaConversationCapability));
  router.use(createRinovyxCommissionRouter(pool));
  router.use(createRinovyxSellerTermsRouter(pool, phoneOtpOptions?.provider && phoneOtpOptions.secrets ? phoneOtpOptions.secrets : undefined));
  if (phoneOtpOptions) router.use(createRinovyxPhoneOtpRouter(pool, phoneOtpOptions));
  return router;
}
