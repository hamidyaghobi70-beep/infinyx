import express, { Router, type Request, type Response } from "express";
import type { Pool, PoolClient } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { authorizePlatformPermission, type PlatformPermission } from "../security/platform-authorization.js";
import { isFreshPlatformFinanceMfa, validatePlatformFinanceMfaPolicy, type PlatformFinanceMfaPolicy } from "../security/mfa-assurance.js";
import { createHash } from "node:crypto";
import { deleteRinovyxRefundEvidence, readRinovyxRefundEvidence, storeRinovyxRefundEvidence } from "../storage/rinovyx-refund-evidence-storage.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const BUYER_FEE_CASH_REVIEW_ENABLED = false;

type PlatformFunctionResult = {
  readonly kind: string;
  readonly statementId?: string;
  readonly evidenceReviewId?: string;
  readonly confirmationId?: string;
  readonly ledgerEventId?: string;
};

async function withPlatformTransaction<T>(
  pool: Pool,
  request: Request,
  response: Response,
  permission: PlatformPermission,
  execute: (client: PoolClient) => Promise<T>,
  mfaPolicy?: PlatformFinanceMfaPolicy,
  now: () => Date = () => new Date()
): Promise<T | null> {
  const principal = getAuthenticatedPrincipal(request);
  if (!principal) {
    response.status(401).json({ error: "unauthorized" });
    return null;
  }

  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch {
    response.status(503).json({ error: "platform_finance_unavailable" });
    return null;
  }
  let open = false;
  try {
    await client.query("BEGIN");
    open = true;
    // Platform operations have no tenant context. Cross-tenant financial access
    // is available only through narrowly scoped SECURITY DEFINER functions.
    await client.query("SELECT set_config('app.tenant_id', '', true)");
    await client.query("SELECT set_config('app.user_id', $1, true)", [principal.userId]);
    const decision = await authorizePlatformPermission(client, principal, permission);
    if (!decision.allowed) {
      const reasonCode = decision.reason === "staff_inactive" ? "account_inactive"
        : decision.reason === "permission_missing" ? "permission_missing" : "policy_rejected";
      await client.query(
        "SELECT public.platform_record_authorization_denial($1::uuid, $2, $3)",
        [principal.userId, permission, reasonCode]
      );
      await client.query("COMMIT");
      open = false;
      response.status(404).json({ error: "platform_resource_not_found" });
      return null;
    }
    if ((permission === "platform.finance.payment.verify" ||
         permission === "platform.finance.payment.reject" ||
         permission === "platform.finance.refund.complete") &&
        !isFreshPlatformFinanceMfa(principal.mfaAssurance, mfaPolicy, now())) {
      await client.query("ROLLBACK");
      open = false;
      response.status(403).json({
        error: "mfa_step_up_required",
        stepUpPath: "/auth/login?step_up=platform-finance"
      });
      return null;
    }
    const result = await execute(client);
    await client.query("COMMIT");
    open = false;
    return result;
  } catch (error) {
    if (open) {
      try {
        await client.query("ROLLBACK");
        open = false;
      } catch {
        // Keep open=true so the pool discards a connection with uncertain state.
      }
    }
    const code = (error as { code?: unknown })?.code;
    if (code === "42501") {
      response.status(404).json({ error: "platform_resource_not_found" });
    } else if (code === "22023") {
      response.status(400).json({ error: "invalid_platform_finance_request" });
    } else if (code === "23505") {
      response.status(409).json({ error: "platform_finance_conflict" });
    } else {
      response.status(503).json({ error: "platform_finance_unavailable" });
    }
    return null;
  } finally {
    client.release(open ? new Error("Uncertain platform finance transaction") : undefined);
  }
}


type RefundEvidenceForReconciliation = {
  readonly objectKey: string;
  readonly contentType: string;
  readonly sizeBytes: number;
  readonly sha256: string;
};

async function persistRefundEvidenceCleanup(client: PoolClient, actorUserId: string, evidence: RefundEvidenceForReconciliation, reasonCode: "upload_verification_failed" | "refund_completion_rejected" | "uncertain_commit_reconciliation"): Promise<boolean> {
  const result = await client.query<{ queued: boolean }>(
    `SELECT public.platform_enqueue_refund_evidence_cleanup($1::uuid,$2::uuid,$3::text,$4::text,$5::integer,$6::text,$7::text) AS queued`,
    [actorUserId, evidence.objectKey.split("/")[1], evidence.objectKey, evidence.sha256, evidence.sizeBytes, evidence.contentType, reasonCode]
  );
  return result.rows[0]?.queued === true;
}

/**
 * Resolve an uncertain completion transaction while holding the same
 * transaction-scoped advisory lock used before upload. Delete only when the
 * database confirms absence or proves no evidence row references this exact
 * object key; a referenced mismatch or unavailable state is retained.
 */
async function reconcileUncertainRefundEvidence(
  pool: Pool,
  request: Request,
  evidenceReviewId: string,
  evidence: RefundEvidenceForReconciliation,
  mfaPolicy?: PlatformFinanceMfaPolicy,
  now: () => Date = () => new Date()
): Promise<void> {
  const principal = getAuthenticatedPrincipal(request);
  if (!principal) return;
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch {
    return;
  }
  let open = false;
  try {
    await client.query("BEGIN");
    open = true;
    await client.query("SELECT set_config('app.tenant_id', '', true)");
    await client.query("SELECT set_config('app.user_id', $1, true)", [principal.userId]);
    const decision = await authorizePlatformPermission(client, principal, "platform.finance.refund.complete");
    if (!decision.allowed || !isFreshPlatformFinanceMfa(principal.mfaAssurance, mfaPolicy, now())) {
      await client.query("ROLLBACK");
      open = false;
      return;
    }
    const state = await client.query<{ state: string }>(
      `SELECT public.platform_refund_evidence_reconciliation_state(
         $1::uuid,$2::uuid,$3::text,$4::text,$5::integer,$6::text
       ) AS state`,
      [principal.userId, evidenceReviewId, evidence.objectKey, evidence.sha256,
       evidence.sizeBytes, evidence.contentType]
    );
    if (state.rows[0]?.state === "absent" || state.rows[0]?.state === "unreferenced") {
      const deleted = await deleteRinovyxRefundEvidence(evidence.objectKey);
      if (!deleted) await persistRefundEvidenceCleanup(client, principal.userId, evidence, "uncertain_commit_reconciliation");
    }
    await client.query("COMMIT");
    open = false;
  } catch {
    if (open) {
      try {
        await client.query("ROLLBACK");
        open = false;
      } catch {
        // Discard the connection; never infer a successful reconciliation.
      }
    }
  } finally {
    client.release(open ? new Error("Uncertain refund evidence reconciliation") : undefined);
  }
}

function bodyObject(request: Request): Record<string, unknown> | null {
  const value: unknown = request.body;
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}



function stableRefundOperationId(...parts: readonly string[]): string {
  const chars = createHash("sha256").update(parts.join("\u0000"), "utf8").digest("hex").slice(0, 32).split("");
  chars[12] = "5";
  chars[16] = ((Number.parseInt(chars[16]!, 16) & 0x3) | 0x8).toString(16);
  const value = chars.join("");
  return `${value.slice(0,8)}-${value.slice(8,12)}-${value.slice(12,16)}-${value.slice(16,20)}-${value.slice(20)}`;
}

function headerValue(request: Request, name: string, maxLength: number, pattern: RegExp): string | null {
  const value = request.get(name);
  if (typeof value !== "string" || value.length < 1 || value.length > maxLength ||
      !pattern.test(value) || /[\x00-\x1F\x7F-\x9F]/u.test(value)) return null;
  return value;
}

export function createPlatformFinanceRouter(
  pool: Pool,
  mfaPolicy?: PlatformFinanceMfaPolicy,
  now: () => Date = () => new Date()
): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  if (mfaPolicy !== undefined) validatePlatformFinanceMfaPolicy(mfaPolicy);
  const router = Router();
  // Seller-paid commission reviews and remittance settlements are retired in V1.
  // Buyer-deposit verification and platform-share refunds use the dedicated routes below.
  router.use((request: Request, response: Response, next) => {
    const path = request.path;
    const retired =
      (request.method === "GET" && (
        path === "/finance/commission-reviews" ||
        path === "/finance/settlements" ||
        path === "/finance/payment-submissions"
      )) ||
      path.startsWith("/finance/payment-submissions/");
    if (!retired) { next(); return; }
    if (!getAuthenticatedPrincipal(request)) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    response.status(410).json({ error: "seller_commission_remittance_not_in_v1" });
  });

  router.get("/finance/capabilities", (request: Request, response: Response): void => {
    void withPlatformTransaction(
      pool, request, response, "platform.finance.payment.read",
      async client => {
        const principal = getAuthenticatedPrincipal(request)!;
        const [verify, reject] = await Promise.all([
          authorizePlatformPermission(client, principal, "platform.finance.payment.verify"),
          authorizePlatformPermission(client, principal, "platform.finance.payment.reject")
        ]);
        return { canVerify: verify.allowed, canReject: reject.allowed };
      }
    ).then(capabilities => {
      if (capabilities !== null) response.status(200).json(capabilities);
    });
  });

  router.get("/finance/deposit-declarations", (request: Request, response: Response): void => {
    void withPlatformTransaction(
      pool, request, response, "platform.finance.payment.read",
      async client => {
        const result = await client.query<{ result: unknown }>(
          "SELECT public.platform_list_deposit_payment_declarations($1::uuid, 100) AS result",
          [getAuthenticatedPrincipal(request)!.userId]
        );
        return result.rows[0]?.result ?? [];
      }
    ).then(declarations => {
      if (declarations !== null) response.status(200).json({ declarations });
    });
  });

  router.get("/finance/deposit-declarations/:declarationId", (request: Request, response: Response): void => {
    const id = request.params.declarationId;
    if (typeof id !== "string" || !UUID.test(id)) {
      response.status(400).json({ error: "invalid_deposit_declaration_id" });
      return;
    }
    void withPlatformTransaction(
      pool, request, response, "platform.finance.payment.read",
      async client => {
        const result = await client.query<{ result: Record<string, unknown> | null }>(
          "SELECT public.platform_get_deposit_payment_declaration($1::uuid, $2::uuid) AS result",
          [getAuthenticatedPrincipal(request)!.userId, id]
        );
        return { declaration: result.rows[0]?.result ?? null };
      }
    ).then(value => {
      if (value === null) return;
      if (value.declaration === null || typeof value.declaration !== "object") {
        response.status(404).json({ error: "deposit_declaration_not_found" });
        return;
      }
      response.status(200).json({ declaration: value.declaration });
    });
  });

  router.post("/finance/deposit-declarations/:declarationId/verify", (request: Request, response: Response): void => {
    const id = request.params.declarationId;
    if (typeof id !== "string" || !UUID.test(id)) {
      response.status(400).json({ error: "invalid_deposit_declaration_id" });
      return;
    }
    const body = bodyObject(request);
    if (!body || Object.keys(body).length !== 0) {
      response.status(400).json({ error: "verification_body_must_be_empty" });
      return;
    }
    void withPlatformTransaction(
      pool, request, response, "platform.finance.payment.verify",
      async client => {
        const result = await client.query<{ result: PlatformFunctionResult }>(
          "SELECT public.platform_verify_deposit_payment_declaration($1::uuid, $2::uuid) AS result",
          [getAuthenticatedPrincipal(request)!.userId, id]
        );
        return result.rows[0]?.result ?? { kind: "not_found" };
      },
      mfaPolicy,
      now
    ).then(result => {
      if (result === null) return;
      if (result.kind === "not_found") response.status(404).json({ error: "deposit_declaration_not_found" });
      else if (result.kind === "not_verifiable") response.status(409).json({ error: "deposit_declaration_not_verifiable" });
      else response.status(200).json({ verified: true, idempotent: result.kind === "already_verified" });
    });
  });

  router.post("/finance/deposit-declarations/:declarationId/reject", (request: Request, response: Response): void => {
    const id = request.params.declarationId;
    if (typeof id !== "string" || !UUID.test(id)) {
      response.status(400).json({ error: "invalid_deposit_declaration_id" });
      return;
    }
    const body = bodyObject(request);
    const reason = body?.reason;
    if (!body || Object.keys(body).length !== 1 || typeof reason !== "string" ||
        !reason.trim() || reason.length > 500 || /[\u0000-\u001f\u007f-\u009f]/u.test(reason)) {
      response.status(400).json({ error: "invalid_rejection_reason" });
      return;
    }
    void withPlatformTransaction(
      pool, request, response, "platform.finance.payment.reject",
      async client => {
        const result = await client.query<{ result: PlatformFunctionResult }>(
          "SELECT public.platform_reject_deposit_payment_declaration($1::uuid, $2::uuid, $3::text) AS result",
          [getAuthenticatedPrincipal(request)!.userId, id, reason]
        );
        return result.rows[0]?.result ?? { kind: "not_found" };
      },
      mfaPolicy,
      now
    ).then(result => {
      if (result === null) return;
      if (result.kind === "not_found") response.status(404).json({ error: "deposit_declaration_not_found" });
      else if (result.kind === "not_rejectable") response.status(409).json({ error: "deposit_declaration_not_rejectable" });
      else response.status(200).json({ rejected: true, idempotent: result.kind === "already_rejected" });
    });
  });

  router.post("/finance/buyer-wallet-credit-approvals", (request: Request, response: Response): void => {
    if (!getAuthenticatedPrincipal(request)) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const body = request.body && typeof request.body === "object"
      ? request.body as Record<string, unknown> : {};
    const tenantId = typeof body.tenantId === "string" ? body.tenantId.trim() : "";
    const orderId = typeof body.orderId === "string" ? body.orderId : "";
    const caseId = typeof body.caseId === "string" ? body.caseId : "";
    const reason = typeof body.approvalReason === "string" ? body.approvalReason.trim() : "";
    const idempotencyKey = typeof body.idempotencyKey === "string" ? body.idempotencyKey : "";
    if (!tenantId || tenantId.length > 128 || /[\u0000-\u001f\u007f-\u009f]/u.test(tenantId) ||
        !UUID.test(orderId) || !UUID.test(caseId) ||
        reason.length < 8 || reason.length > 500 || /[\u0000-\u001f\u007f-\u009f]/u.test(reason) ||
        !/^[A-Za-z0-9._:-]{32,128}$/u.test(idempotencyKey)) {
      response.status(400).json({ error: "invalid_buyer_wallet_credit_approval" });
      return;
    }
    void withPlatformTransaction(
      pool, request, response, "platform.finance.refund.complete",
      async client => {
        const actor = getAuthenticatedPrincipal(request)!.userId;
        const result = await client.query<{ result: PlatformFunctionResult & {
          readonly approvalId?: string; readonly amountMinorUnits?: string
        } }>(
          `SELECT public.platform_approve_buyer_wallet_credit(
             $1::uuid,$2::text,$3::uuid,$4::uuid,$5::text,$6::text
           ) AS result`,
          [actor, tenantId, orderId, caseId, reason, idempotencyKey]
        );
        return result.rows[0]?.result ?? { kind: "not_found" };
      },
      mfaPolicy,
      now
    ).then(result => {
      if (result === null) return;
      if (result.kind === "approved" || result.kind === "already_approved") {
        response.status(result.kind === "already_approved" ? 200 : 201).json({
          approvalId: result.approvalId,
          amountMinorUnits: result.amountMinorUnits,
          idempotent: result.kind === "already_approved"
        });
      } else {
        response.status(404).json({ error: "buyer_wallet_credit_approval_not_available" });
      }
    });
  });

  router.get("/finance/refunds",(request:Request,response:Response):void=>{
    const n=Number(request.query.limit??50),limit=Number.isInteger(n)?Math.min(100,Math.max(1,n)):50;
    void withPlatformTransaction(pool,request,response,"platform.finance.refund.complete",async client=>{
      const q=await client.query<{result:unknown}>(
        "SELECT public.platform_list_manual_refunds($1::uuid,$2::integer) AS result",
        [getAuthenticatedPrincipal(request)!.userId,limit]
      );
      return q.rows[0]?.result??[];
    },mfaPolicy,now).then(refunds=>{if(refunds!==null)response.status(200).json({refunds})});
  });
  router.get("/finance/refunds/:orderId/:refundReference",(request:Request,response:Response):void=>{
    const orderId=request.params.orderId,ref=request.params.refundReference;
    if(typeof orderId!=="string"||!UUID.test(orderId)||typeof ref!=="string"||!/^[A-Za-z0-9._:-]{4,96}$/u.test(ref)){
      response.status(400).json({error:"invalid_refund_reference"});return;
    }
    void withPlatformTransaction(pool,request,response,"platform.finance.refund.complete",async client=>{
      const q=await client.query<{result:unknown}>(
        "SELECT public.platform_get_manual_refund($1::uuid,$2::uuid,$3::text) AS result",
        [getAuthenticatedPrincipal(request)!.userId,orderId,ref]
      );
      return {refund:q.rows[0]?.result??null};
    },mfaPolicy,now).then(result=>{
      if(result===null)return;
      if(result.refund===null){response.status(404).json({error:"refund_not_found"});return}
      response.status(200).json({refund:result.refund});
    });
  });

  router.get("/finance/refunds/:orderId/:refundReference/evidence", (request: Request, response: Response): void => {
    const orderId = request.params.orderId;
    const refundReference = request.params.refundReference;
    if (typeof orderId !== "string" || !UUID.test(orderId) ||
        typeof refundReference !== "string" || !/^[A-Za-z0-9._:-]{4,96}$/u.test(refundReference)) {
      response.status(400).json({ error: "invalid_refund_reference" });
      return;
    }

    void withPlatformTransaction(
      pool, request, response, "platform.finance.refund.complete",
      async client => {
        const query = await client.query<{ result: {
          evidenceReviewId: string; objectKey: string; contentType: string; sizeBytes: number; sha256: string;
        } | null }>(
          "SELECT public.platform_read_manual_refund_evidence($1::uuid,$2::uuid,$3::text) AS result",
          [getAuthenticatedPrincipal(request)!.userId, orderId, refundReference]
        );
        return query.rows[0]?.result ?? null;
      },
      mfaPolicy,
      now
    ).then(async evidence => {
      if (evidence === null) {
        if (!response.headersSent) response.status(404).json({ error: "refund_evidence_not_found" });
        return;
      }
      const bytes = await readRinovyxRefundEvidence(
        evidence.objectKey, evidence.sizeBytes, evidence.sha256
      );
      if (!bytes) {
        response.status(503).json({ error: "private_refund_evidence_unavailable" });
        return;
      }
      // Record a successful view only after storage readback and SHA-256
      // verification have completed. Failed reads must not create view events.
      const auditRecorded = await withPlatformTransaction(
        pool, request, response, "platform.finance.refund.complete",
        async client => {
          const audit = await client.query<{ recorded: boolean }>(
            "SELECT public.platform_record_manual_refund_evidence_viewed($1::uuid,$2::uuid) AS recorded",
            [getAuthenticatedPrincipal(request)!.userId, evidence.evidenceReviewId]
          );
          return audit.rows[0]?.recorded === true;
        },
        mfaPolicy,
        now
      );
      if (auditRecorded !== true) {
        if (!response.headersSent) response.status(503).json({ error: "refund_evidence_view_audit_unavailable" });
        return;
      }
      response.set({
        "Content-Type": evidence.contentType,
        "Content-Length": String(bytes.length),
        "Content-Disposition": 'attachment; filename="rinovyx-refund-evidence"',
        "Cache-Control": "no-store",
        "Pragma": "no-cache",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff"
      });
      response.status(200).send(bytes);
    }).catch(() => {
      if (!response.headersSent) response.status(503).json({ error: "private_refund_evidence_unavailable" });
    });
  });

  router.post("/finance/refunds/:orderId/beneficiary", (request: Request, response: Response): void => {
    const orderId = request.params.orderId;
    const body = bodyObject(request);
    if (typeof orderId !== "string" || !UUID.test(orderId) || !body ||
        Object.keys(body).sort().join(",") !== [
          "beneficiaryAccountRef", "buyerConfirmationRef", "confirmationMethod",
          "confirmationReason", "idempotencyKey", "refundReference", "tenantId"
        ].sort().join(",")) {
      response.status(400).json({ error: "invalid_refund_beneficiary_confirmation" });
      return;
    }
    const tenantId = typeof body.tenantId === "string" && /^[A-Za-z0-9._:-]{1,128}$/u.test(body.tenantId)
      ? body.tenantId : null;
    const refundReference = typeof body.refundReference === "string" && /^[A-Za-z0-9._:-]{4,96}$/u.test(body.refundReference)
      ? body.refundReference : null;
    const beneficiaryAccountRef = typeof body.beneficiaryAccountRef === "string" &&
      /^(?:masked|bankref):[A-Za-z0-9._-]{4,96}$/u.test(body.beneficiaryAccountRef) ? body.beneficiaryAccountRef : null;
    const confirmationMethod = ["authenticated_portal", "verified_support_call", "verified_email"].includes(String(body.confirmationMethod))
      ? String(body.confirmationMethod) : null;
    const buyerConfirmationRef = typeof body.buyerConfirmationRef === "string" &&
      /^[A-Za-z0-9._:-]{32,128}$/u.test(body.buyerConfirmationRef) ? body.buyerConfirmationRef : null;
    const confirmationReason = typeof body.confirmationReason === "string" &&
      body.confirmationReason.trim().length >= 8 && body.confirmationReason.length <= 500 &&
      !/[\x00-\x1F\x7F-\x9F]/u.test(body.confirmationReason)
      ? body.confirmationReason.trim() : null;
    const idempotencyKey = typeof body.idempotencyKey === "string" &&
      /^[A-Za-z0-9._:-]{32,128}$/u.test(body.idempotencyKey) ? body.idempotencyKey : null;
    if (!tenantId || !refundReference || !beneficiaryAccountRef || !confirmationMethod ||
        !buyerConfirmationRef || !confirmationReason || !idempotencyKey) {
      response.status(400).json({ error: "invalid_refund_beneficiary_confirmation_fields" });
      return;
    }

    void withPlatformTransaction(
      pool, request, response, "platform.finance.refund.complete",
      async client => {
        const result = await client.query<{ result: PlatformFunctionResult }>(
          `SELECT public.platform_record_manual_refund_beneficiary(
             $1::uuid, $2::uuid, $3::text, $4::uuid, $5::text,
             $6::text, $7::text, $8::text, $9::text, $10::text
           ) AS result`,
          [
            getAuthenticatedPrincipal(request)!.userId, stableRefundOperationId("beneficiary", tenantId, orderId, refundReference, idempotencyKey), tenantId, orderId,
            refundReference, beneficiaryAccountRef, confirmationMethod,
            buyerConfirmationRef, confirmationReason, idempotencyKey
          ]
        );
        return result.rows[0]?.result ?? { kind: "not_found" };
      },
      mfaPolicy,
      now
    ).then(result => {
      if (result === null) return;
      if (result.kind === "not_found") {
        response.status(404).json({ error: "refund_not_found" });
      } else if (result.kind === "refund_not_pending") {
        response.status(409).json({ error: "refund_not_pending" });
      } else if (result.kind === "confirmed" || result.kind === "already_confirmed") {
        response.status(result.kind === "already_confirmed" ? 200 : 201).json({
          confirmed: true,
          idempotent: result.kind === "already_confirmed",
          confirmationId: result.confirmationId
        });
      } else {
        response.status(409).json({ error: "refund_beneficiary_not_confirmable" });
      }
    });
  });

  router.post(
    "/finance/refunds/:orderId/complete",
    (request: Request, response: Response, next): void => {
      if (!getAuthenticatedPrincipal(request)) {
        response.status(401).json({ error: "unauthorized" });
        return;
      }
      next();
    },
    express.raw({
      type: ["application/pdf", "image/jpeg", "image/png", "image/webp"],
      limit: "5mb",
      inflate: false
    }),
    (request: Request, response: Response): void => {
      const orderId = request.params.orderId;
      if (typeof orderId !== "string" || !UUID.test(orderId)) {
        response.status(400).json({ error: "invalid_order_id" });
        return;
      }
      if (!Buffer.isBuffer(request.body)) {
        response.status(400).json({ error: "refund_bank_evidence_required" });
        return;
      }
      const refundReference = headerValue(request, "x-rinovyx-refund-reference", 96, /^[A-Za-z0-9._:-]{4,96}$/u);
      const bankTransactionId = headerValue(request, "x-rinovyx-bank-transaction-id", 128, /^[A-Za-z0-9._:-]{4,128}$/u);
      const bankSettledAt = headerValue(request, "x-rinovyx-bank-settled-at", 40, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/u);
      const beneficiaryAccountRef = headerValue(request, "x-rinovyx-beneficiary-account-ref", 128, /^(?:masked|bankref):[A-Za-z0-9._-]{4,96}$/u);
      const transferReference = headerValue(request, "x-rinovyx-transfer-reference", 128, /^[A-Za-z0-9._:-]{4,128}$/u);
      const reviewReason = headerValue(request, "x-rinovyx-review-reason", 500, /^[^\x00-\x1F\x7F-\x9F]{8,500}$/u);
      const idempotencyKey = headerValue(request, "idempotency-key", 128, /^[A-Za-z0-9._:-]{32,128}$/u);
      const amount = headerValue(request, "x-rinovyx-refund-amount-minor-units", 19, /^[1-9][0-9]{0,18}$/u);
      const currency = headerValue(request, "x-rinovyx-currency-code", 3, /^[A-Z]{3}$/u);
      const tenantId = headerValue(request, "x-rinovyx-tenant-id", 128, /^[A-Za-z0-9._:-]{1,128}$/u);
      const settledDate = bankSettledAt ? new Date(bankSettledAt) : null;
      let amountValid = false;
      try {
        amountValid = amount !== null && BigInt(amount) <= 9223372036854775807n;
      } catch { amountValid = false; }
      if (!refundReference || !bankTransactionId || !bankSettledAt || !settledDate ||
          !Number.isFinite(settledDate.getTime()) || settledDate.getTime() > now().getTime() + 300_000 ||
          !beneficiaryAccountRef || !transferReference || !reviewReason || !idempotencyKey ||
          !amountValid || !currency || !tenantId) {
        response.status(400).json({ error: "invalid_refund_bank_evidence_metadata" });
        return;
      }
      const contentType = request.get("content-type")?.split(";")[0]?.trim().toLowerCase();
      if (!contentType || !["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(contentType)) {
        response.status(415).json({ error: "unsupported_refund_evidence_type" });
        return;
      }

      const evidenceReviewId = stableRefundOperationId("evidence", tenantId, orderId, refundReference, idempotencyKey);
      void (async () => {
        let storedEvidence: Awaited<ReturnType<typeof storeRinovyxRefundEvidence>> = null;
        const result = await withPlatformTransaction(
          pool, request, response, "platform.finance.refund.complete",
          async client => {
            // Keep the global lock order consistent with direct database completion:
            // order row -> tenant-scoped idempotency key -> deterministic evidence ID.
            const lockedOrder = await client.query<{ locked: boolean }>(
              "SELECT public.platform_lock_refund_order($1::uuid, $2::text, $3::uuid) AS locked",
              [getAuthenticatedPrincipal(request)!.userId, tenantId, orderId]
            );
            if (lockedOrder.rows[0]?.locked !== true) return { kind: "not_found" };

            // A tenant-scoped key serializes reuse across orders as well as retries.
            await client.query(
              "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
              [`${tenantId}:${idempotencyKey}`]
            );

            // Serialize upload, completion and uncertain-outcome reconciliation by
            // deterministic evidence ID. The lock is held until transaction end.
            await client.query(
              "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
              [evidenceReviewId]
            );
            storedEvidence = await storeRinovyxRefundEvidence(
              evidenceReviewId, request.body as Buffer, contentType
            );
            if (!storedEvidence) {
              // A failed HEAD verification may still leave an uploaded object.
              // Reconcile against any previously committed retry before cleanup.
              const bytes = request.body as Buffer;
              if (bytes.length >= 12 && bytes.length <= 5 * 1024 * 1024) {
                const expectedSha256 = createHash("sha256").update(bytes).digest("hex");
                const expectedObjectKey = `refund-evidence/${evidenceReviewId}/${expectedSha256}`;
                const state = await client.query<{ state: string }>(
                  `SELECT public.platform_refund_evidence_reconciliation_state(
                     $1::uuid,$2::uuid,$3::text,$4::text,$5::integer,$6::text
                   ) AS state`,
                  [getAuthenticatedPrincipal(request)!.userId, evidenceReviewId,
                   expectedObjectKey, expectedSha256, bytes.length, contentType]
                );
                if (state.rows[0]?.state === "absent" || state.rows[0]?.state === "unreferenced") {
                  const deleted = await deleteRinovyxRefundEvidence(expectedObjectKey);
                  if (!deleted) await persistRefundEvidenceCleanup(
                    client, getAuthenticatedPrincipal(request)!.userId,
                    { objectKey: expectedObjectKey, sha256: expectedSha256, sizeBytes: bytes.length, contentType },
                    "upload_verification_failed"
                  );
                  return { kind: "storage_unavailable", cleanupPending: !deleted };
                }
              }
              return { kind: "storage_unavailable" };
            }

            const dbResult = await client.query<{ result: PlatformFunctionResult }>(
              `SELECT public.platform_complete_manual_refund(
                 $1::uuid, $2::uuid, $3::text, $4::uuid, $5::text, $6::text,
                 $7::text, $8::integer, $9::text, $10::text, $11::timestamptz,
                 $12::text, $13::text, $14::bigint, $15::text, $16::text, $17::text
               ) AS result`,
              [
                getAuthenticatedPrincipal(request)!.userId, evidenceReviewId,
                tenantId, orderId, refundReference,
                storedEvidence.objectKey, storedEvidence.contentType, storedEvidence.sizeBytes, storedEvidence.sha256,
                bankTransactionId, settledDate, beneficiaryAccountRef, transferReference,
                amount, currency, reviewReason, idempotencyKey
              ]
            );
            const outcome = dbResult.rows[0]?.result ?? { kind: "not_found" };
            if (outcome.kind !== "completed" && outcome.kind !== "already_completed") {
              const state = await client.query<{ state: string }>(
                `SELECT public.platform_refund_evidence_reconciliation_state(
                   $1::uuid,$2::uuid,$3::text,$4::text,$5::integer,$6::text
                 ) AS state`,
                [getAuthenticatedPrincipal(request)!.userId, storedEvidence.objectKey.split("/")[1],
                 storedEvidence.objectKey, storedEvidence.sha256, storedEvidence.sizeBytes, storedEvidence.contentType]
              );
              if (state.rows[0]?.state === "absent" || state.rows[0]?.state === "unreferenced") {
                const deleted = await deleteRinovyxRefundEvidence(storedEvidence.objectKey);
                if (!deleted) await persistRefundEvidenceCleanup(
                  client, getAuthenticatedPrincipal(request)!.userId, storedEvidence, "refund_completion_rejected"
                );
                return { ...outcome, cleanupPending: !deleted };
              }
              return outcome;
            }
            return outcome;
          },
          mfaPolicy,
          now
        );

        if (result === null) {
          // A null result is not proof of rollback. Reconcile by exact evidence ID,
          // object key, digest, size and content type before any compensating delete.
          if (storedEvidence) {
            await reconcileUncertainRefundEvidence(
              pool, request, evidenceReviewId, storedEvidence, mfaPolicy, now
            );
          }
          return;
        }
        if ("cleanupPending" in result && result.cleanupPending === true) {
          response.status(503).json({ error: "refund_evidence_cleanup_pending" });
        } else if (result.kind === "storage_unavailable") {
          response.status(503).json({ error: "private_refund_evidence_storage_unavailable" });
        } else if (result.kind === "not_found") {
          response.status(404).json({ error: "refund_not_found" });
        } else if (result.kind === "refund_not_eligible" ||
                   result.kind === "refund_not_pending" ||
                   result.kind === "refund_beneficiary_unconfirmed") {
          response.status(409).json({ error: result.kind });
        } else if (result.kind === "completed" || result.kind === "already_completed") {
          response.status(result.kind === "already_completed" ? 200 : 201).json({
            completed: true,
            idempotent: result.kind === "already_completed",
            evidenceReviewId: result.evidenceReviewId ?? evidenceReviewId,
            ledgerEventId: result.ledgerEventId
          });
        } else {
          response.status(409).json({ error: "refund_not_completable" });
        }
      })().catch(() => {
        if (!response.headersSent) response.status(503).json({ error: "platform_finance_unavailable" });
      });
    }
  );

  router.get("/finance/buyer-fee-cash-declarations", (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Pragma", "no-cache");
    if (!getAuthenticatedPrincipal(request)) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    if (!BUYER_FEE_CASH_REVIEW_ENABLED) {
      response.status(503).json({ error: "buyer_fee_cash_review_not_enabled" });
      return;
    }
    void withPlatformTransaction(
      pool, request, response, "platform.finance.payment.read",
      async client => {
        const result = await client.query<{ declarations: unknown }>(
          "SELECT public.platform_list_buyer_fee_cash_declarations(100) AS declarations"
        );
        if (!Array.isArray(result.rows[0]?.declarations)) {
          throw new Error("Invalid persisted buyer fee cash declaration queue");
        }
        return result.rows[0]!.declarations;
      }
    ).then(declarations => {
      if (declarations !== null) response.status(200).json({ declarations });
    });
  });

  const reviewBuyerFeeCashDeclaration = (
    decision: "verify" | "reject",
    permission: "platform.finance.payment.verify" | "platform.finance.payment.reject"
  ) => (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Pragma", "no-cache");
    if (!getAuthenticatedPrincipal(request)) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const declarationId = request.params.declarationId;
    const body = bodyObject(request);
    const reason = body?.reason;
    if (typeof declarationId !== "string" || !UUID.test(declarationId) ||
        !body || Object.keys(body).length !== 1 || typeof reason !== "string" ||
        reason.trim().length < 1 || reason.length > 500 ||
        /[\u0000-\u001f\u007f-\u009f]/u.test(reason)) {
      response.status(400).json({ error: "invalid_fee_cash_declaration_review" });
      return;
    }
    if (!BUYER_FEE_CASH_REVIEW_ENABLED) {
      response.status(503).json({ error: "buyer_fee_cash_review_not_enabled" });
      return;
    }
    void withPlatformTransaction(
      pool, request, response, permission,
      async client => {
        const result = await client.query<{ result: PlatformFunctionResult | null }>(
          "SELECT public.platform_review_buyer_fee_cash_declaration($1::uuid,$2::text,$3::text) AS result",
          [declarationId, decision, reason.trim()]
        );
        return result.rows[0]?.result ?? { kind: "not_found" };
      },
      mfaPolicy,
      now
    ).then(result => {
      if (result === null) return;
      if (result.kind === "not_found") response.status(404).json({ error: "fee_cash_declaration_not_found" });
      else if (result.kind === "not_verifiable") response.status(409).json({ error: "fee_cash_declaration_not_verifiable" });
      else if (result.kind === "order_not_eligible") response.status(409).json({ error: "fee_cash_order_not_eligible" });
      else if (result.kind === "already_verified") response.status(200).json({ verified: true, idempotent: true });
      else if (result.kind === "verified") response.status(200).json({ verified: true, idempotent: false });
      else if (result.kind === "rejected") response.status(200).json({ rejected: true });
      else response.status(409).json({ error: "fee_cash_declaration_review_conflict" });
    });
  };

  router.post(
    "/finance/buyer-fee-cash-declarations/:declarationId/verify",
    reviewBuyerFeeCashDeclaration("verify", "platform.finance.payment.verify")
  );
  router.post(
    "/finance/buyer-fee-cash-declarations/:declarationId/reject",
    reviewBuyerFeeCashDeclaration("reject", "platform.finance.payment.reject")
  );

  return router;
}
