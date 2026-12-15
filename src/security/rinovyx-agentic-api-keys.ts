import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { AuthenticatedPrincipal } from "../core/authenticated-principal.js";
import {
  getTenantTransactionContext,
  type TenantTransaction
} from "../persistence/tenant-transaction.js";
import { requireTenantPermission } from "./tenant-authorization.js";

export const RINOVYX_AGENTIC_API_KEY_SCOPES = [
  "marketing.draft",
  "marketing.performance.read"
] as const;
export type RinovyxAgenticApiKeyScope = (typeof RINOVYX_AGENTIC_API_KEY_SCOPES)[number];

const KEY_ID = /^[a-f0-9]{24}$/u;
const KEY_TOKEN = /^rvx_live_([a-f0-9]{24})\.([A-Za-z0-9_-]{43})$/u;
const MAX_TTL_MS = 365 * 24 * 60 * 60 * 1000;

export interface RinovyxAgenticApiKeyMetadata {
  readonly keyId: string;
  readonly label: string;
  readonly scopes: readonly RinovyxAgenticApiKeyScope[];
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly revokedAt?: string | null;
  readonly lastUsedAt?: string | null;
}

export interface RinovyxAgenticIssuedApiKey {
  readonly token: string;
  readonly metadata: RinovyxAgenticApiKeyMetadata;
}

export interface RinovyxAgenticApiKeyInput {
  readonly label: string;
  readonly scopes: readonly RinovyxAgenticApiKeyScope[];
  readonly expiresAt: Date;
}

interface ApiKeyRow {
  readonly key_id: string;
  readonly label: string;
  readonly scopes: readonly string[];
  readonly created_at: Date | string;
  readonly expires_at: Date | string;
  readonly revoked_at?: Date | string | null;
  readonly last_used_at?: Date | string | null;
}

interface ApiKeyLookupRow {
  readonly tenant_id: string;
  readonly key_hash: Buffer;
  readonly scopes: readonly string[];
  readonly expires_at: Date | string | null;
  readonly revoked_at: Date | string | null;
}

export interface RinovyxAgenticApiKeyQuery {
  query<Row = Record<string, unknown>>(
    sql: string,
    values?: readonly unknown[]
  ): Promise<readonly Row[]>;
}

function validLabel(value: unknown): value is string {
  return typeof value === "string" && value.trim() === value &&
    value.length >= 1 && value.length <= 80 &&
    !/[\u0000-\u001f\u007f-\u009f]/u.test(value);
}

function validScopes(value: unknown): value is readonly RinovyxAgenticApiKeyScope[] {
  return Array.isArray(value) && value.length >= 1 && value.length <= 2 &&
    value.every(scope => RINOVYX_AGENTIC_API_KEY_SCOPES.includes(scope)) &&
    new Set(value).size === value.length;
}

function validExpiry(value: unknown, now = Date.now()): value is Date {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) return false;
  const ttl = value.getTime() - now;
  return ttl >= 60 * 60 * 1000 && ttl <= MAX_TTL_MS;
}

function createToken(): { readonly keyId: string; readonly token: string; readonly digest: Buffer } {
  const keyId = randomBytes(12).toString("hex");
  const secret = randomBytes(32).toString("base64url");
  const token = "rvx_live_" + keyId + "." + secret;
  return { keyId, token, digest: createHash("sha256").update(token, "utf8").digest() };
}

export function parseRinovyxAgenticApiKey(token: unknown): { readonly keyId: string; readonly digest: Buffer } | null {
  if (typeof token !== "string" || token.length > 128) return null;
  const match = KEY_TOKEN.exec(token);
  if (!match) return null;
  return {
    keyId: match[1]!,
    digest: createHash("sha256").update(token, "utf8").digest()
  };
}

export function verifyRinovyxAgenticApiKeyDigest(candidate: Buffer, stored: Buffer): boolean {
  return Buffer.isBuffer(candidate) && Buffer.isBuffer(stored) &&
    candidate.length === 32 && stored.length === 32 &&
    timingSafeEqual(candidate, stored);
}

function metadata(row: ApiKeyRow): RinovyxAgenticApiKeyMetadata {
  return Object.freeze({
    keyId: row.key_id,
    label: row.label,
    scopes: Object.freeze([...row.scopes] as RinovyxAgenticApiKeyScope[]),
    createdAt: new Date(row.created_at).toISOString(),
    expiresAt: new Date(row.expires_at).toISOString(),
    revokedAt: row.revoked_at == null ? null : new Date(row.revoked_at).toISOString(),
    lastUsedAt: row.last_used_at == null ? null : new Date(row.last_used_at).toISOString()
  });
}

async function assertKeyManagementPermission(
  transaction: TenantTransaction,
  principal: AuthenticatedPrincipal
): Promise<{ readonly tenantId: string; readonly actorId: string }> {
  const context = getTenantTransactionContext(transaction, principal);
  await requireTenantPermission(transaction, principal, "integration.manage", context.tenantId);
  return { tenantId: context.tenantId, actorId: context.userId };
}

async function issue(
  transaction: TenantTransaction,
  principal: AuthenticatedPrincipal,
  input: RinovyxAgenticApiKeyInput,
  eventType: "CREATED" | "ROTATED",
  relatedKeyId: string | null
): Promise<RinovyxAgenticIssuedApiKey> {
  const { tenantId, actorId } = await assertKeyManagementPermission(transaction, principal);
  if (!input || !validLabel(input.label) || !validScopes(input.scopes) || !validExpiry(input.expiresAt)) {
    throw new TypeError("Invalid API key policy.");
  }
  if (relatedKeyId !== null && !KEY_ID.test(relatedKeyId)) throw new TypeError("Invalid API key identifier.");
  const generated = createToken();
  const rows = await transaction.query<ApiKeyRow>(
    `SELECT key_id,label,scopes,created_at,expires_at
       FROM public.rinovyx_agentic_api_key_create(
         $1,$2,$3,$4,$5,$6,$7::uuid,$8,$9
       )`,
    [tenantId, generated.keyId, generated.digest, input.label, [...input.scopes],
      input.expiresAt.toISOString(), actorId, eventType, relatedKeyId]
  );
  if (rows.length !== 1) throw new Error("API key creation was not confirmed.");
  return Object.freeze({ token: generated.token, metadata: metadata(rows[0]!) });
}

/** Create a scoped key. The bearer token is returned exactly once. */
export function createRinovyxAgenticApiKey(
  transaction: TenantTransaction,
  principal: AuthenticatedPrincipal,
  input: RinovyxAgenticApiKeyInput
): Promise<RinovyxAgenticIssuedApiKey> {
  return issue(transaction, principal, input, "CREATED", null);
}

/** Atomically revoke the old key and issue its replacement in the same transaction. */
export function rotateRinovyxAgenticApiKey(
  transaction: TenantTransaction,
  principal: AuthenticatedPrincipal,
  keyId: string,
  input: RinovyxAgenticApiKeyInput
): Promise<RinovyxAgenticIssuedApiKey> {
  return issue(transaction, principal, input, "ROTATED", keyId);
}

export async function revokeRinovyxAgenticApiKey(
  transaction: TenantTransaction,
  principal: AuthenticatedPrincipal,
  keyId: string
): Promise<boolean> {
  const { tenantId, actorId } = await assertKeyManagementPermission(transaction, principal);
  if (!KEY_ID.test(keyId)) throw new TypeError("Invalid API key identifier.");
  const rows = await transaction.query<{ readonly revoked: boolean }>(
    "SELECT public.rinovyx_agentic_api_key_revoke($1,$2,$3::uuid) AS revoked",
    [tenantId, keyId, actorId]
  );
  if (rows.length !== 1 || typeof rows[0]!.revoked !== "boolean") {
    throw new Error("API key revocation was not confirmed.");
  }
  return rows[0]!.revoked;
}

export async function listRinovyxAgenticApiKeys(
  transaction: TenantTransaction,
  principal: AuthenticatedPrincipal
): Promise<readonly RinovyxAgenticApiKeyMetadata[]> {
  const { tenantId } = await assertKeyManagementPermission(transaction, principal);
  const rows = await transaction.query<ApiKeyRow>(
    "SELECT * FROM public.rinovyx_agentic_api_key_list($1)",
    [tenantId]
  );
  return Object.freeze(rows.map(metadata));
}

/**
 * Validates a bearer token against the credential registry. The result is a
 * tenant-scoped service credential, deliberately not an end-user session or
 * AuthenticatedPrincipal. Public HTTP routing must still enforce these scopes.
 */
export async function authenticateRinovyxAgenticApiKey(
  query: RinovyxAgenticApiKeyQuery,
  token: unknown,
  now = new Date()
): Promise<{ readonly tenantId: string; readonly keyId: string; readonly scopes: readonly RinovyxAgenticApiKeyScope[] } | null> {
  const parsed = parseRinovyxAgenticApiKey(token);
  if (!parsed || !(now instanceof Date) || !Number.isFinite(now.getTime())) return null;
  const rows = await query.query<ApiKeyLookupRow>(
    "SELECT * FROM public.rinovyx_agentic_api_key_lookup($1)",
    [parsed.keyId]
  );
  const row = rows[0];
  const expiry = row?.expires_at === null ? null : new Date(row?.expires_at ?? Number.NaN).getTime();
  if (!row || !verifyRinovyxAgenticApiKeyDigest(parsed.digest, row.key_hash) ||
      row.revoked_at !== null ||
      (expiry !== null && (!Number.isFinite(expiry) || expiry <= now.getTime())) ||
      !validScopes(row.scopes)) return null;
  const touched = await query.query<{ readonly touched: boolean }>(
    "SELECT public.rinovyx_agentic_api_key_touch($1,$2) AS touched",
    [parsed.keyId, parsed.digest]
  );
  if (touched.length !== 1 || touched[0]!.touched !== true) return null;
  return Object.freeze({
    tenantId: row.tenant_id,
    keyId: parsed.keyId,
    scopes: Object.freeze([...row.scopes])
  });
}
