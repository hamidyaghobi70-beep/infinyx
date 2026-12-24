import { Router, type Request, type Response } from "express";
import type { Pool, PoolClient } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;

function fail(response: Response): void {
  response.status(503).json({ error: "buyer_saved_items_unavailable" });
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

function buyer(response: Response, request: Request): string | null {
  response.setHeader("Cache-Control", "private, no-store");
  response.setHeader("Pragma", "no-cache");
  const principal = getAuthenticatedPrincipal(request);
  if (!principal) {
    response.status(401).json({ error: "unauthorized" });
    return null;
  }
  return principal.userId;
}

function readLimit(request: Request, response: Response): number | null {
  const raw = request.query.limit;
  const limit = raw === undefined ? 50 : Number(raw);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    response.status(400).json({ error: "invalid_saved_item_limit" });
    return null;
  }
  return limit;
}

function parseProductId(value: unknown): string | null {
  return typeof value === "string" && UUID.test(value) ? value : null;
}

function parseTenantId(value: unknown): string | null {
  return typeof value === "string" && value.length >= 1 && value.length <= 128 &&
    value === value.trim() && !CONTROL.test(value) ? value : null;
}

async function callJson<T>(
  pool: Pool,
  userId: string,
  sql: string,
  params: readonly unknown[] = []
): Promise<T | null> {
  return withBuyerContext(pool, userId, async client => {
    const result = await client.query<{ result: T | null }>(sql, [...params]);
    return result.rows[0]?.result ?? null;
  });
}

/** Authenticated buyer-owned saved products and public storefront references. */
export function createRinovyxBuyerEngagementRouter(pool: Pool): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();

  router.get("/buyer/saved-items", (request: Request, response: Response): void => {
    const userId = buyer(response, request);
    if (!userId) return;
    const limit = readLimit(request, response);
    if (limit === null) return;
    void callJson<Record<string, unknown>>(
      pool, userId,
      "SELECT public.rinovyx_list_buyer_saved_items($1::integer) AS result",
      [limit]
    ).then(result => {
      if (!result || !Array.isArray(result.products) || !Array.isArray(result.sellers)) {
        fail(response);
        return;
      }
      response.status(200).json(result);
    }).catch(() => fail(response));
  });

  router.post("/buyer/saved-items/products/:productId", (request: Request, response: Response): void => {
    const userId = buyer(response, request);
    if (!userId) return;
    const productId = parseProductId(request.params.productId);
    if (!productId) {
      response.status(400).json({ error: "invalid_product_id" });
      return;
    }
    void callJson<{ kind?: string }>(
      pool, userId,
      "SELECT public.rinovyx_save_buyer_product($1::uuid) AS result",
      [productId]
    ).then(result => {
      if (result?.kind === "saved" || result?.kind === "already_saved") {
        response.status(200).json(result);
      } else if (result?.kind === "not_available") {
        response.status(404).json({ error: "public_product_not_available" });
      } else {
        fail(response);
      }
    }).catch(() => fail(response));
  });

  router.delete("/buyer/saved-items/products/:productId", (request: Request, response: Response): void => {
    const userId = buyer(response, request);
    if (!userId) return;
    const productId = parseProductId(request.params.productId);
    if (!productId) {
      response.status(400).json({ error: "invalid_product_id" });
      return;
    }
    void callJson<{ kind?: string }>(
      pool, userId,
      "SELECT public.rinovyx_unsave_buyer_product($1::uuid) AS result",
      [productId]
    ).then(result => {
      if (result?.kind === "removed" || result?.kind === "not_saved") response.status(200).json(result);
      else fail(response);
    }).catch(() => fail(response));
  });

  router.post("/buyer/saved-items/sellers/:tenantId", (request: Request, response: Response): void => {
    const userId = buyer(response, request);
    if (!userId) return;
    const tenantId = parseTenantId(request.params.tenantId);
    if (!tenantId || !/^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$/u.test(tenantId)) {
      response.status(400).json({ error: "invalid_storefront_slug" });
      return;
    }
    void callJson<{ kind?: string }>(
      pool, userId,
      "SELECT public.rinovyx_save_buyer_seller($1::text) AS result",
      [tenantId]
    ).then(result => {
      if (result?.kind === "saved" || result?.kind === "already_saved") {
        response.status(200).json(result);
      } else if (result?.kind === "not_available") {
        response.status(404).json({ error: "public_storefront_not_available" });
      } else {
        fail(response);
      }
    }).catch(() => fail(response));
  });

  router.delete("/buyer/saved-items/sellers/:tenantId", (request: Request, response: Response): void => {
    const userId = buyer(response, request);
    if (!userId) return;
    const tenantId = parseTenantId(request.params.tenantId);
    if (!tenantId) {
      response.status(400).json({ error: "invalid_seller_id" });
      return;
    }
    void callJson<{ kind?: string }>(
      pool, userId,
      "SELECT public.rinovyx_unsave_buyer_seller($1::text) AS result",
      [tenantId]
    ).then(result => {
      if (result?.kind === "removed" || result?.kind === "not_saved") response.status(200).json(result);
      else fail(response);
    }).catch(() => fail(response));
  });

  return router;
}
