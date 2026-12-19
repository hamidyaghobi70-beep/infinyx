import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";

interface AccountProfileRow {
  readonly account_type: "buyer" | "seller";
  readonly display_name: string;
  readonly email: string;
  readonly status: "active" | "pending_review" | "suspended";
  readonly created_at: Date | string;
}

/** Read-only self-service account endpoint; the principal comes only from the OIDC session. */
export function createRinovyxAccountRouter(pool: Pool): Router {
  if (!pool || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();
  router.get("/account/profile", (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Pragma", "no-cache");
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    void pool.query<AccountProfileRow>(
      `SELECT account_type, display_name, email, status, created_at
         FROM user_onboarding_profiles
        WHERE user_id = $1::uuid
        LIMIT 1`,
      [principal.userId]
    ).then(result => {
      const profile = result.rows[0];
      if (!profile) {
        response.status(404).json({ error: "account_profile_not_found" });
        return;
      }
      response.status(200).json({
        account: {
          type: profile.account_type,
          displayName: profile.display_name,
          email: profile.email,
          status: profile.status,
          createdAt: profile.created_at
        }
      });
    }).catch(() => response.status(503).json({ error: "account_profile_unavailable" }));
  });
  return router;
}
