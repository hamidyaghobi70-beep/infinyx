import { timingSafeEqual } from "node:crypto";
import express, { Router, type Request, type RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { respondLocally } from "../core/rinovyx-companion/local-responder.js";

const turnSchema = z.object({
  characterId: z.enum(["ario", "rina"]),
  message: z.string().trim().min(1).max(4000)
    .refine(value => !Array.from(value).some(character => { const code = character.codePointAt(0) ?? 0; return (code < 32 && code !== 9 && code !== 10 && code !== 13) || (code >= 127 && code <= 159); }))
}).strict();

export interface RinovyxDemoCompanionRouterOptions {
  readonly authenticate: RequestHandler;
  readonly getCsrfToken: (request: Request) => string | undefined;
}

function hasSameOrigin(request: Request): boolean {
  const origin = request.get("origin");
  return typeof origin === "string" && origin === `${request.protocol}://${request.get("host")}`;
}

function matchesToken(suppliedValue: string | undefined, expectedValue: string | undefined): boolean {
  if (!suppliedValue || !expectedValue) return false;
  const supplied = Buffer.from(suppliedValue);
  const expected = Buffer.from(expectedValue);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

/** Password-session-only companion routes for the isolated synthetic demo. */
export function createRinovyxDemoCompanionRouter(options: RinovyxDemoCompanionRouterOptions): Router {
  const router = Router();
  const turnRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false
  });

  router.get("/auth/session", options.authenticate, (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    const csrfToken = options.getCsrfToken(request);
    if (!csrfToken) {
      response.status(401).json({ authenticated: false, error: "demo_session_invalid" });
      return;
    }
    response.status(200).json({ authenticated: true, csrfToken });
  });

  router.post(
    "/api/companion/turn",
    options.authenticate,
    turnRateLimit,
    express.json({ limit: "8kb", strict: true }),
    (request, response) => {
      response.setHeader("Cache-Control", "no-store");
      response.setHeader("X-Content-Type-Options", "nosniff");
      response.setHeader("Referrer-Policy", "no-referrer");
      if (!hasSameOrigin(request)) {
        response.status(403).json({ error: "invalid_origin" });
        return;
      }
      if (!matchesToken(request.get("x-infinyx-csrf"), options.getCsrfToken(request))) {
        response.status(403).json({ error: "csrf_failed" });
        return;
      }
      const parsed = turnSchema.safeParse(request.body);
      if (!parsed.success) {
        response.status(400).json({ error: "invalid_request" });
        return;
      }
      const result = respondLocally(parsed.data);
      response.status(200).json({
        characterId: result.characterId,
        characterName: result.characterName,
        intent: result.intent,
        reply: result.reply,
        engine: result.engine
      });
    }
  );

  return router;
}
