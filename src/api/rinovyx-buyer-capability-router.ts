import { createHash } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool, PoolClient } from "pg";
import type { RinovyxMediaDependencies } from "../storage/rinovyx-media-dependencies.js";

const TOKEN = /^[A-Za-z0-9_-]{40,128}$/u;

function capabilityHash(request: Request): Buffer | null {
  const authorization = request.get("authorization");
  const match = typeof authorization === "string"
    ? /^Bearer ([A-Za-z0-9_-]{40,128})$/u.exec(authorization)
    : null;
  if (!match || !TOKEN.test(match[1]!)) return null;
  return createHash("sha256").update(match[1]!, "utf8").digest();
}

/**
 * Public buyer capability API. A capability grants access to exactly one
 * checkout. It is never accepted in a query string and is never logged.
 */
export function createRinovyxBuyerCapabilityRouter(
  pool: Pool,
  _media?: RinovyxMediaDependencies
): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();

  router.get("/checkouts/status", (request: Request, response: Response): void => {
    response.set("Cache-Control", "no-store, private");
    const tokenHash = capabilityHash(request);
    if (!tokenHash) {
      response.status(404).json({ error: "checkout_not_found" });
      return;
    }
    void (async () => {
      let client: PoolClient | undefined;
      try {
        client = await pool.connect();
        await client.query("BEGIN READ ONLY");
        await client.query("SELECT set_config('app.tenant_id', '', true)");
        await client.query("SELECT set_config('app.user_id', '', true)");
        const result = await client.query<{ checkout: Record<string, unknown> | null }>(
          "SELECT public.rinovyx_buyer_checkout_status($1::bytea) AS checkout",
          [tokenHash]
        );
        await client.query("COMMIT");
        const checkout = result.rows[0]?.checkout ?? null;
        if (!checkout) response.status(404).json({ error: "checkout_not_found" });
        else response.status(200).json({ checkout });
      } catch {
        if (client) {
          try { await client.query("ROLLBACK"); } catch { /* connection is discarded below */ }
        }
        if (!response.headersSent) response.status(503).json({ error: "buyer_checkout_unavailable" });
      } finally {
        client?.release();
      }
    })();
  });

  router.post("/checkouts/receipt", (request: Request, response: Response): void => {
    response.set("Cache-Control", "no-store, private");
    if (!capabilityHash(request)) {
      response.status(404).json({ error: "checkout_not_found" });
      return;
    }

    // Receipt upload is intentionally disabled until the API performs a
    // database-owned capability reservation and passes only its opaque ID
    // to a separately authenticated verifier. In particular, neither the
    // buyer bearer token nor its hash may cross the verifier boundary.
    response.status(503).json({ error: "receipt_capability_redesign_required" });
  });

  return router;
}
