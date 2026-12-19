import { Router, type Express } from "express";
import { PostgresRateLimitStore } from "../persistence/postgres-rate-limit-store.js";
import type { AuthenticatedApiAppOptions } from "./authenticated-app.js";
import { createAuthenticatedApiApp } from "./authenticated-app.js";
import { createRinovyxAuthenticatedApiRouter } from "./rinovyx-authenticated-router.js";
import { createRinovyxPublicStorefrontRouter } from "./rinovyx-public-storefront-router.js";
import { createRinovyxBuyerAssistantRouter } from "./rinovyx-buyer-assistant-router.js";
import type { RinovyxRinaLanguageProvider } from "../core/rinovyx-rina-conversation-runtime.js";
import { createRinovyxBuyerOrderCaseRouter } from "./rinovyx-buyer-order-case-router.js";
import { createRinovyxPublicAgenticApi } from "./rinovyx-public-agentic-api-router.js";
import { createRinovyxAgenticApiKeyManagementRouter } from "./rinovyx-agentic-api-key-management-router.js";
import type { RinovyxSellerStoreCapabilityPort } from "../core/rinovyx-seller-store-capability.js";
import type { RinovyxOrderReadCapabilityPort } from "../core/rinovyx-order-read-capability.js";
import type { RinovyxOrderDraftCapabilityPort } from "../core/rinovyx-order-draft-capability.js";
import type { RinovyxOrderFulfillmentCapabilityPort } from "../core/rinovyx-order-fulfillment-capability.js";
import type { RinovyxOrderInventoryCapabilityPort } from "../core/rinovyx-order-inventory-capability.js";
import type { RinovyxOrderPaymentReceiptCapabilityPort } from "../core/rinovyx-order-payment-receipt-capability.js";
import type { RinovyxOrderStateTransitionCapabilityPort } from "../core/rinovyx-order-state-transition-capability.js";
import type { RinovyxMarketingAgentCapabilityPort } from "../core/rinovyx-marketing-agent-capability.js";
import type { RinovyxMarketingAnalyticsCapabilityPort } from "../core/rinovyx-marketing-analytics-capability.js";
import type { RinovyxMarketingRecoveryCapabilityPort } from "../core/rinovyx-marketing-recovery-capability.js";
import type { RinovyxRinaConversationCapabilityPort } from "../core/rinovyx-rina-conversation-capability.js";

export type RinovyxAuthenticatedApiAppOptions = Omit<AuthenticatedApiAppOptions, "router" | "agenticPublicApi"> & {
  /** External bearer-key API remains off unless an operator explicitly opts in. */
  readonly publicAgenticApiEnabled?: boolean;
  /** Core-owned seller-store read port; existing route authorization remains authoritative. */
  readonly sellerStoreCapability?: RinovyxSellerStoreCapabilityPort;
  /** Core-owned order reads; route authorization and tenant transaction remain authoritative. */
  readonly orderReadCapability?: RinovyxOrderReadCapabilityPort;
  /** Core-owned draft order writes; host authorization and transaction remain authoritative. */
  readonly orderDraftCapability?: RinovyxOrderDraftCapabilityPort;
  /** Core-owned fulfillment transitions; route authorization and transaction remain authoritative. */
  readonly orderFulfillmentCapability?: RinovyxOrderFulfillmentCapabilityPort;
  /** Core-owned stock reservation; financial snapshot writes remain outside this capability. */
  readonly orderInventoryCapability?: RinovyxOrderInventoryCapabilityPort;
  /** Core-owned immutable seller payment-receipt attestation capability. */
  readonly orderPaymentReceiptCapability?: RinovyxOrderPaymentReceiptCapabilityPort;
  /** Core-lifecycle-owned canonical order status state machine. */
  readonly orderStateTransitionCapability?: RinovyxOrderStateTransitionCapabilityPort;
  /** Core-lifecycle-owned Smart Marketing Agent execution capability. */
  readonly marketingAgentCapability?: RinovyxMarketingAgentCapabilityPort;
  /** Core-lifecycle-owned deterministic marketing analytics capability. */
  readonly marketingAnalyticsCapability?: RinovyxMarketingAnalyticsCapabilityPort;
  /** Core-lifecycle-owned deterministic acquisition follow-up suggestion capability. */
  readonly marketingRecoveryCapability?: RinovyxMarketingRecoveryCapabilityPort;
  /** Core-lifecycle-owned Rina multi-turn conversation capability. */
  readonly rinaConversationCapability?: RinovyxRinaConversationCapabilityPort;
  /** Optional local-only provider shared by the anonymous public buyer assistant. */
  readonly buyerAssistantProvider?: RinovyxRinaLanguageProvider;
};

/**
 * One-step composition of the RINOVYX manual MVP API behind the OIDC BFF,
 * PostgreSQL session authentication and CSRF boundary.
 *
 * The caller still owns database pool lifecycle, secrets, listener lifecycle,
 * provider configuration and deployment. This factory never listens or applies
 * migrations.
 */
export async function createRinovyxAuthenticatedApiApp(
  options: RinovyxAuthenticatedApiAppOptions
): Promise<Express> {
  const companionRateLimitStore = new PostgresRateLimitStore(options.pool, options.rateLimitHashKey, "rinovyx-companion");
  const buyerAssistantRateLimitStore = new PostgresRateLimitStore(options.pool, options.rateLimitHashKey, "rinovyx-buyer-assistant");
  const router = createRinovyxAuthenticatedApiRouter(
    options.pool,
    options.oidc.platformFinanceMfaPolicy,
    companionRateLimitStore,
    options.sellerStoreCapability,
    options.orderReadCapability,
    options.orderDraftCapability,
    options.orderFulfillmentCapability,
    options.orderInventoryCapability,
    options.marketingAgentCapability,
    options.marketingAnalyticsCapability,
    options.marketingRecoveryCapability,
    options.orderPaymentReceiptCapability,
    options.orderStateTransitionCapability,
    options.rinaConversationCapability
  );
  router.use(createRinovyxAgenticApiKeyManagementRouter(options.pool));
  const publicRouter = Router();
  publicRouter.use(createRinovyxPublicStorefrontRouter(options.pool));
  publicRouter.use(createRinovyxBuyerAssistantRouter(options.pool, options.buyerAssistantProvider, buyerAssistantRateLimitStore));
  publicRouter.use(createRinovyxBuyerOrderCaseRouter(options.pool));
  const agenticPublicApi = options.publicAgenticApiEnabled === true
    ? createRinovyxPublicAgenticApi(options.pool, options.rateLimitHashKey)
    : undefined;
  return createAuthenticatedApiApp({
    ...options,
    router,
    publicRouter,
    ...(agenticPublicApi ? { agenticPublicApi } : {})
  });
}
