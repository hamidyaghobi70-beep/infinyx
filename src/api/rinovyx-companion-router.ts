import { Router, type Request, type Response } from "express";
import { ipKeyGenerator, rateLimit, type Store } from "express-rate-limit";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { respondLocally } from "../core/rinovyx-companion/local-responder.js";

const CHARACTER_IDS = new Set(["ario", "rina"]);
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/u;

function readTurnBody(request: Request): { characterId: "ario" | "rina"; message: string; recentHistory: { role: "user" | "assistant"; content: string }[] } | null {
  const body: unknown = request.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const input = body as Record<string, unknown>;
  if (Object.keys(input).some(key => !["characterId", "message", "recentHistory"].includes(key)) ||
      typeof input.characterId !== "string" || !CHARACTER_IDS.has(input.characterId) ||
      typeof input.message !== "string" || input.message.trim().length < 1 ||
      input.message.length > 4000 || CONTROL_CHARACTERS.test(input.message)) {
    return null;
  }
  const history = input.recentHistory === undefined ? [] : input.recentHistory;
  if (!Array.isArray(history) || history.length > 12 || history.some(item => !item || typeof item !== "object" || Array.isArray(item) ||
      !["user", "assistant"].includes((item as Record<string, unknown>).role as string) ||
      typeof (item as Record<string, unknown>).content !== "string" ||
      ((item as Record<string, unknown>).content as string).length > 2000 ||
      CONTROL_CHARACTERS.test((item as Record<string, unknown>).content as string))) return null;
  return { characterId: input.characterId as "ario" | "rina", message: input.message, recentHistory: history as { role: "user" | "assistant"; content: string }[] };
}

/**
 * Authenticated, local-only V1 companion endpoint.
 * It deliberately has no database, memory, model-provider, or outbound-network dependency.
 * The parent authenticated API must mount this router behind session authentication and CSRF.
 */
export function createRinovyxCompanionRouter(rateLimitStore?: Store): Router {
  const router = Router();
  const turnLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    // Key by the verified internal account ID so family members sharing one IP do not share a quota.
    // The parent /api middleware authenticates the request before this router is reached.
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

  router.post("/companion/turn", turnLimit, (request: Request, response: Response): void => {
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

    const result = respondLocally(input);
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
