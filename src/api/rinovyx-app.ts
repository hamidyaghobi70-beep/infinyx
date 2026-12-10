import type { Express } from "express";
import type { AuthenticatedApiAppOptions } from "./authenticated-app.js";
import { createAuthenticatedApiApp } from "./authenticated-app.js";
import { createRinovyxAuthenticatedApiRouter } from "./rinovyx-authenticated-router.js";
import type { RinovyxMediaDependencies } from "../storage/rinovyx-media-dependencies.js";

export interface RinovyxAuthenticatedApiAppOptions extends Omit<AuthenticatedApiAppOptions, "router" | "media"> {
  /** Omit until a durable private volume and healthy malware scanner are configured. */
  readonly productMedia?: RinovyxMediaDependencies;
}

/**
 * One-step composition of the RINOVYX manual MVP API behind the OIDC BFF,
 * PostgreSQL session authentication and CSRF boundary.
 *
 * The caller still owns database pool lifecycle, secrets, listener lifecycle,
 * provider configuration and deployment. This factory never listens or applies
 * migrations.
 */
export async function createRinovyxAuthenticatedApiApp(
  options: RinovyxAuthenticatedApiAppOptions
): Promise<Express> {
  const router = createRinovyxAuthenticatedApiRouter(
    options.pool,
    options.oidc.platformFinanceMfaPolicy,
    options.productMedia
  );
  return createAuthenticatedApiApp({
    ...options,
    router,
    ...(options.productMedia === undefined ? {} : { media: options.productMedia })
  });
}
