import { Router, type Express } from "express";
import { PostgresRateLimitStore } from "../persistence/postgres-rate-limit-store.js";
import type { RinovyxCompanionConversation } from "../core/rinovyx-companion/conversation.js";
import type { AuthenticatedApiAppOptions } from "./authenticated-app.js";
import { createAuthenticatedApiApp } from "./authenticated-app.js";
import { createRinovyxAuthenticatedApiRouter } from "./rinovyx-authenticated-router.js";
import { createRinovyxPublicStorefrontRouter } from "./rinovyx-public-storefront-router.js";
import { createRinovyxBuyerOrderCaseRouter } from "./rinovyx-buyer-order-case-router.js";
import { createRinovyxPublicAgenticApi } from "./rinovyx-public-agentic-api-router.js";
import { createRinovyxAgenticApiKeyManagementRouter } from "./rinovyx-agentic-api-key-management-router.js";

export type RinovyxAuthenticatedApiAppOptions = Omit<AuthenticatedApiAppOptions, "router" | "agenticPublicApi"> & {
  /** External bearer-key API remains off unless an operator explicitly opts in. */
  readonly publicAgenticApiEnabled?: boolean;
  /** Optional, explicitly composed server-side companion model. Never supplied by a browser. */
  readonly companionConversation?: RinovyxCompanionConversation;
};

export async function createRinovyxAuthenticatedApiApp(
  options: RinovyxAuthenticatedApiAppOptions
): Promise<Express> {
  const companionRateLimitStore = new PostgresRateLimitStore(options.pool, options.rateLimitHashKey, "rinovyx-companion");
  const router = createRinovyxAuthenticatedApiRouter(
    options.pool,
    options.oidc.platformFinanceMfaPolicy,
    companionRateLimitStore,
    options.companionConversation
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
