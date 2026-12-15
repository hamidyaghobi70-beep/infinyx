import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import type { Pool } from "pg";
import {
  authenticateRinovyxAgenticApiKey,
  type RinovyxAgenticApiKeyScope
} from "../security/rinovyx-agentic-api-keys.js";

export interface RinovyxAgenticApiKeyCredential {
  readonly tenantId: string;
  readonly keyId: string;
  readonly scopes: readonly RinovyxAgenticApiKeyScope[];
}

declare global {
  namespace Express {
    interface Locals {
      rinovyxAgenticApiKey?: RinovyxAgenticApiKeyCredential;
    }
  }
}

function error(
  response: Parameters<RequestHandler>[1],
  status: number,
  code: string,
  message: string,
  retryable: boolean
): void {
  response.status(status).json({
    error: {
      code,
      message,
      request_id: randomUUID(),
      retryable,
      details: []
    }
  });
}

/**
 * Authenticates bearer API keys without creating a web session or user principal.
 * The Authorization value is never copied to response locals, logs, or errors.
 */
export function createRinovyxAgenticApiKeyAuthMiddleware(
  pool: Pool,
  now: () => Date = () => new Date()
): RequestHandler {
  if (!pool || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  return (request, response, next): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Vary", "Authorization");
    const authorization = request.get("authorization");
    const match = typeof authorization === "string"
      ? /^Bearer ([^\s]{1,128})$/iu.exec(authorization)
      : null;
    if (!match) {
      error(response, 401, "unauthorized", "کلید دسترسی معتبر ارائه نشده است.", false);
      request.resume();
      return;
    }

    void (async () => {
      try {
        const credential = await authenticateRinovyxAgenticApiKey({
          query: async <Row = Record<string, unknown>>(sql: string, values?: readonly unknown[]) => {
            const result = await pool.query(sql, values ? [...values] as any[] : []);
            return result.rows as Row[];
          }
        }, match[1], now());
        if (!credential) {
          error(response, 401, "unauthorized", "کلید دسترسی معتبر ارائه نشده است.", false);
          request.resume();
          return;
        }
        response.locals.rinovyxAgenticApiKey = credential;
        next();
      } catch {
        error(response, 503, "temporarily_unavailable", "احراز هویت موقتاً در دسترس نیست؛ بعداً دوباره تلاش کنید.", true);
        request.resume();
      }
    })();
  };
}

export function requireRinovyxAgenticApiKeyScope(
  scope: RinovyxAgenticApiKeyScope
): RequestHandler {
  return (_request, response, next): void => {
    const credential = response.locals.rinovyxAgenticApiKey;
    if (!credential || !credential.scopes.includes(scope)) {
      error(response, 403, "insufficient_scope", "این کلید دسترسی مجاز برای این عملیات را ندارد.", false);
      return;
    }
    next();
  };
}
