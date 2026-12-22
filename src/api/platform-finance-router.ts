import { Router, type Request, type Response } from "express";
import type { Pool, PoolClient } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { authorizePlatformPermission, type PlatformPermission } from "../security/platform-authorization.js";
import { isFreshPlatformFinanceMfa, validatePlatformFinanceMfaPolicy, type PlatformFinanceMfaPolicy } from "../security/mfa-assurance.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

type PlatformFunctionResult = {
  readonly kind: string;
  readonly statementId?: string;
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
         permission === "platform.finance.payment.reject") &&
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
  now: () => Date = () => new Date()
): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  if (mfaPolicy !== undefined) validatePlatformFinanceMfaPolicy(mfaPolicy);
  const router = Router();

  router.get("/finance/commission-reviews", (request: Request, response: Response): void => {
    void withPlatformTransaction(
      pool, request, response, "platform.finance.settlement.read",
      async client => {
        const result = await client.query<{ result: unknown }>(
          "SELECT public.platform_list_due_commission_reviews($1::uuid) AS result",
          [getAuthenticatedPrincipal(request)!.userId]
        );
        return result.rows[0]?.result ?? [];
      }
    ).then(reviews => {
      if (reviews !== null) response.status(200).json({ reviews });
    });
  });

  router.get("/finance/settlements", (request: Request, response: Response): void => {
    void withPlatformTransaction(
      pool, request, response, "platform.finance.settlement.read",
      async client => {
        const result = await client.query<{ result: unknown }>(
          "SELECT public.platform_list_settlements($1::uuid) AS result",
          [getAuthenticatedPrincipal(request)!.userId]
        );
        return result.rows[0]?.result ?? [];
      }
    ).then(settlements => {
      if (settlements !== null) response.status(200).json({ settlements });
    });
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

  /**
   * Records a manual deposit refund after the authorized finance operator has
   * actually transferred the money back to the buyer outside the platform.
   */
  router.post("/finance/deposit-refunds/:orderId/record", (request: Request, response: Response): void => {
    const orderId = request.params.orderId;
    if (typeof orderId !== "string" || !UUID.test(orderId)) {
      response.status(400).json({ error: "invalid_order_id" });
      return;
    }
    const body = bodyObject(request);
    const refundReference = body?.refundReference;
    if (!body || Object.keys(body).length !== 1 || typeof refundReference !== "string" ||
        !/^[A-Za-z0-9._:-]{4,96}$/u.test(refundReference)) {
      response.status(400).json({ error: "invalid_refund_reference" });
      return;
    }
    void withPlatformTransaction(
      pool, request, response, "platform.finance.payment.verify",
      async client => {
        const result = await client.query<{ result: PlatformFunctionResult & {
          readonly currencyCode?: string;
          readonly amountMinorUnits?: string;
        } }>(
          "SELECT public.platform_record_rinovyx_deposit_refund($1::uuid, $2::uuid, $3::text) AS result",
          [getAuthenticatedPrincipal(request)!.userId, orderId, refundReference]
        );
        return result.rows[0]?.result ?? { kind: "not_found" };
      },
      mfaPolicy,
      now
    ).then(result => {
      if (result === null) return;
      if (result.kind === "not_found") response.status(404).json({ error: "deposit_refund_not_found" });
      else if (result.kind === "not_refundable") response.status(409).json({ error: "seller_return_confirmation_required" });
      else if (result.kind === "refund_pending") response.status(409).json({ error: "deposit_refund_pending" });
      else response.status(200).json({
        refunded: true,
        idempotent: result.kind === "already_refunded",
        currencyCode: result.currencyCode ?? null,
        amountMinorUnits: result.amountMinorUnits ?? null
      });
    });
  });

  router.get("/finance/payment-submissions", (request: Request, response: Response): void => {
    void withPlatformTransaction(
      pool, request, response, "platform.finance.payment.read",
      async client => {
        const result = await client.query<{ result: unknown }>(
          "SELECT public.platform_list_payment_submissions($1::uuid) AS result",
          [getAuthenticatedPrincipal(request)!.userId]
        );
        return result.rows[0]?.result ?? [];
      }
    ).then(submissions => {
      if (submissions !== null) response.status(200).json({ submissions });
    });
  });

  router.get("/finance/payment-submissions/:paymentSubmissionId", (request: Request, response: Response): void => {
    const id = paymentId(request, response);
    if (!id) return;
    void withPlatformTransaction(
      pool, request, response, "platform.finance.payment.read",
      async client => {
        const result = await client.query<{ result: Record<string, unknown> | null }>(
          "SELECT public.platform_get_payment_submission($1::uuid, $2::uuid) AS result",
          [getAuthenticatedPrincipal(request)!.userId, id]
        );
        return { submission: result.rows[0]?.result ?? null };
      }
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
      async client => {
        const result = await client.query<{ result: PlatformFunctionResult }>(
          "SELECT public.platform_verify_payment($1::uuid, $2::uuid) AS result",
          [getAuthenticatedPrincipal(request)!.userId, id]
        );
        return result.rows[0]?.result ?? { kind: "not_found" };
      },
      mfaPolicy,
      now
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
      async client => {
        const result = await client.query<{ result: PlatformFunctionResult }>(
          "SELECT public.platform_reject_payment($1::uuid, $2::uuid, $3) AS result",
          [getAuthenticatedPrincipal(request)!.userId, id, reason]
        );
        return result.rows[0]?.result ?? { kind: "not_found" };
      },
      mfaPolicy,
      now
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
