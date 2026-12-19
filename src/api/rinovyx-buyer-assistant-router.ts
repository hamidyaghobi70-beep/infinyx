import { Router, type Request, type Response } from "express";
import { rateLimit, type Store } from "express-rate-limit";
import type { Pool } from "pg";
import {
  createRinovyxBuyerAssistant,
  type RinovyxBuyerAssistantHistoryMessage
} from "../core/rinovyx-buyer-assistant.js";
import type { RinovyxRinaLanguageProvider } from "../core/rinovyx-rina-conversation-runtime.js";

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u;

function isMarketplaceHost(request: Request): boolean {
  const domain = process.env.RINOVYX_BASE_DOMAIN;
  const host = request.get("host");
  return typeof domain === "string" && domain.length > 0 &&
    typeof host === "string" && host.toLowerCase().split(":")[0] === domain.toLowerCase();
}

function validHistory(value: unknown): value is RinovyxBuyerAssistantHistoryMessage[] {
  return Array.isArray(value) && value.length <= 8 && value.every(item =>
    !!item && typeof item === "object" && !Array.isArray(item) &&
    Object.keys(item).sort().join(",") === "content,role" &&
    (item.role === "user" || item.role === "assistant") &&
    typeof item.content === "string" && item.content.length <= 1_200 &&
    !CONTROL.test(item.content)
  );
}

/**
 * Anonymous buyer chat. The only data port is the public marketplace
 * catalogue function; no tenant, seller, order, or buyer identity is accepted.
 */
export function createRinovyxBuyerAssistantRouter(
  pool: Pool,
  provider?: RinovyxRinaLanguageProvider,
  sharedRateLimitStore?: Store
): Router {
  if (!pool || typeof pool.query !== "function") throw new TypeError("A PostgreSQL pool is required.");
  const router = Router();
  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 12,
    standardHeaders: true,
    legacyHeaders: false,
    ...(sharedRateLimitStore ? { store: sharedRateLimitStore } : {}),
    handler: (_request, response) => response.status(429).json({ error: "buyer_assistant_rate_limited" })
  });
  const assistant = provider ? createRinovyxBuyerAssistant(provider, async input => {
    const result = await pool.query<{ catalogue: Record<string, unknown> | null }>(
      "SELECT public.rinovyx_get_public_marketplace_catalogue($1, $2, $3, $4) AS catalogue",
      [input.query || null, input.category, 8, 0]
    );
    return result.rows[0]?.catalogue ?? { items: [], total: 0, categories: [], limit: 8, offset: 0 };
  }) : null;

  router.post("/api/public/marketplace/assistant", limiter, (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    if (!isMarketplaceHost(request)) {
      response.status(404).json({ error: "buyer_assistant_not_found" });
      return;
    }
    if (!assistant) {
      response.status(503).json({ error: "buyer_assistant_unavailable" });
      return;
    }
    const body: unknown = request.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      response.status(400).json({ error: "invalid_buyer_assistant_request" });
      return;
    }
    const input = body as Record<string, unknown>;
    if (Object.keys(input).some(key => key !== "message" && key !== "history") ||
        typeof input.message !== "string" || !input.message.trim() ||
        input.message.length > 1_200 || CONTROL.test(input.message) ||
        (input.history !== undefined && !validHistory(input.history))) {
      response.status(400).json({ error: "invalid_buyer_assistant_fields" });
      return;
    }
    void assistant.answer({
      message: input.message,
      ...(input.history === undefined ? {} : { history: input.history as RinovyxBuyerAssistantHistoryMessage[] })
    }).then(result => {
      response.status(200).json(result);
    }).catch(() => {
      // Request shape was validated above; provider, database and bounded
      // context failures are service failures, not client validation errors.
      response.status(503).json({ error: "buyer_assistant_temporarily_unavailable" });
    });
  });
  return router;
}
