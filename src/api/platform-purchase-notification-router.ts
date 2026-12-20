import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool, PoolClient } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { authorizePlatformPermission } from "../security/platform-authorization.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const NOTIFICATION_PERMISSION = "platform.purchase.notification.read" as const;

async function executePlatformNotificationOperation<T>(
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
    response.status(503).json({ error: "platform_notifications_unavailable" });
    return null;
  }

  let transactionOpen = false;
  try {
    await client.query("BEGIN");
    transactionOpen = true;
    await client.query("SELECT set_config('app.tenant_id', '', true)");
    await client.query("SELECT set_config('app.user_id', $1, true)", [principal.userId]);

    const authorization = await authorizePlatformPermission(client, principal, NOTIFICATION_PERMISSION);
    if (!authorization.allowed) {
      const reason = authorization.reason === "staff_inactive" ? "account_inactive"
        : authorization.reason === "permission_missing" ? "permission_missing" : "policy_rejected";
      await client.query(
        "SELECT public.platform_record_authorization_denial($1::uuid, $2, $3)",
        [principal.userId, NOTIFICATION_PERMISSION, reason]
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
      response.status(400).json({ error: "invalid_platform_notification_request" });
    } else {
      response.status(503).json({ error: "platform_notifications_unavailable" });
    }
    return null;
  } finally {
    client.release(transactionOpen ? new Error("Uncertain platform notification transaction") : undefined);
  }
}

/** Authenticated, recipient-scoped platform purchase notifications. */
export function createPlatformPurchaseNotificationRouter(pool: Pool): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }

  const router = Router();
  router.use((_request: Request, response: Response, next): void => {
    response.set("Cache-Control", "no-store");
    response.set("X-Content-Type-Options", "nosniff");
    next();
  });

  router.get("/purchase-notifications", (request: Request, response: Response): void => {
    const rawLimit = request.query.limit;
    let limit = 50;
    if (rawLimit !== undefined) {
      if (typeof rawLimit !== "string" || !/^(?:[1-9]|[1-9][0-9]|100)$/u.test(rawLimit)) {
        response.status(400).json({ error: "invalid_platform_notification_limit" });
        return;
      }
      limit = Number(rawLimit);
    }

    void executePlatformNotificationOperation(
      pool, request, response,
      async (client, actorUserId, correlationId) => {
        const result = await client.query<{ result: { notifications?: unknown[]; unreadCount?: number } | null }>(
          "SELECT public.platform_list_purchase_notifications($1::uuid, $2::integer, $3::uuid) AS result",
          [actorUserId, limit, correlationId]
        );
        return result.rows[0]?.result ?? { notifications: [], unreadCount: 0 };
      }
    ).then(value => {
      if (value !== null) response.status(200).json(value);
    });
  });

  router.post("/purchase-notifications/:notificationId/read", (request: Request, response: Response): void => {
    const notificationId = request.params.notificationId;
    if (typeof notificationId !== "string" || !UUID.test(notificationId)) {
      response.status(400).json({ error: "invalid_platform_notification_id" });
      return;
    }
    const body: unknown = request.body;
    if (body !== undefined && body !== null &&
        (typeof body !== "object" || Array.isArray(body) || Object.keys(body).length > 0)) {
      response.status(400).json({ error: "notification_read_body_must_be_empty" });
      return;
    }

    void executePlatformNotificationOperation(
      pool, request, response,
      async (client, actorUserId, correlationId) => {
        const result = await client.query<{ result: { status?: string; readAt?: string } | null }>(
          "SELECT public.platform_mark_purchase_notification_read($1::uuid, $2::uuid, $3::uuid) AS result",
          [actorUserId, notificationId, correlationId]
        );
        return result.rows[0]?.result ?? { status: "not_found" };
      }
    ).then(value => {
      if (value === null) return;
      if (value.status === "not_found") {
        response.status(404).json({ error: "platform_notification_not_found" });
        return;
      }
      response.status(200).json(value);
    });
  });

  return router;
}
