import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool, PoolClient } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { authorizePlatformPermission, type PlatformPermission } from "../security/platform-authorization.js";
import { isFreshPlatformFinanceMfa, validatePlatformFinanceMfaPolicy, type PlatformFinanceMfaPolicy } from "../security/mfa-assurance.js";
import type { PlatformFinanceMfaAssertion, PlatformFinanceMfaAssertionIssuer } from "../security/platform-finance-mfa-assertion.js";
import type { RinovyxMediaDependencies } from "../storage/rinovyx-media-dependencies.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

type PlatformFinanceAssertionScope = Readonly<{ operation: string; resourceId: string | null }>;

type PlatformFunctionResult = {
  readonly kind: string;
  readonly statementId?: string;
};

async function withPlatformTransaction<T>(
  pool: Pool,
  request: Request,
  response: Response,
  permission: PlatformPermission,
  assertionScope: PlatformFinanceAssertionScope | null,
  execute: (client: PoolClient, assertion: PlatformFinanceMfaAssertion | null) => Promise<T>,
  mfaPolicy?: PlatformFinanceMfaPolicy,
  now: () => Date = () => new Date(),
  assertionIssuer?: PlatformFinanceMfaAssertionIssuer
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
    // Every cross-tenant finance read and every payment-review mutation
    // requires a fresh MFA step-up. This includes payment details, settlement
    // lists, capabilities, buyer receipts/instructions and receipt content.
    if ((permission === "platform.finance.payment.read" ||
         permission === "platform.finance.settlement.read" ||
         permission === "platform.finance.payment.verify" ||
         permission === "platform.finance.payment.reject" ||
         permission === "platform.finance.buyer.payment.read" ||
         permission === "platform.finance.buyer.payment.verify" ||
         permission === "platform.finance.buyer.payment.reject") &&
        !isFreshPlatformFinanceMfa(principal.mfaAssurance, mfaPolicy, now())) {
      await client.query("ROLLBACK");
      open = false;
      response.status(403).json({
        error: "mfa_step_up_required",
        stepUpPath: "/auth/login?step_up=platform-finance"
      });
      return null;
    }
    let assertion: PlatformFinanceMfaAssertion | null = null;
    if (assertionScope) {
      if (!assertionIssuer) {
        await client.query("ROLLBACK");
        open = false;
        response.status(503).json({ error: "platform_finance_unavailable" });
        return null;
      }
      const transaction = await client.query<{ transaction_id: string; backend_pid: number }>(
        "SELECT pg_current_xact_id()::text AS transaction_id, pg_backend_pid() AS backend_pid"
      );
      const binding = transaction.rows[0];
      if (!binding || typeof binding.transaction_id !== "string" ||
          !Number.isSafeInteger(binding.backend_pid) || binding.backend_pid < 1) {
        throw new Error("Finance transaction binding unavailable.");
      }
      assertion = assertionIssuer.issue({
        principal,
        permission,
        operation: assertionScope.operation,
        resourceId: assertionScope.resourceId,
        transactionId: binding.transaction_id,
        backendPid: binding.backend_pid
      });
    }
    const result = await execute(client, assertion);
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
    } else {
      response.status(503).json({ error: "platform_finance_unavailable" });
    }
    return null;
  } finally {
    client.release(open ? new Error("Uncertain platform finance transaction") : undefined);
  }
}

function bodyObject(request: Request): Record<string, unknown> | null {
  const value: unknown = request.body;
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function paymentId(request: Request, response: Response): string | null {
  const value = request.params.paymentSubmissionId;
  if (typeof value !== "string" || !UUID.test(value)) {
    response.status(400).json({ error: "invalid_payment_submission_id" });
    return null;
  }
  return value;
}

export function createPlatformFinanceRouter(
  pool: Pool,
  mfaPolicy?: PlatformFinanceMfaPolicy,
  now: () => Date = () => new Date(),
  media?: RinovyxMediaDependencies,
  assertionIssuer?: PlatformFinanceMfaAssertionIssuer
): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  if (mfaPolicy !== undefined) validatePlatformFinanceMfaPolicy(mfaPolicy);
  const router = Router();

  router.get("/finance/buyer-payment-instructions", (request: Request, response: Response): void => {
    void withPlatformTransaction(
      pool, request, response, "platform.finance.buyer.payment.read",
      { operation: "platform_list_seller_payment_instructions", resourceId: null },
      async (client, assertion) => {
        const signed = assertion!;
        const result = await client.query<{ result: unknown }>(
          "SELECT public.platform_list_seller_payment_instructions($1::uuid, $2::text, $3::text) AS result",
          [getAuthenticatedPrincipal(request)!.userId, signed.payload, signed.signature]
        );
        return result.rows[0]?.result ?? [];
      }, mfaPolicy, now, assertionIssuer
    ).then(instructions => {
      if (instructions !== null) response.status(200).json({ instructions });
    });
  });

  router.post("/finance/buyer-payment-instructions/:paymentInstructionId/verify", (request: Request, response: Response): void => {
    const id = request.params.paymentInstructionId;
    if (typeof id !== "string" || !UUID.test(id)) {
      response.status(400).json({ error: "invalid_payment_instruction_id" }); return;
    }
    const body = bodyObject(request);
    if (!body || Object.keys(body).length !== 0) {
      response.status(400).json({ error: "verification_body_must_be_empty" }); return;
    }
    void withPlatformTransaction(
      pool, request, response, "platform.finance.buyer.payment.verify",
      { operation: "platform_review_seller_payment_instruction.verify", resourceId: id },
      async (client, assertion) => {
        const signed = assertion!;
        const result = await client.query<{ result: { kind: string; status?: string } }>(
          "SELECT public.platform_review_seller_payment_instruction($1::uuid, $2::uuid, 'verify', NULL, $3::text, $4::text) AS result",
          [getAuthenticatedPrincipal(request)!.userId, id, signed.payload, signed.signature]
        );
        return result.rows[0]?.result ?? { kind: "not_found" };
      }, mfaPolicy, now, assertionIssuer
    ).then(result => {
      if (result === null) return;
      if (result.kind === "not_found") response.status(404).json({ error: "payment_instruction_not_found" });
      else if (result.kind === "not_pending") response.status(409).json({ error: "payment_instruction_not_pending", status: result.status });
      else if (result.kind === "actor_conflict") response.status(409).json({ error: "independent_reviewer_required" });
      else response.status(200).json({ status: "verified" });
    });
  });

  router.post("/finance/buyer-payment-instructions/:paymentInstructionId/reject", (request: Request, response: Response): void => {
    const id = request.params.paymentInstructionId;
    if (typeof id !== "string" || !UUID.test(id)) {
      response.status(400).json({ error: "invalid_payment_instruction_id" }); return;
    }
    const body = bodyObject(request);
    const reason = body?.reason;
    if (!body || Object.keys(body).length !== 1 || typeof reason !== "string" ||
        reason.trim().length < 3 || reason.trim().length > 500 || /[\u0000-\u001f\u007f-\u009f]/u.test(reason)) {
      response.status(400).json({ error: "invalid_rejection_reason" }); return;
    }
    void withPlatformTransaction(
      pool, request, response, "platform.finance.buyer.payment.reject",
      { operation: "platform_review_seller_payment_instruction.reject", resourceId: id },
      async (client, assertion) => {
        const signed = assertion!;
        const result = await client.query<{ result: { kind: string; status?: string } }>(
          "SELECT public.platform_review_seller_payment_instruction($1::uuid, $2::uuid, 'reject', $3, $4::text, $5::text) AS result",
          [getAuthenticatedPrincipal(request)!.userId, id, reason.trim(), signed.payload, signed.signature]
        );
        return result.rows[0]?.result ?? { kind: "not_found" };
      }, mfaPolicy, now, assertionIssuer
    ).then(result => {
      if (result === null) return;
      if (result.kind === "not_found") response.status(404).json({ error: "payment_instruction_not_found" });
      else if (result.kind === "not_pending") response.status(409).json({ error: "payment_instruction_not_pending", status: result.status });
      else if (result.kind === "actor_conflict") response.status(409).json({ error: "independent_reviewer_required" });
      else response.status(200).json({ status: "rejected" });
    });
  });


  router.get("/finance/buyer-payment-receipts", (request: Request, response: Response): void => {
    void withPlatformTransaction(
      pool, request, response, "platform.finance.buyer.payment.read",
      { operation: "platform_list_buyer_payment_receipts", resourceId: null },
      async (client, assertion) => {
        const signed = assertion!;
        const result = await client.query<{ result: unknown }>(
          "SELECT public.platform_list_buyer_payment_receipts($1::uuid, $2::text, $3::text) AS result",
          [getAuthenticatedPrincipal(request)!.userId, signed.payload, signed.signature]
        );
        return result.rows[0]?.result ?? [];
      }, mfaPolicy, now, assertionIssuer
    ).then(receipts => {
      if (receipts !== null) response.status(200).json({ receipts });
    });
  });

  router.get("/finance/buyer-payment-receipts/:receiptId/content", (request: Request, response: Response): void => {
    const id = request.params.receiptId;
    if (typeof id !== "string" || !UUID.test(id)) {
      response.status(400).json({ error: "invalid_buyer_receipt_id" }); return;
    }
    if (!getAuthenticatedPrincipal(request)) {
      response.status(401).json({ error: "unauthorized" }); return;
    }
    void withPlatformTransaction(
      pool, request, response, "platform.finance.buyer.payment.read",
      { operation: "platform_get_buyer_receipt_content_ref", resourceId: id },
      async (client, assertion) => {
        if (!media) return { unavailable: true as const };
        const signed = assertion!;
        const result = await client.query<{ result: { objectKey: string; mimeType: string; byteSize: number } | null }>(
          "SELECT public.platform_get_buyer_receipt_content_ref($1::uuid, $2::uuid, $3::text, $4::text) AS result",
          [getAuthenticatedPrincipal(request)!.userId, id, signed.payload, signed.signature]
        );
        return result.rows[0]?.result ?? null;
      }, mfaPolicy, now, assertionIssuer
    ).then(reference => {
      if (reference === null) {
        if (!response.headersSent) response.status(404).json({ error: "buyer_receipt_not_found" });
        return;
      }
      if ("unavailable" in reference || !media) {
        response.status(503).set("Cache-Control", "no-store, private")
          .json({ error: "buyer_receipt_storage_unavailable" });
        return;
      }
      const mediaStore = media.store;
      response.status(200).set({
        "Content-Type": reference.mimeType,
        "Content-Length": String(reference.byteSize),
        "Content-Disposition": "attachment",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox; default-src 'none'"
      });
      const stream = mediaStore.openClean(reference.objectKey);
      stream.on("error", () => {
        if (!response.headersSent) response.status(503).end();
        else response.destroy();
      });
      stream.pipe(response);
    });
  });

  router.post("/finance/buyer-payment-receipts/:receiptId/verify", (request: Request, response: Response): void => {
    const id = request.params.receiptId;
    if (typeof id !== "string" || !UUID.test(id)) {
      response.status(400).json({ error: "invalid_buyer_receipt_id" }); return;
    }
    const body = bodyObject(request);
    if (!body || Object.keys(body).length !== 0) {
      response.status(400).json({ error: "verification_body_must_be_empty" }); return;
    }
    const correlationId = randomUUID();
    void withPlatformTransaction(
      pool, request, response, "platform.finance.buyer.payment.verify",
      { operation: "platform_review_buyer_payment_receipt.verify", resourceId: id },
      async (client, assertion) => {
        const signed = assertion!;
        const result = await client.query<{ result: { kind: string; paymentStatus?: string } }>(
          "SELECT public.platform_review_buyer_payment_receipt($1::uuid,$2::uuid,'verify',NULL,$3::uuid,$4::text,$5::text) AS result",
          [getAuthenticatedPrincipal(request)!.userId, id, correlationId, signed.payload, signed.signature]
        );
        return result.rows[0]?.result ?? { kind: "not_found" };
      }, mfaPolicy, now, assertionIssuer
    ).then(result => {
      if (result === null) return;
      if (result.kind === "not_found") response.status(404).json({ error: "buyer_receipt_not_found" });
      else if (result.kind === "not_pending") response.status(409).json({ error: "buyer_receipt_not_pending" });
      else if (result.kind === "actor_conflict") response.status(409).json({ error: "independent_reviewer_required" });
      else response.status(200).json({ status: "verified", paymentStatus: result.paymentStatus ?? "verified" });
    });
  });

  router.post("/finance/buyer-payment-receipts/:receiptId/reject", (request: Request, response: Response): void => {
    const id = request.params.receiptId;
    if (typeof id !== "string" || !UUID.test(id)) {
      response.status(400).json({ error: "invalid_buyer_receipt_id" }); return;
    }
    const body = bodyObject(request);
    const reason = body?.reason;
    if (!body || Object.keys(body).length !== 1 || typeof reason !== "string" ||
        reason.trim().length < 3 || reason.trim().length > 500 || /[\u0000-\u001f\u007f-\u009f]/u.test(reason)) {
      response.status(400).json({ error: "invalid_rejection_reason" }); return;
    }
    const correlationId = randomUUID();
    void withPlatformTransaction(
      pool, request, response, "platform.finance.buyer.payment.reject",
      { operation: "platform_review_buyer_payment_receipt.reject", resourceId: id },
      async (client, assertion) => {
        const signed = assertion!;
        const result = await client.query<{ result: { kind: string; paymentStatus?: string } }>(
          "SELECT public.platform_review_buyer_payment_receipt($1::uuid,$2::uuid,'reject',$3,$4::uuid,$5::text,$6::text) AS result",
          [getAuthenticatedPrincipal(request)!.userId, id, reason.trim(), correlationId, signed.payload, signed.signature]
        );
        return result.rows[0]?.result ?? { kind: "not_found" };
      }, mfaPolicy, now, assertionIssuer
    ).then(result => {
      if (result === null) return;
      if (result.kind === "not_found") response.status(404).json({ error: "buyer_receipt_not_found" });
      else if (result.kind === "not_pending") response.status(409).json({ error: "buyer_receipt_not_pending" });
      else if (result.kind === "actor_conflict") response.status(409).json({ error: "independent_reviewer_required" });
      else response.status(200).json({ status: "rejected", paymentStatus: result.paymentStatus ?? "rejected" });
    });
  });

  router.get("/finance/settlements", (request: Request, response: Response): void => {
    void withPlatformTransaction(
      pool, request, response, "platform.finance.settlement.read",
      { operation: "platform_list_settlements", resourceId: null },
      async (client, assertion) => {
        const signed = assertion!;
        const result = await client.query<{ result: unknown }>(
          "SELECT public.platform_list_settlements($1::uuid, $2::text, $3::text) AS result",
          [getAuthenticatedPrincipal(request)!.userId, signed.payload, signed.signature]
        );
        return result.rows[0]?.result ?? [];
      }, mfaPolicy, now, assertionIssuer
    ).then(settlements => {
      if (settlements !== null) response.status(200).json({ settlements });
    });
  });

  router.get("/finance/capabilities", (request: Request, response: Response): void => {
    void withPlatformTransaction(
      pool, request, response, "platform.finance.payment.read",
      null,
      async client => {
        const principal = getAuthenticatedPrincipal(request)!;
        const [verify, reject, verifyBuyer, rejectBuyer] = await Promise.all([
          authorizePlatformPermission(client, principal, "platform.finance.payment.verify"),
          authorizePlatformPermission(client, principal, "platform.finance.payment.reject"),
          authorizePlatformPermission(client, principal, "platform.finance.buyer.payment.verify"),
          authorizePlatformPermission(client, principal, "platform.finance.buyer.payment.reject")
        ]);
        return {
          canVerify: verify.allowed,
          canReject: reject.allowed,
          canVerifyBuyerPayments: verifyBuyer.allowed,
          canRejectBuyerPayments: rejectBuyer.allowed
        };
      }, mfaPolicy, now
    ).then(capabilities => {
      if (capabilities !== null) response.status(200).json(capabilities);
    });
  });

  router.get("/finance/payment-submissions", (request: Request, response: Response): void => {
    void withPlatformTransaction(
      pool, request, response, "platform.finance.payment.read",
      { operation: "platform_list_payment_submissions", resourceId: null },
      async (client, assertion) => {
        const signed = assertion!;
        const result = await client.query<{ result: unknown }>(
          "SELECT public.platform_list_payment_submissions($1::uuid, $2::text, $3::text) AS result",
          [getAuthenticatedPrincipal(request)!.userId, signed.payload, signed.signature]
        );
        return result.rows[0]?.result ?? [];
      }, mfaPolicy, now, assertionIssuer
    ).then(submissions => {
      if (submissions !== null) response.status(200).json({ submissions });
    });
  });

  router.get("/finance/payment-submissions/:paymentSubmissionId", (request: Request, response: Response): void => {
    const id = paymentId(request, response);
    if (!id) return;
    void withPlatformTransaction(
      pool, request, response, "platform.finance.payment.read",
      { operation: "platform_get_payment_submission", resourceId: id },
      async (client, assertion) => {
        const signed = assertion!;
        const result = await client.query<{ result: Record<string, unknown> | null }>(
          "SELECT public.platform_get_payment_submission($1::uuid, $2::uuid, $3::text, $4::text) AS result",
          [getAuthenticatedPrincipal(request)!.userId, id, signed.payload, signed.signature]
        );
        return { submission: result.rows[0]?.result ?? null };
      }, mfaPolicy, now, assertionIssuer
    ).then(value => {
      if (value === null) return;
      if (value.submission === null || typeof value.submission !== "object") {
        response.status(404).json({ error: "payment_submission_not_found" });
        return;
      }
      response.status(200).json({ submission: value.submission });
    });
  });

  router.post("/finance/payment-submissions/:paymentSubmissionId/verify", (request: Request, response: Response): void => {
    const id = paymentId(request, response);
    if (!id) return;
    const body = bodyObject(request);
    if (!body || Object.keys(body).length !== 0) {
      response.status(400).json({ error: "verification_body_must_be_empty" });
      return;
    }
    void withPlatformTransaction(
      pool, request, response, "platform.finance.payment.verify",
      { operation: "platform_verify_payment", resourceId: id },
      async (client, assertion) => {
        const signed = assertion!;
        const result = await client.query<{ result: PlatformFunctionResult }>(
          "SELECT public.platform_verify_payment($1::uuid, $2::uuid, $3::text, $4::text) AS result",
          [getAuthenticatedPrincipal(request)!.userId, id, signed.payload, signed.signature]
        );
        return result.rows[0]?.result ?? { kind: "not_found" };
      },
      mfaPolicy,
      now,
      assertionIssuer
    ).then(result => {
      if (result === null) return;
      if (result.kind === "not_found") {
        response.status(404).json({ error: "payment_submission_not_found" });
      } else if (result.kind === "not_verifiable") {
        response.status(409).json({ error: "payment_submission_not_verifiable" });
      } else {
        response.status(200).json({
          verified: true,
          idempotent: result.kind === "already_verified",
          statementId: result.statementId
        });
      }
    });
  });

  router.post("/finance/payment-submissions/:paymentSubmissionId/reject", (request: Request, response: Response): void => {
    const id = paymentId(request, response);
    if (!id) return;
    const body = bodyObject(request);
    const reason = body?.reason;
    if (!body || Object.keys(body).length !== 1 || typeof reason !== "string" ||
        !reason.trim() || reason.length > 500 || /[\u0000-\u001f\u007f-\u009f]/u.test(reason)) {
      response.status(400).json({ error: "invalid_rejection_reason" });
      return;
    }
    void withPlatformTransaction(
      pool, request, response, "platform.finance.payment.reject",
      { operation: "platform_reject_payment", resourceId: id },
      async (client, assertion) => {
        const signed = assertion!;
        const result = await client.query<{ result: PlatformFunctionResult }>(
          "SELECT public.platform_reject_payment($1::uuid, $2::uuid, $3, $4::text, $5::text) AS result",
          [getAuthenticatedPrincipal(request)!.userId, id, reason, signed.payload, signed.signature]
        );
        return result.rows[0]?.result ?? { kind: "not_found" };
      },
      mfaPolicy,
      now,
      assertionIssuer
    ).then(result => {
      if (result === null) return;
      if (result.kind === "not_found") {
        response.status(404).json({ error: "payment_submission_not_found" });
      } else if (result.kind === "not_rejectable") {
        response.status(409).json({ error: "payment_submission_not_rejectable" });
      } else {
        response.status(200).json({ rejected: true, idempotent: result.kind === "already_rejected" });
      }
    });
  });

  return router;
}
