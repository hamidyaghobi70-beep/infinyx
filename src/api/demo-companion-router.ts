import { Router, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { respondLocally } from "../core/rinovyx-companion/local-responder.js";

const CHARACTER_IDS = new Set(["ario", "rina"]);
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/u;

function readTurnBody(request: Request): { characterId: "ario" | "rina"; message: string } | null {
  const body: unknown = request.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const input = body as Record<string, unknown>;
  if (Object.keys(input).some(key => key !== "characterId" && key !== "message") ||
      typeof input.characterId !== "string" || !CHARACTER_IDS.has(input.characterId) ||
      typeof input.message !== "string" || input.message.trim().length < 1 ||
      input.message.length > 4000 || CONTROL_CHARACTERS.test(input.message)) {
    return null;
  }
  return { characterId: input.characterId as "ario" | "rina", message: input.message };
}

/**
 * Local-only companion endpoint for the password-protected private demo.
 * The parent app must mount this router behind its demo-session middleware.
 * It has no model-provider, database, memory, or outbound-network dependency.
 */
export function createRinovyxDemoCompanionRouter(): Router {
  const router = Router();
  const turnLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_request, response) => {
      response.setHeader("Cache-Control", "no-store");
      response.status(429).json({ error: "demo_companion_rate_limited" });
    }
  });

  router.post("/demo/api/companion/turn", turnLimit, (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "no-referrer");

    const origin = request.get("origin");
    const expectedOrigin = request.protocol + "://" + request.get("host");
    if (!origin || origin !== expectedOrigin) {
      response.status(403).json({ error: "invalid_request_origin" });
      return;
    }

    const input = readTurnBody(request);
    if (!input) {
      response.status(400).json({ error: "invalid_demo_companion_request" });
      return;
    }

    const result = respondLocally(input);
    response.status(200).json({
      characterId: result.characterId,
      characterName: result.characterName,
      reply: result.reply,
      engine: result.engine
    });
  });

  return router;
}
