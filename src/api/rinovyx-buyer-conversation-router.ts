import { Router, type Request, type Response } from "express";
import { rateLimit, type Store } from "express-rate-limit";
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import {
  RinovyxMarketingBuyerConversation,
} from "../core/rinovyx-marketing-buyer-conversation.js";
import type { RinovyxMarketingProductContext } from "../core/rinovyx-marketing-agent.js";
import { resolveRinovyxStorefrontSlug } from "../core/rinovyx-storefront-host.js";
import {
  RINOVYX_BUYER_SESSION_COOKIE,
  buildRinovyxBuyerSessionCookie,
  clearRinovyxBuyerSessionCookie,
  digestRinovyxBuyerSessionToken,
  issueRinovyxBuyerSession
} from "../security/rinovyx-buyer-conversation-session.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const MAX_BUYER_MESSAGE = 2_000;

interface CreatedSessionRow {
  readonly session_id: string;
  readonly character_key: "hamid" | "hana";
  readonly expires_at: Date | string;
  readonly store_name: string;
  readonly product_name: string;
}
interface BuyerContextRow {
  readonly character_key: "hamid" | "hana";
  readonly store_name: string;
  readonly product_name: string;
  readonly product_description: string | null;
  readonly product_category: string | null;
  readonly price_minor_units: string;
  readonly currency_code: string | null;
}
interface BuyerMessageRow {
  readonly message_id: string;
  readonly sequence_number: number;
  readonly role: "buyer" | "assistant";
  readonly content: string;
  readonly created_at: Date | string;
}
interface BuyerConversationRouterOptions {
  readonly now?: () => Date;
  readonly createRateLimitStore?: Store;
  readonly messageRateLimitStore?: Store;
}

function exactObject(value: unknown, allowed: readonly string[]): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.keys(value).every(key => allowed.includes(key));
}
function getCookieToken(request: Request): string | null {
  const header = request.headers.cookie;
  if (typeof header !== "string" || header.length > 4_096) return null;
  const matches = header.split(";").map(part => part.trim())
    .filter(part => part.startsWith(RINOVYX_BUYER_SESSION_COOKIE + "="));
  if (matches.length !== 1) return null;
  const token = matches[0]!.slice(RINOVYX_BUYER_SESSION_COOKIE.length + 1);
  return digestRinovyxBuyerSessionToken(token) ? token : null;
}
function setPrivateHeaders(response: Response): void {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("Pragma", "no-cache");
  response.setHeader("Referrer-Policy", "no-referrer");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Vary", "Host, Cookie");
}
function sameOriginWrite(request: Request): boolean {
  const origin = request.get("origin");
  const host = request.get("host");
  if (!origin || !host) return false;
  try {
    const parsed = new URL(origin);
    return parsed.protocol === "https:" && parsed.host.toLowerCase() === host.toLowerCase();
  } catch { return false; }
}
function databaseStatus(error: unknown): number {
  const code = error && typeof error === "object" && "code" in error
    ? String((error as { code?: unknown }).code ?? "") : "";
  if (code === "P0002") return 404;
  if (code === "55P03") return 409;
  if (code === "P0001" || code === "54000") return 429;
  if (code === "22023") return 400;
  return 503;
}
function mapContext(row: BuyerContextRow): RinovyxMarketingProductContext {
  return {
    storeName: row.store_name,
    businessDescription: null,
    websiteUrl: null,
    productName: row.product_name,
    productDescription: row.product_description,
    productCategory: row.product_category,
    priceMinorUnits: row.price_minor_units,
    currencyCode: row.currency_code,
    channel: "website",
    // Legacy internal identifiers are retained only at the core compatibility boundary.
    character: row.character_key === "hamid" ? "ario" : "rina"
  };
}

/** Public anonymous buyer conversation endpoints; mount only on the public router. */
export function createRinovyxBuyerConversationRouter(
  pool: Pool,
  options: BuyerConversationRouterOptions = {}
): Router {
  if (!pool || typeof pool.query !== "function") throw new TypeError("A PostgreSQL pool is required.");
  const router = Router();
  const conversation = new RinovyxMarketingBuyerConversation();
  const now = options.now ?? (() => new Date());
  const createLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false,
    ...(options.createRateLimitStore ? { store: options.createRateLimitStore } : {}),
    handler: (_request, response) => response.status(429).json({ error: "buyer_conversation_rate_limited" })
  });
  const messageIpLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false,
    ...(options.messageRateLimitStore ? { store: options.messageRateLimitStore } : {}),
    handler: (_request, response) => response.status(429).json({ error: "buyer_conversation_rate_limited" })
  });

  router.get("/rinovyx-buyer-conversation.js", (_request: Request, response: Response): void => {
    setPrivateHeaders(response);
    response.type("application/javascript");
    response.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'");
    response.sendFile("public/rinovyx-buyer-conversation.js", { root: process.cwd() });
  });

  router.post("/api/public/storefront/marketing-sessions", createLimiter, (request: Request, response: Response): void => {
    setPrivateHeaders(response);
    if (!sameOriginWrite(request)) {
      response.status(403).json({ error: "buyer_conversation_origin_rejected" }); return;
    }
    const body = request.body as unknown;
    if (!exactObject(body, ["productId", "character"]) ||
        typeof body.productId !== "string" || !UUID.test(body.productId) ||
        (body.character !== undefined && body.character !== "hamid" && body.character !== "hana")) {
      response.status(400).json({ error: "invalid_buyer_conversation_session" }); return;
    }
    const slug = resolveRinovyxStorefrontSlug(request.get("host"), process.env.RINOVYX_BASE_DOMAIN);
    if (!slug) { response.status(404).json({ error: "storefront_not_found" }); return; }

    const issued = issueRinovyxBuyerSession(now());
    const sessionId = randomUUID();
    const digest = Buffer.from(issued.tokenDigest, "hex");
    void pool.query<CreatedSessionRow>(
      `SELECT * FROM public.rinovyx_create_buyer_conversation_session(
        $1::text, $2::uuid, $3::uuid, $4::bytea, $5::text
      )`,
      [slug, body.productId, sessionId, digest, body.character ?? "hana"]
    ).then(result => {
      const row = result.rows[0];
      if (!row) { response.status(404).json({ error: "public_product_unavailable" }); return; }
      response.setHeader("Set-Cookie", buildRinovyxBuyerSessionCookie(issued.token));
      response.status(201).json({
        sessionId: row.session_id,
        character: row.character_key,
        expiresAt: new Date(row.expires_at).toISOString(),
        storeName: row.store_name,
        productName: row.product_name
      });
    }).catch(error => {
      const status = databaseStatus(error);
      response.status(status).json({ error: status === 404 ? "public_product_unavailable" : "buyer_conversation_unavailable" });
    });
  });

  router.post("/api/public/storefront/marketing-sessions/:sessionId/messages", messageIpLimiter,
    (request: Request, response: Response): void => {
      setPrivateHeaders(response);
      if (!sameOriginWrite(request)) {
        response.status(403).json({ error: "buyer_conversation_origin_rejected" }); return;
      }
      const sessionId = request.params.sessionId;
      const body = request.body as unknown;
      if (typeof sessionId !== "string" || !UUID.test(sessionId) ||
          !exactObject(body, ["message"]) || typeof body.message !== "string" ||
          body.message.trim().length < 1 || body.message.length > MAX_BUYER_MESSAGE) {
        response.status(400).json({ error: "invalid_buyer_conversation_message" }); return;
      }
      const buyerMessage = body.message;
      const token = getCookieToken(request);
      const digest = token ? digestRinovyxBuyerSessionToken(token) : null;
      if (!digest) { response.status(404).json({ error: "buyer_conversation_not_found" }); return; }
      const tokenDigest = Buffer.from(digest, "hex");
      const turnId = randomUUID();

      void pool.query<BuyerContextRow>(
        `SELECT * FROM public.rinovyx_get_buyer_conversation_context($1::uuid, $2::bytea)`,
        [sessionId, tokenDigest]
      ).then(async contextResult => {
        const contextRow = contextResult.rows[0];
        if (!contextRow) { response.status(404).json({ error: "buyer_conversation_not_found" }); return; }
        await pool.query(
          `SELECT * FROM public.rinovyx_append_buyer_conversation_message(
            $1::uuid, $2::bytea, $3::uuid, $4::uuid, 'buyer', $5::text
          )`,
          [sessionId, tokenDigest, randomUUID(), turnId, buyerMessage]
        );
        const historyResult = await pool.query<BuyerMessageRow>(
          `SELECT * FROM public.rinovyx_read_buyer_conversation_messages($1::uuid, $2::bytea)`,
          [sessionId, tokenDigest]
        );
        const historyRows = historyResult.rows;
        const latestSequence = historyRows.at(-1)?.sequence_number;
        const recentHistory = historyRows
          .filter(row => row.sequence_number !== latestSequence)
          .slice(-10)
          .map(row => ({
            role: row.role === "buyer" ? "user" as const : "assistant" as const,
            content: row.content
          }));
        const result = await conversation.respond({
          context: mapContext(contextRow),
          customerMessage: buyerMessage,
          recentHistory,
          isFirstTurn: historyRows.length <= 1
        });
        await pool.query(
          `SELECT * FROM public.rinovyx_append_buyer_conversation_message(
            $1::uuid, $2::bytea, $3::uuid, $4::uuid, 'assistant', $5::text
          )`,
          [sessionId, tokenDigest, randomUUID(), turnId, result.reply]
        );
        response.status(200).json({
          sessionId, character: contextRow.character_key,
          reply: result.reply, mode: result.mode, status: result.status
        });
      }).catch(error => {
        const status = databaseStatus(error);
        response.status(status).json({
          error: status === 404 ? "buyer_conversation_not_found" :
            status === 409 ? "buyer_conversation_turn_in_progress" :
            status === 429 ? "buyer_conversation_rate_limited" :
            "buyer_conversation_unavailable"
        });
      });
    });

  router.get("/api/public/storefront/marketing-sessions/:sessionId/messages",
    (request: Request, response: Response): void => {
      setPrivateHeaders(response);
      const sessionId = request.params.sessionId;
      if (typeof sessionId !== "string" || !UUID.test(sessionId)) {
        response.status(404).json({ error: "buyer_conversation_not_found" }); return;
      }
      const token = getCookieToken(request);
      const digest = token ? digestRinovyxBuyerSessionToken(token) : null;
      if (!digest) { response.status(404).json({ error: "buyer_conversation_not_found" }); return; }
      const tokenDigest = Buffer.from(digest, "hex");
      void pool.query<BuyerContextRow>(
        `SELECT * FROM public.rinovyx_get_buyer_conversation_context($1::uuid, $2::bytea)`,
        [sessionId, tokenDigest]
      ).then(async contextResult => {
        if (!contextResult.rows[0]) { response.status(404).json({ error: "buyer_conversation_not_found" }); return; }
        const result = await pool.query<BuyerMessageRow>(
          `SELECT * FROM public.rinovyx_read_buyer_conversation_messages($1::uuid, $2::bytea)`,
          [sessionId, tokenDigest]
        );
        response.status(200).json({
          sessionId,
          messages: result.rows.map(row => ({
            role: row.role, content: row.content, createdAt: new Date(row.created_at).toISOString()
          }))
        });
      }).catch(() => response.status(503).json({ error: "buyer_conversation_unavailable" }));
    });

  router.delete("/api/public/storefront/marketing-sessions/:sessionId",
    (request: Request, response: Response): void => {
      setPrivateHeaders(response);
      if (!sameOriginWrite(request)) {
        response.status(403).json({ error: "buyer_conversation_origin_rejected" }); return;
      }
      const sessionId = request.params.sessionId;
      const token = getCookieToken(request);
      const digest = token ? digestRinovyxBuyerSessionToken(token) : null;
      if (typeof sessionId !== "string" || !UUID.test(sessionId) || !digest) {
        response.status(404).json({ error: "buyer_conversation_not_found" }); return;
      }
      void pool.query<{ closed: boolean }>(
        "SELECT public.rinovyx_close_buyer_conversation_session($1::uuid, $2::bytea) AS closed",
        [sessionId, Buffer.from(digest, "hex")]
      ).then(result => {
        if (!result.rows[0]?.closed) { response.status(404).json({ error: "buyer_conversation_not_found" }); return; }
        response.setHeader("Set-Cookie", clearRinovyxBuyerSessionCookie());
        response.status(204).end();
      }).catch(() => response.status(503).json({ error: "buyer_conversation_unavailable" }));
    });

  return router;
}
