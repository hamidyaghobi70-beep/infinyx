import { Router, type Request, type Response } from "express";
import { ipKeyGenerator, rateLimit, type Store } from "express-rate-limit";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { resolveRinovyxCharacterId } from "../core/rinovyx-character-contract.js";
import { respondLocally } from "../core/rinovyx-companion/local-responder.js";

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/u;

interface CompanionTurnInput {
  readonly characterId: "ario" | "rina";
  readonly canonicalCharacterId: "hamid" | "rina";
  readonly message: string;
}

function readTurnBody(request: Request): CompanionTurnInput | null {
  const body: unknown = request.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const input = body as Record<string, unknown>;
  const canonicalCharacterId = resolveRinovyxCharacterId(input.characterId);
  if (Object.keys(input).some(key => key !== "characterId" && key !== "message") ||
      (canonicalCharacterId !== "hamid" && canonicalCharacterId !== "rina") ||
      typeof input.message !== "string" || input.message.trim().length < 1 ||
      input.message.length > 4000 || CONTROL_CHARACTERS.test(input.message)) {
    return null;
  }
  return {
    characterId: canonicalCharacterId === "hamid" ? "ario" : "rina",
    canonicalCharacterId,
    message: input.message
  };
}

/**
 * Deferred V2 companion endpoint. It is intentionally not mounted in the V1 runtime.
 * It deliberately has no database, memory, model-provider, or outbound-network dependency.
 * The parent authenticated API must mount this router behind session authentication and CSRF.
 * Legacy "ario" requests are accepted as an alias; responses use canonical "hamid".
 */
export function createRinovyxCompanionRouter(rateLimitStore?: Store): Router {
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

    const result = respondLocally({
      characterId: input.characterId,
      message: input.message
    });
    response.status(200).json({
      characterId: input.canonicalCharacterId,
      legacyCharacterId: input.canonicalCharacterId === "hamid" ? "ario" : null,
      characterName: input.canonicalCharacterId === "hamid" ? "حمید" : "رینا",
      intent: result.intent,
      matched: result.matched,
      reply: input.canonicalCharacterId === "hamid"
        ? result.reply.replaceAll("آریو", "حمید")
        : result.reply,
      engine: result.engine
    });
  });

  return router;
}
