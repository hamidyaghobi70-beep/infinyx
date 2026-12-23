import { createHmac, randomUUID } from "node:crypto";
import express, { Router, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import {
  normalizeRinovyxE164PhoneNumber,
  type RinovyxPhoneOtpChallenge,
  type RinovyxPhoneOtpSecrets,
  type RinovyxSmsProvider
} from "../core/rinovyx-phone-otp.js";
import { RinovyxPhoneOtpService, type RinovyxPhoneOtpRepository } from "../core/rinovyx-phone-otp-service.js";
import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import { PostgresRateLimitStore } from "../persistence/postgres-rate-limit-store.js";
import { TenantAuthorizationError, TenantPersistenceError } from "../persistence/tenant-transaction.js";
import { PostgresSecurityAuditSink } from "../security/postgres-security-audit-sink.js";
import { runAuthorizedTenantOperation } from "../security/authorized-tenant-operation.js";

export interface RinovyxPhoneOtpRouterOptions {
  readonly provider?: RinovyxSmsProvider;
  readonly secrets?: RinovyxPhoneOtpSecrets;
  readonly rateLimitHashKey: Buffer;
}

class OtpCooldownError extends Error {}
class OtpRateLimitError extends Error {}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const TENANT_ID_PATTERN = /^[A-Za-z0-9._:-]{1,256}$/u;

/** Mount only inside the authenticated seller API, after session and CSRF middleware. */
export function createRinovyxPhoneOtpRouter(pool: Pool, options: RinovyxPhoneOtpRouterOptions): Router {
  if (!pool || typeof pool.connect !== "function" || !Buffer.isBuffer(options.rateLimitHashKey) || options.rateLimitHashKey.length !== 32) {
    throw new TypeError("RINOVYX phone OTP router configuration is invalid.");
  }
  const router = Router();
  router.use(express.json({ limit: "4kb", strict: true }));
  const tenantPool = createTenantSqlPool(pool);
  const auditSink = new PostgresSecurityAuditSink(pool);

  const accountSendLimit = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 3, standardHeaders: true, legacyHeaders: false,
    store: new PostgresRateLimitStore(pool, options.rateLimitHashKey, "rinovyx-otp-account-send"),
    keyGenerator: request => `${getAuthenticatedPrincipal(request)?.userId ?? "unauth"}:${safeTenantId(request.body?.tenantId)}`
  });
  const phoneSendLimit = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 3, standardHeaders: true, legacyHeaders: false,
    store: new PostgresRateLimitStore(pool, options.rateLimitHashKey, "rinovyx-otp-phone-send"),
    keyGenerator: request => phoneRateKey(request.body?.phoneE164, options.rateLimitHashKey)
  });
  const userSendLimit = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false,
    store: new PostgresRateLimitStore(pool, options.rateLimitHashKey, "rinovyx-otp-user-send"),
    keyGenerator: request => getAuthenticatedPrincipal(request)?.userId ?? "unauth"
  });
  const tenantSendLimit = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false,
    store: new PostgresRateLimitStore(pool, options.rateLimitHashKey, "rinovyx-otp-tenant-send"),
    keyGenerator: request => safeTenantId(request.body?.tenantId) || "invalid-tenant"
  });
  const ipSendLimit = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false,
    store: new PostgresRateLimitStore(pool, options.rateLimitHashKey, "rinovyx-otp-ip-send")
  });
  const accountDailySendLimit = rateLimit({
    windowMs: 24 * 60 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false,
    store: new PostgresRateLimitStore(pool, options.rateLimitHashKey, "rinovyx-otp-account-daily"),
    keyGenerator: request => `${getAuthenticatedPrincipal(request)?.userId ?? "unauth"}:${safeTenantId(request.body?.tenantId)}`
  });
  const phoneDailySendLimit = rateLimit({
    windowMs: 24 * 60 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false,
    store: new PostgresRateLimitStore(pool, options.rateLimitHashKey, "rinovyx-otp-phone-daily"),
    keyGenerator: request => phoneRateKey(request.body?.phoneE164, options.rateLimitHashKey)
  });
  const ipDailySendLimit = rateLimit({
    windowMs: 24 * 60 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false,
    store: new PostgresRateLimitStore(pool, options.rateLimitHashKey, "rinovyx-otp-ip-daily")
  });
  const userDailySendLimit = rateLimit({
    windowMs: 24 * 60 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false,
    store: new PostgresRateLimitStore(pool, options.rateLimitHashKey, "rinovyx-otp-user-daily"),
    keyGenerator: request => getAuthenticatedPrincipal(request)?.userId ?? "unauth"
  });
  const tenantDailySendLimit = rateLimit({
    windowMs: 24 * 60 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false,
    store: new PostgresRateLimitStore(pool, options.rateLimitHashKey, "rinovyx-otp-tenant-daily"),
    keyGenerator: request => safeTenantId(request.body?.tenantId) || "invalid-tenant"
  });

  const verifyLimit = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false,
    store: new PostgresRateLimitStore(pool, options.rateLimitHashKey, "rinovyx-otp-verify-account"),
    keyGenerator: request => `${getAuthenticatedPrincipal(request)?.userId ?? "unauth"}:${safeTenantId(request.body?.tenantId)}`
  });
  const verifyPhoneLimit = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false,
    store: new PostgresRateLimitStore(pool, options.rateLimitHashKey, "rinovyx-otp-verify-phone"),
    keyGenerator: request => phoneRateKey(request.body?.phoneE164, options.rateLimitHashKey)
  });
  const verifyIpLimit = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false,
    store: new PostgresRateLimitStore(pool, options.rateLimitHashKey, "rinovyx-otp-verify-ip")
  });
  const verifyUserLimit = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false,
    store: new PostgresRateLimitStore(pool, options.rateLimitHashKey, "rinovyx-otp-verify-user"),
    keyGenerator: request => getAuthenticatedPrincipal(request)?.userId ?? "unauth"
  });
  const verifyTenantLimit = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false,
    store: new PostgresRateLimitStore(pool, options.rateLimitHashKey, "rinovyx-otp-verify-tenant"),
    keyGenerator: request => safeTenantId(request.body?.tenantId) || "invalid-tenant"
  });

  router.post(
    "/phone-verification/challenges",
    accountSendLimit, userSendLimit, tenantSendLimit, phoneSendLimit, ipSendLimit,
    accountDailySendLimit, userDailySendLimit, tenantDailySendLimit, phoneDailySendLimit, ipDailySendLimit,
    async (request: Request, response: Response): Promise<void> => {
      response.setHeader("Cache-Control", "no-store");
      const principal = getAuthenticatedPrincipal(request);
      const tenantId = safeTenantId(request.body?.tenantId);
      const phoneE164 = request.body?.phoneE164;
      if (!principal || !tenantId || typeof phoneE164 !== "string") {
        response.status(400).json({ error: "phone_verification_request_invalid" });
        return;
      }
      if (!options.provider || !options.secrets) {
        response.status(503).json({ error: "phone_verification_unavailable" });
        return;
      }
      try { normalizeRinovyxE164PhoneNumber(phoneE164); }
      catch {
        response.status(400).json({ error: "phone_verification_request_invalid" });
        return;
      }

      const service = new RinovyxPhoneOtpService({
        repository: createTenantScopedPhoneOtpRepository(tenantPool, principal, tenantId, auditSink),
        provider: options.provider,
        secrets: options.secrets
      });
      try {
        const result = await service.issue({ tenantId, userId: principal.userId, phoneE164 });
        if (result.status === "rate_limited" || result.status === "cooldown") {
          response.status(429).json({ error: "phone_verification_rate_limited" });
          return;
        }
        if (result.status === "delivery_rejected") {
          response.status(503).json({ error: "phone_verification_unavailable" });
          return;
        }
        response.status(202).json({
          status: result.status === "accepted" ? "send_accepted" : "delivery_unknown",
          eventId: result.eventId,
          expiresAt: result.expiresAt.toISOString()
        });
      } catch (error) {
        sendOperationError(response, error);
      }
    }
  );

  router.post(
    "/phone-verification/challenges/:eventId/verify",
    verifyLimit, verifyUserLimit, verifyTenantLimit, verifyPhoneLimit, verifyIpLimit,
    async (request: Request, response: Response): Promise<void> => {
      response.setHeader("Cache-Control", "no-store");
      const principal = getAuthenticatedPrincipal(request);
      const tenantId = safeTenantId(request.body?.tenantId);
      const eventId = request.params.eventId;
      const phoneE164 = request.body?.phoneE164;
      const code = request.body?.code;
      if (!principal || !tenantId || typeof eventId !== "string" || !UUID_PATTERN.test(eventId) ||
          typeof phoneE164 !== "string" || typeof code !== "string") {
        response.status(400).json({ error: "phone_verification_invalid" });
        return;
      }
      if (!options.secrets) {
        response.status(503).json({ error: "phone_verification_unavailable" });
        return;
      }
      try { normalizeRinovyxE164PhoneNumber(phoneE164); }
      catch {
        response.status(400).json({ error: "phone_verification_invalid" });
        return;
      }

      const service = new RinovyxPhoneOtpService({
        repository: createTenantScopedPhoneOtpRepository(tenantPool, principal, tenantId, auditSink),
        ...(options.provider ? { provider: options.provider } : {}),
        secrets: options.secrets
      });
      try {
        const result = await service.verify({ eventId, tenantId, userId: principal.userId, phoneE164, code });
        if (result.status !== "verified") {
          response.status(400).json({ error: "phone_verification_invalid" });
          return;
        }
        response.status(200).json({
          status: "verified",
          eventId,
          verifiedAt: result.verifiedAt.toISOString()
        });
      } catch (error) {
        sendOperationError(response, error);
      }
    }
  );

  return router;
}

function createTenantScopedPhoneOtpRepository(
  pool: ReturnType<typeof createTenantSqlPool>,
  principal: NonNullable<ReturnType<typeof getAuthenticatedPrincipal>>,
  tenantId: string,
  auditSink: PostgresSecurityAuditSink
): RinovyxPhoneOtpRepository {
  const authorize = <T>(execute: (transaction: Parameters<Parameters<typeof runAuthorizedTenantOperation<T>>[0]["execute"]>[0]) => Promise<T>) =>
    runAuthorizedTenantOperation({
      pool, principal, tenantId, resourceTenantId: tenantId,
      permission: "tenant.settings.manage",
      audit: { sink: auditSink, correlationId: randomUUID() },
      execute
    });

  return {
    async createChallenge(challenge: RinovyxPhoneOtpChallenge) {
      try {
        return await authorize(async transaction => {
          await transaction.query(
            "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
            [`rinovyx-phone-otp:${tenantId}:${principal.userId}`]
          );
          const latest = await transaction.query<{ created_at: Date | string }>(
            `SELECT created_at FROM public.rinovyx_phone_otp_challenges
              WHERE tenant_id=$1 AND user_id=$2::uuid AND purpose=$3
              ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
            [tenantId, principal.userId, "seller_deposit_terms"]
          );
          if (latest[0] && Date.now() - new Date(latest[0].created_at).getTime() < 60_000) {
            throw new OtpCooldownError();
          }
          const phoneCount = await transaction.query<{ count: string }>(
            `SELECT count(*)::text AS count FROM public.rinovyx_phone_otp_challenges
              WHERE phone_fingerprint=$1 AND created_at > statement_timestamp() - interval '24 hours'`,
            [challenge.phoneFingerprint]
          );
          if (Number(phoneCount[0]?.count ?? "0") >= 10) throw new OtpRateLimitError();
          await transaction.query(
            `SELECT public.rinovyx_supersede_phone_otp_challenges($1,$2::uuid,$3)`,
            [tenantId, principal.userId, "seller_deposit_terms"]
          );
          await transaction.query(
            `INSERT INTO public.rinovyx_phone_otp_challenges
              (event_id,tenant_id,user_id,phone_fingerprint,purpose,code_digest,expires_at)
             VALUES ($1::uuid,$2,$3::uuid,$4,$5,$6,$7)`,
            [challenge.eventId, tenantId, principal.userId, challenge.phoneFingerprint,
              challenge.purpose, challenge.codeDigest, challenge.expiresAt]
          );
          return "created" as const;
        });
      } catch (error) {
        if (error instanceof OtpCooldownError) return "cooldown" as const;
        if (error instanceof OtpRateLimitError) return "rate_limited" as const;
        throw error;
      }
    },
    async recordDelivery(input) {
      const updated = await authorize(async transaction => {
        const rows = await transaction.query<{ updated: boolean }>(
          `SELECT public.rinovyx_set_phone_otp_delivery($1,$2::uuid,$3::uuid,$4,$5) AS updated`,
          [tenantId, principal.userId, input.eventId, input.status, input.providerMessageRef ?? null]
        );
        return rows[0]?.updated === true;
      });
      if (!updated) throw new Error("OTP delivery state could not be reconciled.");
    },
    async verifyProof(input) {
      return authorize(async transaction => {
        const rows = await transaction.query<{ result: { verified: boolean; verifiedAt?: string } }>(
          `SELECT public.rinovyx_verify_phone_otp_challenge($1,$2::uuid,$3::uuid,$4,$5) AS result`,
          [tenantId, principal.userId, input.eventId, input.phoneFingerprint, input.candidateDigest]
        );
        const result = rows[0]?.result;
        if (!result?.verified || typeof result.verifiedAt !== "string") return null;
        const verifiedAt = new Date(result.verifiedAt);
        return Number.isFinite(verifiedAt.getTime()) ? verifiedAt : null;
      });
    }
  };
}

function safeTenantId(value: unknown): string {
  return typeof value === "string" && TENANT_ID_PATTERN.test(value) ? value : "";
}

function phoneRateKey(value: unknown, key: Buffer): string {
  try {
    const phone = normalizeRinovyxE164PhoneNumber(value as string);
    return createHmac("sha256", key).update(phone, "utf8").digest("hex");
  } catch { return "invalid-phone"; }
}

function sendOperationError(response: Response, error: unknown): void {
  if (error instanceof TenantAuthorizationError) {
    response.status(403).json({ error: "forbidden" });
  } else if (error instanceof TenantPersistenceError) {
    response.status(503).json({ error: "phone_verification_unavailable" });
  } else {
    response.status(500).json({ error: "internal_error" });
  }
}
