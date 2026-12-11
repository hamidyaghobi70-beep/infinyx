import { createHash, randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import { createPostgresMetaOAuthTransactionRepository } from "../persistence/meta-oauth-postgres-repository.js";
import { createPostgresMetaProviderConnectionRepository } from "../persistence/meta-provider-connection-repository.js";
import { createRinovyxMetaOAuthAttempt } from "../security/meta-oauth-transaction.js";
import { persistMetaOAuthAttempt, consumeMetaOAuthAttempt } from "../security/meta-oauth-transaction-store.js";
import { createMetaInstagramAuthorizationUrl } from "../security/meta-instagram-authorization.js";
import { exchangeMetaInstagramAuthorizationCode } from "../security/meta-instagram-token-exchange.js";
import { encryptMetaProviderAccessToken } from "../security/meta-provider-token-crypto.js";
import { sealMetaOAuthBrowserBinding, openMetaOAuthBrowserBinding, type MetaOAuthBrowserBinding } from "../security/meta-oauth-browser-binding.js";
import { PostgresSecurityAuditSink } from "../security/postgres-security-audit-sink.js";
import { runAuthorizedTenantOperation } from "../security/authorized-tenant-operation.js";
import { recordSecurityAuditEvent } from "../security/security-audit.js";
import { TenantAuthorizationError, TenantPersistenceError } from "../persistence/tenant-transaction.js";

const COOKIE_NAME = "__Secure-rinovyx-meta-oauth";
const COOKIE_PATH = "/api/integrations/meta/instagram/callback";
const MAX_CODE_LENGTH = 4096;

export interface MetaInstagramOAuthRouterOptions {
  readonly pool: Pool;
  readonly dashboardEmbedUrl: string;
  readonly redirectUri: string;
  readonly appSecret: string;
  readonly transactionEncryptionKey: Buffer;
  readonly providerTokenEncryptionKey: Buffer;
  readonly fetcher?: typeof fetch;
  readonly now?: () => Date;
}

function readTenantSelector(request: Request, response: Response): string | null {
  const value = request.query.tenantId;
  if (typeof value !== "string" || !value.trim() || value !== value.trim() || value.length > 256 ||
      /[\u0000-\u001f\u007f-\u009f]/u.test(value)) {
    response.status(400).json({ error: "invalid_tenant_selector" });
    return null;
  }
  return value;
}

function readBindingCookie(header: string | undefined): string | null {
  if (typeof header !== "string" || header.length > 16_384) return null;
  const prefix = COOKIE_NAME + "=";
  const matches = header.split(";").map(value => value.trim()).filter(value => value.startsWith(prefix));
  if (matches.length !== 1) return null;
  return matches[0]!.slice(prefix.length) || null;
}

function clearBindingCookie(response: Response): void {
  response.setHeader("Set-Cookie",
    `${COOKIE_NAME}=; Path=${COOKIE_PATH}; Max-Age=0; HttpOnly; Secure; SameSite=Lax`);
}

function fail(response: Response, error: unknown): void {
  if (error instanceof TenantAuthorizationError) response.status(404).json({ error: "tenant_not_found" });
  else if (error instanceof TenantPersistenceError) response.status(503).json({ error: "tenant_service_unavailable" });
  else response.status(503).json({ error: "meta_integration_unavailable" });
}

/** Authenticated, same-session Instagram Business Login; no publish or messaging actions. */
export function createMetaInstagramOAuthRouter(options: MetaInstagramOAuthRouterOptions): Router {
  if (!options || !options.pool || typeof options.pool.connect !== "function" ||
      typeof options.dashboardEmbedUrl !== "string" || options.dashboardEmbedUrl.length > 4096 ||
      typeof options.redirectUri !== "string" || options.redirectUri.length > 2048 ||
      typeof options.appSecret !== "string" || options.appSecret.length < 1 ||
      options.appSecret.length > 4096 ||
      !Buffer.isBuffer(options.transactionEncryptionKey) || options.transactionEncryptionKey.length !== 32 ||
      !Buffer.isBuffer(options.providerTokenEncryptionKey) || options.providerTokenEncryptionKey.length !== 32 ||
      options.providerTokenEncryptionKey.equals(options.transactionEncryptionKey)) {
    throw new TypeError("Invalid Meta Instagram OAuth router configuration.");
  }

  const router = Router();
  const tenantPool = createTenantSqlPool(options.pool);
  const auditSink = new PostgresSecurityAuditSink(options.pool);
  const now = options.now ?? (() => new Date());

  router.post("/instagram/start", (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store, private");
    response.setHeader("Referrer-Policy", "no-referrer");
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    if (!principal.sessionBindingDigest) { response.status(401).json({ error: "session_binding_required" }); return; }
    const tenantId = readTenantSelector(request, response);
    if (!tenantId) return;

    const currentTime = now();
    if (!(currentTime instanceof Date) || !Number.isFinite(currentTime.getTime())) {
      response.status(503).json({ error: "meta_integration_unavailable" });
      return;
    }
    const attempt = createRinovyxMetaOAuthAttempt({
      provider: "instagram_login", tenantId,
      initiatingUserId: principal.userId, now: currentTime
    });
    let authorizationUrl: URL;
    let browserCookie: string;
    try {
      authorizationUrl = createMetaInstagramAuthorizationUrl({
        dashboardEmbedUrl: options.dashboardEmbedUrl,
        expectedRedirectUri: options.redirectUri,
        state: attempt.state
      });
      browserCookie = sealMetaOAuthBrowserBinding({
        state: attempt.state,
        tenantId,
        initiatingUserId: principal.userId,
        sessionBindingDigest: principal.sessionBindingDigest,
        expiresAt: Math.floor(attempt.expiresAt.getTime() / 1000)
      }, options.transactionEncryptionKey, currentTime);
    } catch {
      response.status(503).json({ error: "meta_integration_unavailable" });
      return;
    }

    void runAuthorizedTenantOperation({
      pool: tenantPool,
      principal,
      tenantId,
      resourceTenantId: tenantId,
      permission: "integration.manage",
      audit: { sink: auditSink, correlationId: randomUUID() },
      execute: async transaction => {
        await persistMetaOAuthAttempt(
          createPostgresMetaOAuthTransactionRepository(transaction),
          attempt,
          options.redirectUri
        );
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action",
          outcome: "succeeded",
          correlationId: randomUUID(),
          actorUserId: principal.userId,
          tenantId,
          resourceType: "meta.instagram_authorization",
          resourceId: attempt.stateHash.toString("hex")
        }, transaction);
        return true;
      }
    }).then(() => {
      response.setHeader("Cache-Control", "no-store, private");
      response.setHeader("Referrer-Policy", "no-referrer");
      response.setHeader("Set-Cookie",
        `${COOKIE_NAME}=${browserCookie}; Path=${COOKIE_PATH}; Max-Age=600; HttpOnly; Secure; SameSite=Lax`);
      response.redirect(303, authorizationUrl.toString());
    }).catch(error => fail(response, error));
  });

  router.get("/instagram/callback", (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store, private");
    response.setHeader("Referrer-Policy", "no-referrer");
    const principal = getAuthenticatedPrincipal(request);
    if (!principal || !principal.sessionBindingDigest) {
      clearBindingCookie(response);
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const state = request.query.state;
    const code = request.query.code;
    if (typeof state !== "string" || !/^[A-Za-z0-9_-]{32,128}$/u.test(state) ||
        typeof code !== "string" || code.length < 1 || code.length > MAX_CODE_LENGTH ||
        /[\u0000-\u001f\u007f-\u009f]/u.test(code) ||
        request.query.error !== undefined) {
      clearBindingCookie(response);
      response.status(400).json({ error: "meta_authorization_rejected" });
      return;
    }
    const sealed = readBindingCookie(request.headers.cookie);
    if (!sealed) {
      clearBindingCookie(response);
      response.status(400).json({ error: "meta_authorization_state_invalid" });
      return;
    }

    const currentTime = now();
    let browserBinding: MetaOAuthBrowserBinding;
    try {
      browserBinding = openMetaOAuthBrowserBinding(sealed, options.transactionEncryptionKey, {
        userId: principal.userId,
        sessionBindingDigest: principal.sessionBindingDigest
      }, currentTime);
      if (browserBinding.state !== state) throw new Error("State mismatch.");
    } catch {
      clearBindingCookie(response);
      response.status(400).json({ error: "meta_authorization_state_invalid" });
      return;
    }

    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool,
      principal,
      tenantId: browserBinding.tenantId,
      resourceTenantId: browserBinding.tenantId,
      permission: "integration.manage",
      audit: { sink: auditSink, correlationId },
      execute: async transaction => consumeMetaOAuthAttempt(
        createPostgresMetaOAuthTransactionRepository(transaction),
        {
          stateHash: createHash("sha256").update(state, "ascii").digest(),
          provider: "instagram_login",
          binding: { tenantId: browserBinding.tenantId, initiatingUserId: principal.userId },
          now: currentTime
        }
      )
    }).then(async consumed => {
      if (!consumed || consumed.redirectUri !== options.redirectUri ||
          consumed.expiresAt.getTime() <= currentTime.getTime()) {
        clearBindingCookie(response);
        response.status(400).json({ error: "meta_authorization_state_invalid" });
        return;
      }
      const exchanged = await exchangeMetaInstagramAuthorizationCode({
        code,
        clientId: new URL(options.dashboardEmbedUrl).searchParams.get("client_id") ?? "",
        clientSecret: options.appSecret,
        redirectUri: consumed.redirectUri,
        ...(options.fetcher === undefined ? {} : { fetcher: options.fetcher }),
        now: currentTime
      });
      const encryptedAccessToken = encryptMetaProviderAccessToken(
        exchanged.accessToken, options.providerTokenEncryptionKey
      );
      await runAuthorizedTenantOperation({
        pool: tenantPool,
        principal,
        tenantId: browserBinding.tenantId,
        resourceTenantId: browserBinding.tenantId,
        permission: "integration.manage",
        audit: { sink: auditSink, correlationId: randomUUID() },
        execute: async transaction => {
          await createPostgresMetaProviderConnectionRepository(transaction).upsert({
            provider: "instagram_login",
            providerAccountId: exchanged.providerAccountId,
            accountUsername: null,
            encryptedAccessToken,
            grantedScopes: exchanged.grantedScopes,
            tokenIssuedAt: currentTime,
            tokenExpiresAt: exchanged.tokenExpiresAt,
            connectedByUserId: principal.userId
          });
          await recordSecurityAuditEvent(auditSink, {
            type: "privileged.action",
            outcome: "succeeded",
            correlationId,
            actorUserId: principal.userId,
            tenantId: browserBinding.tenantId,
            resourceType: "meta.instagram_connection",
            resourceId: exchanged.providerAccountId
          }, transaction);
          return true;
        }
      });
      clearBindingCookie(response);
      response.setHeader("Cache-Control", "no-store, private");
      response.setHeader("Referrer-Policy", "no-referrer");
      response.status(200).json({
        status: "connected",
        provider: "instagram_login",
        accountId: exchanged.providerAccountId,
        grantedScopes: exchanged.grantedScopes
      });
    }).catch(error => {
      clearBindingCookie(response);
      fail(response, error);
    });
  });

  return router;
}
