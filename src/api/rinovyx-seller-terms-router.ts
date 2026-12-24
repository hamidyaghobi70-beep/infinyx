import { createHmac, randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import {
  RINOVYX_COMMISSION_POLICY_V10_TERMS_DIGEST,
  RINOVYX_COMMISSION_POLICY_V10_VERSION
} from "../core/rinovyx-commission-terms.js";
import { normalizeRinovyxE164PhoneNumber, type RinovyxPhoneOtpSecrets } from "../core/rinovyx-phone-otp.js";
import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import { TenantAuthorizationError, TenantPersistenceError } from "../persistence/tenant-transaction.js";
import { PostgresSecurityAuditSink } from "../security/postgres-security-audit-sink.js";
import { runAuthorizedTenantOperation } from "../security/authorized-tenant-operation.js";
import { recordSecurityAuditEvent } from "../security/security-audit.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const SHA256 = /^[a-f0-9]{64}$/u;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;

function selectedTenant(request: Request, response: Response): string | null {
  const tenantId = request.query.tenantId;
  if (typeof tenantId !== "string" || !tenantId.trim() || tenantId.length > 256 || CONTROL.test(tenantId)) {
    response.status(400).json({ error: "invalid_tenant_selector" });
    return null;
  }
  return tenantId;
}

function requestBody(request: Request): Record<string, unknown> | null {
  const value: unknown = request.body;
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function reportFailure(response: Response, error: unknown): void {
  if (error instanceof TenantAuthorizationError) response.status(404).json({ error: "tenant_not_found_or_forbidden" });
  else if (error instanceof TenantPersistenceError) response.status(503).json({ error: "seller_terms_unavailable" });
  else response.status(500).json({ error: "internal_error" });
}

/**
 * Seller deposit terms remain unavailable until an approved immutable contract
 * snapshot is explicitly published by a forward-only migration. This router
 * never treats phone OTP as legal identity verification.
 */
export function createRinovyxSellerTermsRouter(pool: Pool, otpSecrets?: RinovyxPhoneOtpSecrets): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();
  const tenantPool = createTenantSqlPool(pool);
  const auditSink = new PostgresSecurityAuditSink(pool);

  router.get("/seller/deposit-terms", (request: Request, response: Response): void => {
    response.set("Cache-Control", "no-store");
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = selectedTenant(request, response);
    if (!tenantId) return;

    void runAuthorizedTenantOperation({
      pool: tenantPool,
      principal,
      tenantId,
      resourceTenantId: tenantId,
      permission: "tenant.read",
      audit: { sink: auditSink, correlationId: randomUUID() },
      execute: async transaction => {
        const contracts = await transaction.query<{
          contract_version: string;
          contract_snapshot: string;
          contract_sha256: string;
          active_from: Date | string;
        }>(
          `SELECT contract_version,contract_snapshot,contract_sha256,active_from
             FROM public.rinovyx_deposit_contract_versions
            WHERE active_from <= statement_timestamp()
            ORDER BY active_from DESC LIMIT 1`
        );
        if (!contracts[0]) return null;
        const policy = await transaction.query<{ terms_digest: string; title: string }>(
          `SELECT terms_digest,title FROM public.rinovyx_commission_policy_versions
            WHERE policy_version=$1 AND effective_at <= statement_timestamp()`,
          [RINOVYX_COMMISSION_POLICY_V10_VERSION]
        );
        const accepted = await transaction.query<{ accepted_at: Date | string }>(
          `SELECT accepted_at FROM public.rinovyx_store_commission_policy_acceptances
            WHERE tenant_id=$1 AND policy_version=$2`,
          [tenantId,RINOVYX_COMMISSION_POLICY_V10_VERSION]
        );
        const identity = await transaction.query<{ verification_ref: string }>(
          `SELECT verification_ref FROM public.rinovyx_seller_identity_verifications
            WHERE tenant_id=$1 AND seller_user_id=$2::uuid
            ORDER BY verified_at DESC LIMIT 1`,
          [tenantId,principal.userId]
        );
        const depositAcceptance = await transaction.query<{ accepted_at: Date | string }>(
          `SELECT accepted_at FROM public.rinovyx_store_deposit_terms_acceptances
            WHERE tenant_id=$1 AND accepted_by_user_id=$2::uuid
              AND contract_version=$3 AND accepted_rate_policy_version=$4`,
          [tenantId,principal.userId,contracts[0].contract_version,RINOVYX_COMMISSION_POLICY_V10_VERSION]
        );
        return {
          contract: contracts[0], policy: policy[0] ?? null,
          commissionAcceptedAt: accepted[0]?.accepted_at ?? null,
          depositAcceptedAt: depositAcceptance[0]?.accepted_at ?? null,
          identityVerified: identity.length > 0
        };
      }
    }).then(result => {
      if (!result) {
        response.status(409).json({ error: "seller_deposit_contract_not_published" });
        return;
      }
      if (!result.policy || result.policy.terms_digest !== RINOVYX_COMMISSION_POLICY_V10_TERMS_DIGEST ||
          !SHA256.test(result.contract.contract_sha256)) {
        response.status(409).json({ error: "seller_terms_policy_unavailable" });
        return;
      }
      response.status(200).json({
        contract: {
          version: result.contract.contract_version,
          text: result.contract.contract_snapshot,
          sha256: result.contract.contract_sha256,
          activeFrom: result.contract.active_from instanceof Date
            ? result.contract.active_from.toISOString()
            : new Date(result.contract.active_from).toISOString()
        },
        commissionPolicy: {
          version: RINOVYX_COMMISSION_POLICY_V10_VERSION,
          title: result.policy.title,
          termsDigest: result.policy.terms_digest,
          acceptedAt: result.commissionAcceptedAt === null ? null :
            result.commissionAcceptedAt instanceof Date ? result.commissionAcceptedAt.toISOString() :
              new Date(result.commissionAcceptedAt).toISOString()
        },
        acceptedAt: result.depositAcceptedAt === null ? null :
          result.depositAcceptedAt instanceof Date ? result.depositAcceptedAt.toISOString() :
            new Date(result.depositAcceptedAt).toISOString(),
        identityVerified: result.identityVerified,
        acceptanceEnabled: result.commissionAcceptedAt !== null && result.depositAcceptedAt === null &&
          result.identityVerified && !!otpSecrets
      });
    }).catch(error => reportFailure(response, error));
  });

  router.post("/seller/deposit-terms/accept", (request: Request, response: Response): void => {
    response.set("Cache-Control", "no-store");
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = selectedTenant(request, response);
    if (!tenantId) return;
    if (!otpSecrets || !Buffer.isBuffer(otpSecrets.phoneFingerprintHmacKey) ||
        otpSecrets.phoneFingerprintHmacKey.length !== 32) {
      response.status(503).json({ error: "seller_terms_acceptance_unavailable" });
      return;
    }

    const body = requestBody(request);
    if (!body || Object.keys(body).sort().join(",") !==
        ["commissionPolicyVersion","commissionTermsDigest","contractSha256","contractVersion","otpEventId","phoneE164"].sort().join(",") ||
        typeof body.contractVersion !== "string" || !/^[a-z0-9][a-z0-9._-]{0,63}$/u.test(body.contractVersion) ||
        typeof body.contractSha256 !== "string" || !SHA256.test(body.contractSha256) ||
        body.commissionPolicyVersion !== RINOVYX_COMMISSION_POLICY_V10_VERSION ||
        body.commissionTermsDigest !== RINOVYX_COMMISSION_POLICY_V10_TERMS_DIGEST ||
        typeof body.otpEventId !== "string" || !UUID.test(body.otpEventId) ||
        typeof body.phoneE164 !== "string" || body.phoneE164.length > 32 ||
        !UUID.test(principal.userId)) {
      response.status(400).json({ error: "invalid_seller_terms_acceptance" });
      return;
    }

    let phone: string;
    try { phone = normalizeRinovyxE164PhoneNumber(body.phoneE164); }
    catch {
      response.status(400).json({ error: "invalid_seller_terms_acceptance" });
      return;
    }
    const phoneFingerprint = createHmac("sha256", otpSecrets.phoneFingerprintHmacKey)
      .update(phone, "utf8").digest("hex");
    const contractVersion = body.contractVersion;
    const contractSha256 = body.contractSha256;
    const otpEventId = body.otpEventId;
    const correlationId = randomUUID();

    void runAuthorizedTenantOperation({
      pool: tenantPool,
      principal,
      tenantId,
      resourceTenantId: tenantId,
      permission: "tenant.settings.manage",
      audit: { sink: auditSink, correlationId },
      execute: async transaction => {
        const existing = await transaction.query<{ acceptance_id: string }>(
          `SELECT acceptance_id::text AS acceptance_id
             FROM public.rinovyx_store_deposit_terms_acceptances
            WHERE tenant_id=$1 AND accepted_by_user_id=$2::uuid
              AND contract_version=$3 AND accepted_rate_policy_version=$4`,
          [tenantId,principal.userId,contractVersion,RINOVYX_COMMISSION_POLICY_V10_VERSION]
        );
        if (existing[0]) return { kind: "already_accepted" as const, acceptanceId: existing[0].acceptance_id };

        const contract = await transaction.query<{
          contract_version: string; contract_snapshot: string; contract_sha256: string;
        }>(
          `SELECT contract_version,contract_snapshot,contract_sha256
             FROM public.rinovyx_deposit_contract_versions
            WHERE active_from <= statement_timestamp()
            ORDER BY active_from DESC LIMIT 1`
        );
        if (!contract[0] || contract[0].contract_version !== contractVersion ||
            contract[0].contract_sha256 !== contractSha256) return { kind: "contract_changed" as const };

        const policy = await transaction.query<{ terms_digest: string }>(
          `SELECT terms_digest FROM public.rinovyx_commission_policy_versions
            WHERE policy_version=$1 AND effective_at <= statement_timestamp()`,
          [RINOVYX_COMMISSION_POLICY_V10_VERSION]
        );
        if (!policy[0] || policy[0].terms_digest !== RINOVYX_COMMISSION_POLICY_V10_TERMS_DIGEST ||
            body.commissionTermsDigest !== policy[0].terms_digest) return { kind: "commission_policy_changed" as const };

        const commissionAcceptance = await transaction.query<{ acceptance_id: string }>(
          `SELECT acceptance_id::text AS acceptance_id
             FROM public.rinovyx_store_commission_policy_acceptances
            WHERE tenant_id=$1 AND policy_version=$2
              AND presented_terms_digest=$3 LIMIT 1`,
          [tenantId,RINOVYX_COMMISSION_POLICY_V10_VERSION,policy[0].terms_digest]
        );
        if (!commissionAcceptance[0]) return { kind: "commission_policy_not_accepted" as const };

        const identity = await transaction.query<{ verification_ref: string; verified_at: string }>(
          `SELECT verification_ref,verified_at::text AS verified_at
             FROM public.rinovyx_seller_identity_verifications
            WHERE tenant_id=$1 AND seller_user_id=$2::uuid
            ORDER BY verified_at DESC LIMIT 1`,
          [tenantId,principal.userId]
        );
        if (!identity[0]) return { kind: "identity_not_verified" as const };

        const otp = await transaction.query<{ verified_at: string; consumed_at: string; phone_fingerprint: string }>(
          `SELECT verified_at::text AS verified_at,consumed_at::text AS consumed_at,phone_fingerprint
             FROM public.rinovyx_phone_otp_challenges
            WHERE event_id=$1::uuid AND tenant_id=$2 AND user_id=$3::uuid
              AND purpose='seller_deposit_terms' AND verified_at IS NOT NULL
              AND consumed_at=verified_at AND superseded_at IS NULL
              AND verified_at >= statement_timestamp()-interval '10 minutes'`,
          [otpEventId,tenantId,principal.userId]
        );
        if (!otp[0] || otp[0].phone_fingerprint !== phoneFingerprint ||
            otp[0].verified_at.toString() !== otp[0].consumed_at.toString()) {
          return { kind: "phone_otp_not_verified" as const };
        }

        const proposedAcceptanceId = randomUUID();
        const accepted = await transaction.query<{ acceptance_id: string }>(
          `SELECT public.rinovyx_accept_store_deposit_terms(
             $1::uuid,$2,$3::uuid,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13
           )::text AS acceptance_id`,
          [principal.userId,tenantId,proposedAcceptanceId,contractVersion,
            contract[0].contract_snapshot,contract[0].contract_sha256,
            RINOVYX_COMMISSION_POLICY_V10_VERSION,policy[0].terms_digest,
            phoneFingerprint,otpEventId,identity[0].verification_ref,
            identity[0].verified_at,otp[0].verified_at]
        );
        const acceptanceId = accepted[0]?.acceptance_id;
        if (!acceptanceId) throw new Error("Seller deposit terms acceptance was not recorded.");
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action",
          outcome: "succeeded",
          correlationId,
          actorUserId: principal.userId,
          tenantId,
          resourceType: "rinovyx.seller_deposit_terms_acceptance",
          resourceId: acceptanceId
        }, transaction);
        return { kind: "accepted" as const, acceptanceId };
      }
    }).then(result => {
      if (result.kind === "contract_changed") response.status(409).json({ error: "seller_deposit_contract_changed" });
      else if (result.kind === "commission_policy_changed") response.status(409).json({ error: "commission_policy_changed" });
      else if (result.kind === "commission_policy_not_accepted") response.status(409).json({ error: "commission_policy_not_accepted" });
      else if (result.kind === "identity_not_verified") response.status(409).json({ error: "seller_identity_verification_required" });
      else if (result.kind === "phone_otp_not_verified") response.status(409).json({ error: "phone_verification_required" });
      else if (result.kind === "already_accepted") response.status(200).json({ status: "already_accepted", acceptanceId: result.acceptanceId });
      else response.status(201).json({ status: "accepted", acceptanceId: result.acceptanceId });
    }).catch(error => reportFailure(response, error));
  });

  return router;
}
