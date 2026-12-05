import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { RequestHandler } from "express";
import type { Pool } from "pg";
import { applyBffSecurityHeaders } from "./bff-server.js";
import {
  createOidcBffHandlers,
  discoverOidcClient,
  validateOidcBffConfiguration,
  type OidcBffConfiguration
} from "./oidc-bff.js";
import { PostgresOidcLoginTransactionStore } from "./oidc-login-transactions.js";
import { PostgresWebSessionStore } from "./session-store.js";
import {
  NOOP_SESSION_REFRESH_OBSERVER,
  type SessionRefreshObserver
} from "./session-refresh-observer.js";

function sendNotFound(response: ServerResponse): void {
  if (response.headersSent || response.writableEnded) return;
  response.statusCode = 404;
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.end(JSON.stringify({ error: "not_found" }));
}

function sendInternalError(response: ServerResponse): void {
  if (response.headersSent || response.writableEnded) return;
  response.statusCode = 500;
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.end(JSON.stringify({ error: "internal_error" }));
}

function failResponse(response: ServerResponse): void {
  if (response.writableEnded) return;
  if (response.headersSent) {
    response.destroy();
    return;
  }
  sendInternalError(response);
}

function sendBadRequest(response: ServerResponse): void {
  if (response.headersSent || response.writableEnded) return;
  response.statusCode = 400;
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.end(JSON.stringify({ error: "bad_request" }));
}

async function dispatch(
  request: IncomingMessage,
  response: ServerResponse,
  origin: string,
  handlers: ReturnType<typeof createOidcBffHandlers>
): Promise<void> {
  let url: URL;
  try {
    url = new URL(request.url ?? "/", origin);
  } catch {
    sendNotFound(response);
    request.resume();
    return;
  }
  if (url.origin !== origin) {
    sendNotFound(response);
    request.resume();
    return;
  }

  if (request.method === "GET" && url.pathname === "/auth/login") {
    await handlers.startLogin(request, response);
    return;
  }
  if (request.method === "GET" && url.pathname === "/auth/callback") {
    await handlers.handleCallback(request, response);
    return;
  }
  if (request.method === "GET" && url.pathname === "/auth/session") {
    await handlers.getSession(request, response);
    return;
  }
  if (request.method === "POST" && url.pathname === "/auth/logout") {
    if ((request.headers["content-length"] !== undefined &&
         request.headers["content-length"] !== "0") ||
        request.headers["transfer-encoding"] !== undefined) {
      sendBadRequest(response);
      request.resume();
      return;
    }
    await handlers.logout(request, response);
    return;
  }
  sendNotFound(response);
  request.resume();
}


function isBffPath(request: IncomingMessage, origin: string): boolean {
  try {
    const url = new URL(request.url ?? "/", origin);
    return url.origin === origin &&
      ["/auth/login", "/auth/callback", "/auth/session", "/auth/logout"].includes(url.pathname);
  } catch {
    return false;
  }
}

async function createHandlers(input: {
  readonly pool: Pool;
  readonly configuration: OidcBffConfiguration;
  readonly sessionEncryptionKey: Buffer;
  readonly transactionEncryptionKey: Buffer;
  readonly now?: () => Date;
  readonly refreshObserver?: SessionRefreshObserver;
}): Promise<ReturnType<typeof createOidcBffHandlers>> {
  validateOidcBffConfiguration(input.configuration);
  const client = await discoverOidcClient(input.configuration);
  const sessions = new PostgresWebSessionStore(
    input.pool,
    input.sessionEncryptionKey,
    input.now,
    input.refreshObserver ?? NOOP_SESSION_REFRESH_OBSERVER
  );
  const loginTransactions = new PostgresOidcLoginTransactionStore(
    input.pool,
    input.transactionEncryptionKey,
    input.now
  );
  return createOidcBffHandlers({
    configuration: input.configuration,
    client,
    database: input.pool,
    sessions,
    loginTransactions,
    ...(input.now === undefined ? {} : { now: input.now })
  });
}

/**
 * Creates an Express-compatible OIDC middleware without opening another listener.
 * Mount before body parsers. The host owns app, server, pool and shutdown lifecycle.
 */
export async function createSecurityBffMiddleware(input: {
  readonly pool: Pool;
  readonly configuration: OidcBffConfiguration;
  readonly sessionEncryptionKey: Buffer;
  readonly transactionEncryptionKey: Buffer;
  readonly now?: () => Date;
  readonly refreshObserver?: SessionRefreshObserver;
}): Promise<RequestHandler> {
  const handlers = await createHandlers(input);
  return (request, response, next): void => {
    if (!isBffPath(request, input.configuration.publicOrigin)) {
      next();
      return;
    }
    applyBffSecurityHeaders(response);
    void dispatch(request, response, input.configuration.publicOrigin, handlers)
      .catch(() => failResponse(response));
  };
}

/**
 * Assembles a private OIDC BFF server but does not listen on a network interface.
 * The caller owns the server lifecycle, pool lifecycle, secrets and bind address.
 */
export async function createSecurityBffServer(input: {
  readonly pool: Pool;
  readonly configuration: OidcBffConfiguration;
  readonly sessionEncryptionKey: Buffer;
  readonly transactionEncryptionKey: Buffer;
  readonly now?: () => Date;
  readonly refreshObserver?: SessionRefreshObserver;
}): Promise<Server> {
  const handlers = await createHandlers(input);
  return createServer((request, response) => {
    applyBffSecurityHeaders(response);
    void dispatch(request, response, input.configuration.publicOrigin, handlers)
      .catch(() => sendInternalError(response));
  });
}
