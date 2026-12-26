import { Router, type Request, type Response } from "express";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";

/**
 * The former campaign workspace is intentionally deferred beyond V1.
 * Keep an authenticated 410 response so old clients fail clearly without
 * retaining unreachable campaign CRUD, SQL, and audit code in the V1 runtime.
 */
export function createRinovyxMarketingRouter(): Router {
  const router = Router();
  router.use("/marketing/campaigns", (request: Request, response: Response): void => {
    if (!getAuthenticatedPrincipal(request)) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    response.status(410).json({ error: "campaign_management_not_in_v1" });
  });
  return router;
}
