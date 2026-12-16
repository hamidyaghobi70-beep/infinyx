import type { Express, Router } from "express";
import type { Pool } from "pg";
import { createApiApp } from "./app.js";
import { createSecurityBffMiddleware } from "../web/security-bff.js";
import { createWebSessionAuthMiddleware } from "../web/session-auth.js";
import { PostgresWebSessionStore } from "../web/session-store.js";
import type { OidcBffConfiguration } from "../web/oidc-bff.js";
import type { SessionRefreshObserver } from "../web/session-refresh-observer.js";
import { PostgresRateLimitStore } from "../persistence/postgres-rate-limit-store.js";

export interface AuthenticatedApiAppOptions {
  /** The host owns the pool lifecycle and database credentials. */
  readonly pool: Pool;
  readonly oidc: OidcBffConfiguration;
  readonly sessionEncryptionKey: Buffer;
  readonly transactionEncryptionKey: Buffer;
  /** Shared 32-byte HMAC key; every app instance must use the same value. */
  readonly rateLimitHashKey: Buffer;
  /** API resource audience; intentionally distinct from the OIDC web client ID. */
  readonly apiAudience: string;
  readonly router: Router;
  readonly publicRouter?: Router;
  /** Explicit opt-in; omitted by default so external API routes are not exposed accidentally. */
  readonly agenticPublicApi?: {
    readonly middleware: Router;
    readonly router: Router;
  };
  readonly now?: () => Date;
  readonly refreshObserver?: SessionRefreshObserver;
  /** Bounded dependency probe used by the unauthenticated readiness endpoint. */
  readonly readinessCheck?: () => Promise<void>;
}

/**
 * Composes the real OIDC BFF and PostgreSQL-backed session authentication
 * into an API app. This factory does not listen, create infrastructure,
 * load secrets, or take ownership of the caller's pool/server lifecycle.
 */
export async function createAuthenticatedApiApp(
  options: AuthenticatedApiAppOptions
): Promise<Express> {
  if (!options || typeof options.apiAudience !== "string" ||
      options.apiAudience.trim().length < 1 || options.apiAudience !== options.apiAudience.trim() ||
      options.apiAudience.length > 256 || /[\u0000-\u001f\u007f-\u009f]/u.test(options.apiAudience)) {
    throw new TypeError("Invalid API audience configuration.");
  }
  if (!options.router || typeof options.router !== "function") {
    throw new TypeError("An authenticated API router is required.");
  }

  const rateLimitStore = new PostgresRateLimitStore(options.pool, options.rateLimitHashKey);
  const securityBff = await createSecurityBffMiddleware({
    pool: options.pool,
    configuration: options.oidc,
    sessionEncryptionKey: options.sessionEncryptionKey,
    transactionEncryptionKey: options.transactionEncryptionKey,
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.refreshObserver === undefined ? {} : { refreshObserver: options.refreshObserver })
  });
  const sessions = new PostgresWebSessionStore(
    options.pool,
    options.sessionEncryptionKey,
    options.now
  );
  const sessionAuth = createWebSessionAuthMiddleware({
    sessions,
    audience: options.apiAudience,
    expectedOrigin: options.oidc.publicOrigin,
    ...(options.now === undefined ? {} : { now: options.now })
  });

  return createApiApp({
    rateLimitStore,
    securityBff,
    ...(options.readinessCheck ? { readinessCheck: options.readinessCheck } : {}),
    ...(options.publicRouter ? { publicRouter: options.publicRouter } : {}),
    ...(options.agenticPublicApi ? { agenticPublicApi: options.agenticPublicApi } : {}),
    authenticatedApi: {
      middleware: sessionAuth,
      router: options.router
    }
  });
}
