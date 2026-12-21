import type { RequestHandler } from "express";
import { AuthenticationError, createWebSessionAuthenticatedPrincipal, type AuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { validateBffCsrf } from "./csrf.js";
import { applyBffSecurityHeaders } from "./bff-server.js";
import { readSessionCookie } from "./session-cookie.js";
import type { PostgresWebSessionStore } from "./session-store.js";

export interface WebSessionAuthMiddlewareOptions {
  readonly sessions: PostgresWebSessionStore;
  readonly audience: string;
  readonly expectedOrigin: string;
  readonly now?: () => Date;
}

const IDLE_TIMEOUT_MS = 30 * 60 * 1000;

export function createWebSessionAuthMiddleware(
  options: WebSessionAuthMiddlewareOptions
): RequestHandler {
  if (!options || typeof options.audience !== "string" ||
      options.audience.trim().length < 1 || options.audience !== options.audience.trim() ||
      options.audience.length > 256 || /[\u0000-\u001f\u007f-\u009f]/u.test(options.audience)) {
    throw new TypeError("Invalid web-session authentication configuration.");
  }
  let origin: URL;
  try { origin = new URL(options.expectedOrigin); }
  catch { throw new TypeError("Invalid web-session authentication origin."); }
  if (origin.protocol !== "https:" || origin.origin !== options.expectedOrigin ||
      origin.pathname !== "/" || origin.search || origin.hash ||
      origin.username || origin.password) {
    throw new TypeError("Invalid web-session authentication origin.");
  }

  const now = options.now ?? (() => new Date());
  const reject = (request: Parameters<RequestHandler>[0], response: Parameters<RequestHandler>[1], status: number, error: string) => {
    if (!response.headersSent) response.status(status).json({ error });
    request.resume();
  };

  return (request, response, next): void => {
    applyBffSecurityHeaders(response);
    const sessionId = readSessionCookie(request.headers.cookie);
    if (!sessionId) {
      reject(request, response, 401, "unauthorized");
      return;
    }

    void (async () => {
      let principal: AuthenticatedPrincipal;
      try {
        const session = await options.sessions.findActive(sessionId);
        if (!session) {
          reject(request, response, 401, "unauthorized");
          return;
        }

        const currentTime = now();
        if (!(currentTime instanceof Date) || !Number.isFinite(currentTime.getTime())) {
          throw new Error("Invalid clock.");
        }
        if (!(session.idleExpiresAt instanceof Date) ||
            !(session.absoluteExpiresAt instanceof Date) ||
            !Number.isFinite(session.idleExpiresAt.getTime()) ||
            !Number.isFinite(session.absoluteExpiresAt.getTime()) ||
            session.idleExpiresAt.getTime() <= currentTime.getTime() ||
            session.absoluteExpiresAt.getTime() <= currentTime.getTime()) {
          reject(request, response, 401, "unauthorized");
          return;
        }

        const csrf = validateBffCsrf(request, session, options.expectedOrigin);
        if (!csrf.ok) {
          reject(request, response, 403, "csrf_rejected");
          return;
        }

        const idleExpiresAt = new Date(currentTime.getTime() + IDLE_TIMEOUT_MS);
        if (!await options.sessions.touch(sessionId, idleExpiresAt)) {
          reject(request, response, 401, "unauthorized");
          return;
        }

        principal = createWebSessionAuthenticatedPrincipal(
          session, options.audience, currentTime,
          new Date(Math.min(idleExpiresAt.getTime(), session.absoluteExpiresAt.getTime()))
        );
      } catch (error) {
        reject(request, response, error instanceof AuthenticationError ? 401 : 503,
          error instanceof AuthenticationError ? "unauthorized" : "authentication_unavailable");
        return;
      }

      response.locals.authenticatedPrincipal = principal;
      next();
    })();
  };
}


/**
 * Protects the seller workspace document and its static assets with the same
 * revocable PostgreSQL-backed OIDC session used by the authenticated API.
 * This replaces the legacy private-demo password gate only in the composed
 * OIDC application; the API still enforces its independent session + CSRF gate.
 */
export function createWebSessionPageAuthMiddleware(input: {
  readonly sessions: PostgresWebSessionStore;
  readonly now?: () => Date;
}): RequestHandler {
  const now = input.now ?? (() => new Date());

  return (request, response, next): void => {
    response.setHeader("Cache-Control", "no-store");
    const sessionId = readSessionCookie(request.headers.cookie);
    if (!sessionId) {
      response.redirect(302, "/auth/login");
      request.resume();
      return;
    }

    void (async () => {
      try {
        const session = await input.sessions.findActive(sessionId);
        const currentTime = now();
        if (!session ||
            !(currentTime instanceof Date) || !Number.isFinite(currentTime.getTime()) ||
            !(session.idleExpiresAt instanceof Date) ||
            !(session.absoluteExpiresAt instanceof Date) ||
            !Number.isFinite(session.idleExpiresAt.getTime()) ||
            !Number.isFinite(session.absoluteExpiresAt.getTime()) ||
            session.idleExpiresAt.getTime() <= currentTime.getTime() ||
            session.absoluteExpiresAt.getTime() <= currentTime.getTime()) {
          response.redirect(302, "/auth/login");
          request.resume();
          return;
        }
        next();
      } catch {
        if (!response.headersSent) {
          response.status(503).type("text/plain").send("Authentication temporarily unavailable.");
        }
        request.resume();
      }
    })();
  };
}
