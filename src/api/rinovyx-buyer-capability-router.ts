import { createHash } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool, PoolClient } from "pg";

const TOKEN = /^[A-Za-z0-9_-]{40,128}$/u;

/**
 * Public buyer capability API. A capability grants access to exactly one
 * checkout. It is never accepted in a query string and is never logged.
 */
export function createRinovyxBuyerCapabilityRouter(pool: Pool): Router {
  if (!pool || typeof pool.connect !== "function") throw new TypeError("A PostgreSQL pool is required.");
  const router = Router();

  router.get("/checkouts/status", (request: Request, response: Response): void => {
    response.set("Cache-Control", "no-store, private");
    const authorization = request.get("authorization");
    const match = typeof authorization === "string" ? /^Bearer ([A-Za-z0-9_-]{40,128})$/u.exec(authorization) : null;
    if (!match || !TOKEN.test(match[1]!)) {
      response.status(404).json({ error: "checkout_not_found" });
      return;
    }
    const tokenHash = createHash("sha256").update(match[1]!, "utf8").digest();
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
        if (!response.headersSent) {
          response.status(503).json({ error: "buyer_checkout_unavailable" });
        }
      } finally {
        client?.release();
      }
    })();
  });

  // Upload is deliberately unavailable until a private quarantine adapter and
  // trusted malware scanner are configured. Never accept bytes into app memory.
  router.post("/checkouts/receipt", (_request: Request, response: Response): void => {
    response.status(503).set("Cache-Control", "no-store, private").json({
      error: "receipt_upload_unavailable",
      message: "Private receipt storage and malware scanning are not configured."
    });
  });

  return router;
}
