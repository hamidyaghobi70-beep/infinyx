import { Router, type Request, type Response } from "express";
import type { Pool, PoolClient } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";

interface WalletSummary {
  readonly currencyCode: "IRR";
  readonly currencyMinorUnitExponent: 0;
  readonly status: "active" | "frozen" | "closed";
  readonly totalGrantedMinorUnits: string;
  readonly totalRedeemedMinorUnits: string;
  readonly reservedMinorUnits: string;
  readonly availableMinorUnits: string;
  readonly walletVersion: number;
  readonly createdAt: string | Date;
}

function fail(response: Response): void {
  response.status(503).json({ error: "buyer_wallet_unavailable" });
}

async function withBuyerContext<T>(
  pool: Pool,
  userId: string,
  work: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  let open = false;
  let destroy = false;
  try {
    await client.query("BEGIN");
    open = true;
    await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    const result = await work(client);
    await client.query("COMMIT");
    open = false;
    return result;
  } catch (error) {
    if (open) {
      try { await client.query("ROLLBACK"); } catch { destroy = true; }
    }
    throw error;
  } finally {
    client.release(destroy);
  }
}

/**
 * Authenticated buyer-only wallet reads. The identity comes exclusively from
 * the verified web-session principal; clients cannot select another buyer.
 * Mutating wallet operations are intentionally not exposed until refund
 * remedy election and checkout capture are integrated.
 */
export function createRinovyxBuyerWalletRouter(pool: Pool): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();

  router.get("/buyer/wallet", (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Pragma", "no-cache");
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    void withBuyerContext(pool, principal.userId, async client => {
      const result = await client.query<{ wallet: WalletSummary | null }>(
        "SELECT public.rinovyx_get_buyer_wallet_summary() AS wallet"
      );
      const wallet = result.rows[0]?.wallet;
      if (!wallet || wallet.currencyCode !== "IRR" ||
          !/^\d+$/u.test(wallet.availableMinorUnits) ||
          !/^\d+$/u.test(wallet.totalGrantedMinorUnits) ||
          !/^\d+$/u.test(wallet.totalRedeemedMinorUnits) ||
          !/^\d+$/u.test(wallet.reservedMinorUnits) ||
          !["active", "frozen", "closed"].includes(wallet.status)) {
        throw new Error("Invalid persisted buyer wallet summary");
      }
      return wallet;
    }).then(wallet => {
      const availableRial = BigInt(wallet.availableMinorUnits);
      const tomanWhole = availableRial / 10n;
      const tomanRemainder = availableRial % 10n;
      const availableToman = tomanRemainder === 0n
        ? tomanWhole.toString()
        : `${tomanWhole.toString()}.${tomanRemainder.toString()}`;
      response.status(200).json({
        wallet: {
          ...wallet,
          displayCurrency: "TOMAN",
          availableToman
        }
      });
    }).catch(() => fail(response));
  });

  router.get("/buyer/wallet/entries", (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Pragma", "no-cache");
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const rawLimit = request.query.limit;
    const limit = rawLimit === undefined ? 50 : Number(rawLimit);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      response.status(400).json({ error: "invalid_wallet_history_limit" });
      return;
    }
    void withBuyerContext(pool, principal.userId, async client => {
      const result = await client.query<{ entries: readonly Record<string, unknown>[] | null }>(
        "SELECT public.rinovyx_list_buyer_wallet_entries($1::integer) AS entries",
        [limit]
      );
      const entries = result.rows[0]?.entries;
      if (!Array.isArray(entries)) throw new Error("Invalid persisted buyer wallet history");
      return entries;
    }).then(entries => response.status(200).json({ entries }))
      .catch(() => fail(response));
  });

  return router;
}
