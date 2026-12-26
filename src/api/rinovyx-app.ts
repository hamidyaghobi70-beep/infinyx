import { Router, type Express } from "express";
import { PostgresRateLimitStore } from "../persistence/postgres-rate-limit-store.js";
import type { AuthenticatedApiAppOptions } from "./authenticated-app.js";
import { createAuthenticatedApiApp } from "./authenticated-app.js";
import { createRinovyxAuthenticatedApiRouter } from "./rinovyx-authenticated-router.js";
import { createRinovyxPublicStorefrontRouter } from "./rinovyx-public-storefront-router.js";
import { createRinovyxBuyerOrderCaseRouter } from "./rinovyx-buyer-order-case-router.js";
import { createRinovyxPublicReviewRouter } from "./rinovyx-review-router.js";
import { createRinovyxPublicAgenticApi } from "./rinovyx-public-agentic-api-router.js";
import { createRinovyxAgenticApiKeyManagementRouter } from "./rinovyx-agentic-api-key-management-router.js";
import type { RinovyxSellerStoreCapabilityPort } from "../core/rinovyx-seller-store-capability.js";
import type { RinovyxOrderReadCapabilityPort } from "../core/rinovyx-order-read-capability.js";
import type { RinovyxOrderDraftCapabilityPort } from "../core/rinovyx-order-draft-capability.js";
import type { RinovyxOrderFulfillmentCapabilityPort } from "../core/rinovyx-order-fulfillment-capability.js";
import type { RinovyxOrderInventoryCapabilityPort } from "../core/rinovyx-order-inventory-capability.js";
import type { RinovyxOrderStateTransitionCapabilityPort } from "../core/rinovyx-order-state-transition-capability.js";
import type { RinovyxMarketingAgentCapabilityPort } from "../core/rinovyx-marketing-agent-capability.js";
import type { RinovyxRinaConversationCapabilityPort } from "../core/rinovyx-rina-conversation-capability.js";
import type { RinovyxPhoneOtpSecrets, RinovyxSmsProvider } from "../core/rinovyx-phone-otp.js";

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
  /** Core-lifecycle-owned canonical order status state machine. */
  readonly orderStateTransitionCapability?: RinovyxOrderStateTransitionCapabilityPort;
  /** Core-lifecycle-owned Smart Marketing Agent execution capability. */
  readonly marketingAgentCapability?: RinovyxMarketingAgentCapabilityPort;
  /** Core-lifecycle-owned Rina multi-turn conversation capability. */
  readonly rinaConversationCapability?: RinovyxRinaConversationCapabilityPort;
  /** Optional provider-neutral SMS delivery port; omitted until a provider is configured. */
  readonly phoneOtpProvider?: RinovyxSmsProvider;
  /** Dedicated OTP HMAC keys; never reuse session or rate-limit keys. */
  readonly phoneOtpSecrets?: RinovyxPhoneOtpSecrets;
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
  const router = createRinovyxAuthenticatedApiRouter(
    options.pool,
    options.oidc.platformFinanceMfaPolicy,
    options.sellerStoreCapability,
    options.orderReadCapability,
    options.orderDraftCapability,
    options.orderFulfillmentCapability,
    options.orderInventoryCapability,
    options.marketingAgentCapability,
    options.orderStateTransitionCapability,
    options.rinaConversationCapability,
    {
      ...(options.phoneOtpProvider ? { provider: options.phoneOtpProvider } : {}),
      ...(options.phoneOtpSecrets ? { secrets: options.phoneOtpSecrets } : {}),
      rateLimitHashKey: options.rateLimitHashKey
    }
  );
  router.use(createRinovyxAgenticApiKeyManagementRouter(options.pool));
  const publicRouter = Router();
  publicRouter.use(createRinovyxPublicStorefrontRouter(options.pool, {
    rateLimitStoreFactory: namespace => new PostgresRateLimitStore(
      options.pool,
      options.rateLimitHashKey,
      `rinovyx-public-${namespace}`
    )
  }));
  publicRouter.use(createRinovyxBuyerOrderCaseRouter(options.pool));
  publicRouter.use(createRinovyxPublicReviewRouter(options.pool, {
    rateLimitStoreFactory: namespace => new PostgresRateLimitStore(
      options.pool, options.rateLimitHashKey, `rinovyx-public-${namespace}`
    )
  }));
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
