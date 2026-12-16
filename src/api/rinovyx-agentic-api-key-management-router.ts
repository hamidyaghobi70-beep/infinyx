import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { AuthenticationError, getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import {
  createRinovyxAgenticApiKey,
  listRinovyxAgenticApiKeys,
  revokeRinovyxAgenticApiKey,
  rotateRinovyxAgenticApiKey,
  RINOVYX_AGENTIC_API_KEY_SCOPES,
  type RinovyxAgenticApiKeyInput,
  type RinovyxAgenticApiKeyScope
} from "../security/rinovyx-agentic-api-keys.js";
import {
  TenantAuthorizationError,
  TenantPersistenceError,
  type TenantTransaction
} from "../persistence/tenant-transaction.js";
import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import { withTenantTransaction } from "../persistence/tenant-transaction.js";

const KEY_ID = /^[a-f0-9]{24}$/u;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function exactKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(value).every(key => allowed.includes(key));
}
function parseKeyInput(value: unknown): RinovyxAgenticApiKeyInput | null {
  if (!isRecord(value) || !exactKeys(value, ["label", "scopes", "expiresInDays"]) ||
      typeof value.label !== "string" || value.label.trim() !== value.label ||
      value.label.length < 1 || value.label.length > 80 ||
      /[\u0000-\u001f\u007f-\u009f]/u.test(value.label) ||
      !Array.isArray(value.scopes) || value.scopes.length < 1 || value.scopes.length > 2 ||
      !value.scopes.every(scope => typeof scope === "string" &&
        (RINOVYX_AGENTIC_API_KEY_SCOPES as readonly string[]).includes(scope)) ||
      new Set(value.scopes).size !== value.scopes.length ||
      !Number.isInteger(value.expiresInDays) || Number(value.expiresInDays) < 1 ||
      Number(value.expiresInDays) > 365) return null;
  return Object.freeze({
    label: value.label,
    scopes: Object.freeze([...value.scopes] as RinovyxAgenticApiKeyScope[]),
    expiresAt: new Date(Date.now() + Number(value.expiresInDays) * 24 * 60 * 60 * 1000)
  });
}

function sendFailure(response: Response, error: unknown): void {
  if (error instanceof AuthenticationError) {
    response.status(401).json({ error: "unauthorized" });
  } else if (error instanceof TenantAuthorizationError) {
    response.status(404).json({ error: "tenant_not_found_or_forbidden" });
  } else if (error instanceof TenantPersistenceError) {
    response.status(503).json({ error: "tenant_service_unavailable" });
  } else if (error instanceof TypeError || error instanceof RangeError) {
    response.status(400).json({ error: "invalid_api_key_request" });
  } else {
    response.status(500).json({ error: "internal_error" });
  }
}

async function withManagementTransaction<Result>(
  pool: ReturnType<typeof createTenantSqlPool>,
  request: Request,
  tenantId: string,
  work: (transaction: TenantTransaction, principal: NonNullable<ReturnType<typeof getAuthenticatedPrincipal>>) => Promise<Result>
): Promise<Result> {
  const principal = getAuthenticatedPrincipal(request);
  if (!principal) throw new AuthenticationError();
  return withTenantTransaction(pool, principal, tenantId, transaction => work(transaction, principal));
}

/**
 * Owner/permission-checked management surface for customer API credentials.
 * Raw tokens are returned only from create/rotate responses and are never listed.
 */
export function createRinovyxAgenticApiKeyManagementRouter(pool: Pool): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();
  const tenantPool = createTenantSqlPool(pool);

  router.get("/tenants/:tenantId/agentic-api-keys", async (request, response): Promise<void> => {
    response.setHeader("Cache-Control", "no-store");
    const tenantId = request.params.tenantId;
    if (typeof tenantId !== "string" || tenantId.length < 1 || tenantId.length > 256) {
      response.status(400).json({ error: "invalid_tenant_id" });
      return;
    }
    try {
      const keys = await withManagementTransaction(tenantPool, request, tenantId,
        (transaction, principal) => listRinovyxAgenticApiKeys(transaction, principal));
      response.status(200).json({ keys });
    } catch (error) { sendFailure(response, error); }
  });

  router.post("/tenants/:tenantId/agentic-api-keys", async (request, response): Promise<void> => {
    response.setHeader("Cache-Control", "no-store");
    const tenantId = request.params.tenantId;
    const input = parseKeyInput(request.body);
    if (typeof tenantId !== "string" || tenantId.length < 1 || tenantId.length > 256 || !input) {
      response.status(400).json({ error: "invalid_api_key_request" });
      return;
    }
    try {
      const issued = await withManagementTransaction(tenantPool, request, tenantId,
        (transaction, principal) => createRinovyxAgenticApiKey(transaction, principal, input));
      response.status(201).json({
        ...issued,
        notice: "این توکن فقط همین یک‌بار نمایش داده می‌شود؛ آن را در محل امن ذخیره کنید."
      });
    } catch (error) { sendFailure(response, error); }
  });

  router.post("/tenants/:tenantId/agentic-api-keys/:keyId/rotate", async (request, response): Promise<void> => {
    response.setHeader("Cache-Control", "no-store");
    const tenantId = request.params.tenantId;
    const keyId = request.params.keyId;
    const input = parseKeyInput(request.body);
    if (typeof tenantId !== "string" || tenantId.length < 1 || tenantId.length > 256 ||
        typeof keyId !== "string" || !KEY_ID.test(keyId) || !input) {
      response.status(400).json({ error: "invalid_api_key_request" });
      return;
    }
    try {
      const issued = await withManagementTransaction(tenantPool, request, tenantId,
        (transaction, principal) => rotateRinovyxAgenticApiKey(transaction, principal, keyId, input));
      response.status(201).json({
        ...issued,
        notice: "کلید قبلی در همان تراکنش لغو شد؛ توکن جایگزین فقط همین یک‌بار نمایش داده می‌شود."
      });
    } catch (error) { sendFailure(response, error); }
  });

  router.delete("/tenants/:tenantId/agentic-api-keys/:keyId", async (request, response): Promise<void> => {
    response.setHeader("Cache-Control", "no-store");
    const tenantId = request.params.tenantId;
    const keyId = request.params.keyId;
    if (typeof tenantId !== "string" || tenantId.length < 1 || tenantId.length > 256 ||
        typeof keyId !== "string" || !KEY_ID.test(keyId)) {
      response.status(400).json({ error: "invalid_api_key_request" });
      return;
    }
    try {
      const revoked = await withManagementTransaction(tenantPool, request, tenantId,
        (transaction, principal) => revokeRinovyxAgenticApiKey(transaction, principal, keyId));
      if (!revoked) { response.status(404).json({ error: "api_key_not_found" }); return; }
      response.status(200).json({ revoked: true, key_id: keyId });
    } catch (error) { sendFailure(response, error); }
  });

  return router;
}
