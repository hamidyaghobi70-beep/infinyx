import { Router } from "express";
import type { Pool } from "pg";
import { createRinovyxDashboardRouter } from "./rinovyx-dashboard-router.js";
import { createRinovyxStoreRouter } from "./rinovyx-store-router.js";
import { createRinovyxCustomerRouter } from "./rinovyx-customer-router.js";
import { createRinovyxFollowUpRouter } from "./rinovyx-follow-up-router.js";
import { createRinovyxOrderRouter } from "./rinovyx-order-router.js";
import { createRinovyxMarketingRouter } from "./rinovyx-marketing-router.js";

/**
 * One protected, tenant-scoped RINOVYX business router.
 * The caller must mount this router only inside createAuthenticatedApiApp.
 * This factory does not activate authentication, providers, listeners or jobs.
 */
export function createRinovyxProtectedRouter(pool: Pool): Router {
  const router = Router();
  router.use(createRinovyxDashboardRouter(pool));
  router.use(createRinovyxStoreRouter(pool));
  router.use(createRinovyxCustomerRouter(pool));
  router.use(createRinovyxFollowUpRouter(pool));
  router.use(createRinovyxOrderRouter(pool));
  router.use(createRinovyxMarketingRouter(pool));
  return router;
}
