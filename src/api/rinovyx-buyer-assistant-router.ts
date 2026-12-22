import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import type { Store } from "express-rate-limit";
import type { RinovyxRinaLanguageProvider } from "../core/rinovyx-rina-conversation-runtime.js";

/**
 * The buyer assistant is deliberately unavailable in RINOVYX V1.
 * Keep this route fail-closed so a stale client cannot activate V2 scope.
 */
export function createRinovyxBuyerAssistantRouter(
  pool: Pool,
  provider?: RinovyxRinaLanguageProvider,
  sharedRateLimitStore?: Store
): Router {
  if (!pool || typeof pool.query !== "function") throw new TypeError("A PostgreSQL pool is required.");
  void provider;
  void sharedRateLimitStore;
  const router = Router();
  router.post("/api/public/marketplace/assistant", (_request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.status(404).json({ error: "buyer_assistant_deferred_to_v2" });
  });
  return router;
}
