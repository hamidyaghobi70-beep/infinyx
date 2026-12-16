import { Router, type Express } from "express";
import { PostgresRateLimitStore } from "../persistence/postgres-rate-limit-store.js";
import type { AuthenticatedApiAppOptions } from "./authenticated-app.js";
import { createAuthenticatedApiApp } from "./authenticated-app.js";
import { createRinovyxAuthenticatedApiRouter } from "./rinovyx-authenticated-router.js";
import { createRinovyxPublicStorefrontRouter } from "./rinovyx-public-storefront-router.js";
import { createRinovyxBuyerOrderCaseRouter } from "./rinovyx-buyer-order-case-router.js";
import { createRinovyxPublicAgenticApi } from "./rinovyx-public-agentic-api-router.js";
import { createRinovyxAgenticApiKeyManagementRouter } from "./rinovyx-agentic-api-key-management-router.js";
import type { RinovyxSellerStoreCapabilityPort } from "../core/rinovyx-seller-store-capability.js";

export type RinovyxAuthenticatedApiAppOptions = Omit<AuthenticatedApiAppOptions, "router" | "agenticPublicApi"> & {
  /** External bearer-key API remains off unless an operator explicitly opts in. */
  readonly publicAgenticApiEnabled?: boolean;
  /** Core-owned seller-store read port; existing route authorization remains authoritative. */
  readonly sellerStoreCapability?: RinovyxSellerStoreCapabilityPort;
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
  const router = createRinovyxAuthenticatedApiRouter(
    options.pool,
    options.oidc.platformFinanceMfaPolicy,
    companionRateLimitStore,
    options.sellerStoreCapability
  );
  router.use(createRinovyxAgenticApiKeyManagementRouter(options.pool));
  const publicRouter = Router();
  publicRouter.use(createRinovyxPublicStorefrontRouter(options.pool));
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
