import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool, PoolClient } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { authorizePlatformPermission } from "../security/platform-authorization.js";

const CASE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const CASE_REVIEW_PERMISSION = "platform.customer.case.read" as const;

async function executePlatformCaseRead<T>(
  pool: Pool,
  request: Request,
  response: Response,
  operation: (client: PoolClient, actorUserId: string, correlationId: string) => Promise<T>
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
    response.status(503).json({ error: "platform_case_review_unavailable" });
    return null;
  }

  let transactionOpen = false;
  try {
    await client.query("BEGIN");
    transactionOpen = true;
    await client.query("SELECT set_config('app.tenant_id', '', true)");
    await client.query("SELECT set_config('app.user_id', $1, true)", [principal.userId]);

    const authorization = await authorizePlatformPermission(client, principal, CASE_REVIEW_PERMISSION);
    if (!authorization.allowed) {
      const reason = authorization.reason === "staff_inactive" ? "account_inactive"
        : authorization.reason === "permission_missing" ? "permission_missing" : "policy_rejected";
      await client.query(
        "SELECT public.platform_record_authorization_denial($1::uuid, $2, $3)",
        [principal.userId, CASE_REVIEW_PERMISSION, reason]
      );
      await client.query("COMMIT");
      transactionOpen = false;
      response.status(404).json({ error: "platform_resource_not_found" });
      return null;
    }

    const result = await operation(client, principal.userId, randomUUID());
    await client.query("COMMIT");
    transactionOpen = false;
    return result;
  } catch (error) {
    if (transactionOpen) {
      try {
        await client.query("ROLLBACK");
        transactionOpen = false;
      } catch {
        // Keep transactionOpen true so the pool discards a connection with uncertain state.
      }
    }
    const code = (error as { code?: unknown })?.code;
    if (code === "42501") {
      response.status(404).json({ error: "platform_resource_not_found" });
    } else if (code === "22023") {
      response.status(400).json({ error: "invalid_platform_case_review_request" });
    } else {
      response.status(503).json({ error: "platform_case_review_unavailable" });
    }
    return null;
  } finally {
    client.release(transactionOpen ? new Error("Uncertain platform case review transaction") : undefined);
  }
}

/** Read-only, audited platform customer-case inspection. No adjudication or financial mutations. */
export function createPlatformCaseReviewRouter(pool: Pool): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();
  // Case metadata is sensitive operational data; never permit intermediary/browser caching.
  router.use((_request: Request, response: Response, next): void => {
    response.set("Cache-Control", "no-store");
    response.set("X-Content-Type-Options", "nosniff");
    next();
  });

  router.get("/customer-cases", (request: Request, response: Response): void => {
    const rawLimit = request.query.limit;
    let limit = 50;
    if (rawLimit !== undefined) {
      if (typeof rawLimit !== "string" || !/^(?:[1-9]|[1-9][0-9]|100)$/u.test(rawLimit)) {
        response.status(400).json({ error: "invalid_customer_case_limit" });
        return;
      }
      limit = Number(rawLimit);
    }

    void executePlatformCaseRead(pool, request, response, async (client, actorUserId, correlationId) => {
      const result = await client.query<{ result: { cases?: unknown[] } | null }>(
        "SELECT public.platform_list_customer_cases($1::uuid, $2::integer, $3::uuid) AS result",
        [actorUserId, limit, correlationId]
      );
      return result.rows[0]?.result?.cases ?? [];
    }).then(cases => {
      if (cases !== null) response.status(200).json({ cases });
    });
  });

  router.get("/customer-cases/:caseId", (request: Request, response: Response): void => {
    const caseId = request.params.caseId;
    if (typeof caseId !== "string" || !CASE_ID.test(caseId)) {
      response.status(400).json({ error: "invalid_customer_case_id" });
      return;
    }

    void executePlatformCaseRead(pool, request, response, async (client, actorUserId, correlationId) => {
      const result = await client.query<{ result: Record<string, unknown> | null }>(
        "SELECT public.platform_get_customer_case($1::uuid, $2::uuid, $3::uuid) AS result",
        [actorUserId, caseId, correlationId]
      );
      return result.rows[0]?.result ?? null;
    }).then(customerCase => {
      if (customerCase === null) {
        if (!response.headersSent) response.status(404).json({ error: "customer_case_not_found" });
        return;
      }
      response.status(200).json({ customerCase });
    });
  });

  return router;
}
