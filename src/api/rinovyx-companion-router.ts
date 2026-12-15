import { Router, type Request, type Response } from "express";
import { rateLimit, type Store } from "express-rate-limit";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { respondLocally } from "../core/rinovyx-companion/local-responder.js";\nimport { normalizeRinovyxCompanionCharacterId, type RinovyxCompanionCharacterInput } from "../core/rinovyx-companion/character-profile.js";

const CHARACTER_IDS = new Set(["hamid", "hana", "ario", "rina"]);
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/u;

function readTurnBody(request: Request): { characterId: RinovyxCompanionCharacterInput; message: string } | null {
  const body: unknown = request.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const input = body as Record<string, unknown>;
  if (Object.keys(input).some(key => key !== "characterId" && key !== "message") ||
      typeof input.characterId !== "string" || !CHARACTER_IDS.has(input.characterId) ||
      typeof input.message !== "string" || input.message.trim().length < 1 ||
      input.message.length > 4000 || CONTROL_CHARACTERS.test(input.message)) {
    return null;
  }
  return { characterId: normalizeRinovyxCompanionCharacterId(input.characterId as RinovyxCompanionCharacterInput), message: input.message };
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
    keyGenerator: request => getAuthenticatedPrincipal(request)?.userId ?? request.ip ?? "unknown",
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
