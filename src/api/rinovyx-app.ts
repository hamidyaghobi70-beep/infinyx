import { Router, type Express } from "express";
import { PostgresRateLimitStore } from "../persistence/postgres-rate-limit-store.js";
import type { AuthenticatedApiAppOptions } from "./authenticated-app.js";
import { createAuthenticatedApiApp } from "./authenticated-app.js";
import { createRinovyxAuthenticatedApiRouter } from "./rinovyx-authenticated-router.js";
import { createRinovyxPublicStorefrontRouter } from "./rinovyx-public-storefront-router.js";
import { createRinovyxBuyerOrderCaseRouter } from "./rinovyx-buyer-order-case-router.js";
import { createRinovyxBuyerConversationRouter } from "./rinovyx-buyer-conversation-router.js";
import { PostgresRateLimitStore } from "../persistence/postgres-rate-limit-store.js";
import { rinovyxBuyerConversationWidgetMiddleware } from "./rinovyx-buyer-conversation-widget-middleware.js";

export type RinovyxAuthenticatedApiAppOptions = Omit<AuthenticatedApiAppOptions, "router">;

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
    companionRateLimitStore
  );
  const publicRouter = Router();
  publicRouter.use(rinovyxBuyerConversationWidgetMiddleware);
  publicRouter.use(createRinovyxPublicStorefrontRouter(options.pool));
  publicRouter.use(createRinovyxBuyerOrderCaseRouter(options.pool));
  if (process.env.RINOVYX_BUYER_CONVERSATION_ENABLED === "true") {
    publicRouter.use(createRinovyxBuyerConversationRouter(options.pool, {
      createRateLimitStore: new PostgresRateLimitStore(options.pool, options.rateLimitHashKey, "rinovyx-buyer-create"),
      messageRateLimitStore: new PostgresRateLimitStore(options.pool, options.rateLimitHashKey, "rinovyx-buyer-message")
    }));
  }
  return createAuthenticatedApiApp({ ...options, router, publicRouter });
}
