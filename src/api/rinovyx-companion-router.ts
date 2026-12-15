import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import { ipKeyGenerator, rateLimit, type Store } from "express-rate-limit";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import type { RinovyxCompanionConversation } from "../core/rinovyx-companion/conversation.js";
import type { RinovyxCompanionMessage } from "../core/rinovyx-companion/contracts.js";
import { respondLocally } from "../core/rinovyx-companion/local-responder.js";

const CHARACTER_IDS = new Set(["ario", "rina", "hana"]);
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/u;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

interface CompanionRouterOptions {
  readonly conversation?: RinovyxCompanionConversation;
}

interface TurnBody {
  readonly characterId: "ario" | "rina" | "hana";
  readonly message: string;
  readonly recentHistory: readonly RinovyxCompanionMessage[];
  readonly tenantId?: string;
  readonly requestId?: string;
}

function readTurnBody(request: Request): TurnBody | null {
  const body: unknown = request.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const input = body as Record<string, unknown>;
  if (Object.keys(input).some(key => !["characterId", "message", "recentHistory", "tenantId", "requestId"].includes(key)) ||
      typeof input.characterId !== "string" || !CHARACTER_IDS.has(input.characterId) ||
      typeof input.message !== "string" || input.message.trim().length < 1 ||
      input.message.length > 4000 || CONTROL_CHARACTERS.test(input.message)) {
    return null;
  }
  const history: RinovyxCompanionMessage[] = [];
  if (input.recentHistory !== undefined) {
    if (!Array.isArray(input.recentHistory) || input.recentHistory.length > 12) return null;
    for (const item of input.recentHistory) {
      if (!item || typeof item !== "object" || Array.isArray(item)) return null;
      const entry = item as Record<string, unknown>;
      if (Object.keys(entry).some(key => key !== "role" && key !== "content") ||
          (entry.role !== "user" && entry.role !== "assistant") ||
          typeof entry.content !== "string" || entry.content.trim().length < 1 ||
          entry.content.length > 1600 || CONTROL_CHARACTERS.test(entry.content)) return null;
      history.push({ role: entry.role, content: entry.content });
    }
  }
  if (input.tenantId !== undefined && (typeof input.tenantId !== "string" || input.tenantId.trim().length < 1 || input.tenantId.length > 256 || CONTROL_CHARACTERS.test(input.tenantId))) return null;
  if (input.requestId !== undefined && (typeof input.requestId !== "string" || !UUID_PATTERN.test(input.requestId))) return null;
  if (input.characterId === "hana" && (typeof input.tenantId !== "string" || typeof input.requestId !== "string")) return null;
  return { characterId: input.characterId as TurnBody["characterId"], message: input.message, recentHistory: history,
    ...(typeof input.tenantId === "string" ? { tenantId: input.tenantId } : {}),
    ...(typeof input.requestId === "string" ? { requestId: input.requestId } : {}) };
}

/**
 * Authenticated companion endpoint. Hana uses the injected model conversation only;
 * if no provider is composed, her endpoint is unavailable rather than pretending
 * that a local canned answer came from a language model.
 */
export function createRinovyxCompanionRouter(
  rateLimitStore?: Store,
  options: CompanionRouterOptions = {}
): Router {
  const router = Router();
  const turnLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    keyGenerator: request => {
      const principal = getAuthenticatedPrincipal(request);
      if (principal) return "user:" + principal.userId;
      return "ip:" + (request.ip ? ipKeyGenerator(request.ip) : "unknown");
    },
    standardHeaders: "draft-8",
    legacyHeaders: false,
    ...(rateLimitStore ? { store: rateLimitStore } : {}),
    handler: (_request, response) => {
      response.setHeader("Cache-Control", "no-store");
      response.status(429).json({ error: "companion_rate_limited" });
    }
  });

  router.post("/companion/turn", turnLimit, async (request: Request, response: Response): Promise<void> => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "no-referrer");

    const principal = getAuthenticatedPrincipal(request);
    if (!principal) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }

    const input = readTurnBody(request);
    if (!input) {
      response.status(400).json({ error: "invalid_companion_request" });
      return;
    }

    if (input.characterId === "hana") {
      if (!options.conversation) {
        response.status(503).json({ error: "companion_model_not_configured" });
        return;
      }
      const result = await options.conversation.respond({
        characterId: "hana",
        conversationId: randomUUID(),
        userId: principal.userId,
        principal,
        tenantId: input.tenantId!,
        requestId: input.requestId!,
        message: input.message,
        recentHistory: input.recentHistory
      });
      if (result.status !== "completed") {
        const statusCode = result.status === "budget_protected" ? 429 : result.status === "request_not_replayed" ? 409 : 503;
        response.status(statusCode).json({
          error: result.status === "budget_protected"
            ? "companion_budget_protected"
            : result.status === "request_not_replayed" ? "companion_request_not_replayed" : result.status === "usage_reconciliation_required" ? "companion_usage_reconciliation_required" : "companion_provider_unavailable",
          reply: result.reply
        });
        return;
      }
      response.status(200).json({
        characterId: result.characterId,
        characterName: result.characterName,
        reply: result.reply,
        engine: "language-model",
        modelTier: result.modelTier
      });
      return;
    }

    const result = respondLocally({
      characterId: input.characterId,
      message: input.message
    });
    response.status(200).json({
      characterId: result.characterId,
      characterName: result.characterName,
      intent: result.intent,
      matched: result.matched,
      reply: result.reply,
      engine: result.engine
    });
  });

  return router;
}
