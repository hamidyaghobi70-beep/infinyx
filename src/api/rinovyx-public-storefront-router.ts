import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { resolveRinovyxStorefrontSlug } from "../core/rinovyx-storefront-host.js";

interface PublicStorefrontRow {
  readonly storefront: Record<string, unknown> | null;
}

/**
 * Public read-only storefront lookup. The database function returns only
 * published, explicitly public profile fields and active product snapshots.
 * Host headers are parsed directly; forwarded-host headers are never trusted.
 */
export function createRinovyxPublicStorefrontRouter(pool: Pool): Router {
  if (!pool || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();

  router.get("/api/public/storefront", (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Vary", "Host");
    const baseDomain = process.env.RINOVYX_BASE_DOMAIN;
    const slug = resolveRinovyxStorefrontSlug(request.get("host"), baseDomain);
    if (!slug) {
      response.status(404).json({ error: "storefront_not_found" });
      return;
    }

    void pool.query<PublicStorefrontRow>(
      "SELECT public.rinovyx_get_public_storefront($1) AS storefront",
      [slug]
    ).then(result => {
      const storefront = result.rows[0]?.storefront ?? null;
      if (!storefront) {
        response.status(404).json({ error: "storefront_not_found" });
        return;
      }
      response.status(200).json({ storefront });
    }).catch(() => {
      response.status(503).json({ error: "storefront_unavailable" });
    });
  });


  router.post("/api/public/storefront/orders", (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    const slug = resolveRinovyxStorefrontSlug(
      request.get("host"),
      process.env.RINOVYX_BASE_DOMAIN
    );
    if (!slug) {
      response.status(404).json({ error: "storefront_not_found" });
      return;
    }
    const body: unknown = request.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      response.status(400).json({ error: "invalid_order_request" });
      return;
    }
    const value = body as Record<string, unknown>;
    const allowed = new Set(["name", "email", "phone", "notes", "items"]);
    const items = value.items;
    if (Object.keys(value).some(key => !allowed.has(key)) ||
        typeof value.name !== "string" || value.name.trim().length < 1 ||
        value.name.trim().length > 160 ||
        (value.email !== undefined && value.email !== null &&
          (typeof value.email !== "string" || value.email.trim().length < 3 || value.email.trim().length > 254)) ||
        (value.phone !== undefined && value.phone !== null &&
          (typeof value.phone !== "string" || value.phone.trim().length < 1 || value.phone.trim().length > 32)) ||
        (value.email == null && value.phone == null) ||
        (value.notes !== undefined && value.notes !== null &&
          (typeof value.notes !== "string" || value.notes.length > 1000)) ||
        !Array.isArray(items) || items.length < 1 || items.length > 50) {
      response.status(400).json({ error: "invalid_order_request" });
      return;
    }
    const seen = new Set<string>();
    for (const item of items) {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        response.status(400).json({ error: "invalid_order_items" });
        return;
      }
      const entry = item as Record<string, unknown>;
      if (Object.keys(entry).length !== 2 ||
          typeof entry.productId !== "string" ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(entry.productId) ||
          !Number.isSafeInteger(entry.quantity) || (entry.quantity as number) < 1 ||
          (entry.quantity as number) > 2147483647 || seen.has(entry.productId)) {
        response.status(400).json({ error: "invalid_order_items" });
        return;
      }
      seen.add(entry.productId);
    }

    void pool.query<{ order_id: string }>(
      "SELECT public.rinovyx_submit_public_storefront_order($1, $2, $3, $4, $5, $6::jsonb)::text AS order_id",
      [
        slug,
        value.name.trim(),
        typeof value.email === "string" ? value.email.trim() : null,
        typeof value.phone === "string" ? value.phone.trim() : null,
        typeof value.notes === "string" ? value.notes.trim() || null : null,
        JSON.stringify(items)
      ]
    ).then(result => {
      const orderId = result.rows[0]?.order_id;
      if (!orderId) {
        response.status(503).json({ error: "order_submission_unavailable" });
        return;
      }
      response.status(201).json({
        orderId,
        status: "submitted_for_seller_review",
        message: "درخواست سفارش ثبت شد؛ نهایی‌شدن سفارش به بررسی و تأیید فروشنده بستگی دارد."
      });
    }).catch(error => {
      const code = error && typeof error === "object" && "code" in error ? error.code : null;
      if (code === "P0002") {
        response.status(409).json({ error: "storefront_or_product_unavailable" });
        return;
      }
      if (code === "22023" || code === "22003" || code === "23514") {
        response.status(400).json({ error: "order_request_not_accepted" });
        return;
      }
      response.status(503).json({ error: "order_submission_unavailable" });
    });
  });

  return router;
}
