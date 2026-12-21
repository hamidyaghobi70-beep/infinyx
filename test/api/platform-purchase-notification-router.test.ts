import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createPlatformPurchaseNotificationRouter } from "../../src/api/platform-purchase-notification-router.js";
import { markVerifiedWebSession } from "../../src/core/verified-web-session.js";
import { createWebSessionAuthenticatedPrincipal } from "../../src/core/authenticated-principal.js";

const USER_ID = "10000000-0000-4000-8000-000000000001";
const NOTIFICATION_ID = "10000000-0000-4000-8000-000000000099";
const NOW = new Date("2026-12-21T10:00:00.000Z");

function principal() {
  const session = markVerifiedWebSession({
    userId: USER_ID,
    issuer: "https://identity.infinyx.test",
    subject: "platform-finance-viewer",
    idleExpiresAt: new Date(NOW.getTime() + 60_000),
    absoluteExpiresAt: new Date(NOW.getTime() + 300_000),
    mfaAssurance: {
      authTime: Math.floor(NOW.getTime() / 1000),
      acr: "urn:rinovyx:loa:2",
      amr: ["pwd", "otp"]
    }
  });
  return createWebSessionAuthenticatedPrincipal(session, "infinyx-api", NOW);
}

function appWith(pool: { connect: ReturnType<typeof vi.fn>; query: ReturnType<typeof vi.fn> }, authenticated = true) {
  const app = express();
  app.use((_, response, next) => {
    if (authenticated) response.locals.authenticatedPrincipal = principal();
    next();
  });
  app.use(express.json());
  app.use(createPlatformPurchaseNotificationRouter(pool as never));
  return app;
}

describe("platform verified-purchase notification API", () => {
  it("rejects unauthenticated reads before acquiring a database connection", async () => {
    const pool = { connect: vi.fn(), query: vi.fn() };
    const response = await request(appWith(pool, false)).get("/purchase-notifications");
    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "unauthorized" });
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("rejects invalid limits before acquiring a database connection", async () => {
    const pool = { connect: vi.fn(), query: vi.fn() };
    const response = await request(appWith(pool)).get("/purchase-notifications?limit=101");
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_platform_notification_limit" });
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("returns only the database-authorized recipient feed with unread count", async () => {
    const notification = {
      notificationId: NOTIFICATION_ID,
      sourceEventId: "10000000-0000-4000-8000-000000000098",
      type: "rinovyx.deposit.verified",
      schemaVersion: 1,
      tenantId: "tenant-a",
      orderId: "10000000-0000-4000-8000-000000000002",
      depositAmountMinorUnits: 70000,
      currencyCode: "IRR",
      verifiedAt: "2026-12-21T09:00:00.000Z",
      createdAt: "2026-12-21T09:00:00.000Z",
      readAt: null
    };
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("platform_check_permission")) return { rows: [{ decision: "allowed" }], rowCount: 1 };
        if (sql.includes("platform_list_purchase_notifications")) {
          return { rows: [{ result: { notifications: [notification], unreadCount: 1 } }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
      release: vi.fn()
    };
    const pool = { connect: vi.fn(async () => client), query: vi.fn() };

    const response = await request(appWith(pool))
      .get("/purchase-notifications?limit=25&tenantId=attacker-selected-tenant");

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.body).toEqual({ notifications: [notification], unreadCount: 1 });
    expect(client.query).toHaveBeenCalledWith(
      "SELECT public.platform_list_purchase_notifications($1::uuid, $2::integer, $3::uuid) AS result",
      [USER_ID, 25, expect.any(String)]
    );
    expect(client.query).toHaveBeenCalledWith("SELECT set_config('app.tenant_id', '', true)");
    expect(client.query).toHaveBeenCalledWith("COMMIT");
    expect(client.release).toHaveBeenCalledOnce();
  });

  it("audits missing platform permission and returns a non-enumerating response", async () => {
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("platform_check_permission")) return { rows: [{ decision: "permission_missing" }], rowCount: 1 };
        return { rows: [], rowCount: 0 };
      }),
      release: vi.fn()
    };
    const pool = { connect: vi.fn(async () => client), query: vi.fn() };

    const response = await request(appWith(pool)).get("/purchase-notifications");

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "platform_resource_not_found" });
    expect(client.query).toHaveBeenCalledWith(
      "SELECT public.platform_record_authorization_denial($1::uuid, $2, $3)",
      [USER_ID, "platform.purchase.notification.read", "permission_missing"]
    );
    expect(client.query).toHaveBeenCalledWith("COMMIT");
  });

  it("validates notification identifiers and rejects unexpected mutation payloads", async () => {
    const pool = { connect: vi.fn(), query: vi.fn() };
    const malformed = await request(appWith(pool)).post("/purchase-notifications/not-a-uuid/read");
    expect(malformed.status).toBe(400);
    expect(malformed.body).toEqual({ error: "invalid_platform_notification_id" });
    const extraBody = await request(appWith(pool))
      .post(`/purchase-notifications/${NOTIFICATION_ID}/read`)
      .send({ recipientUserId: "attacker" });
    expect(extraBody.status).toBe(400);
    expect(extraBody.body).toEqual({ error: "notification_read_body_must_be_empty" });
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("marks only the authenticated recipient's notification as read", async () => {
    const readAt = "2026-12-21T10:00:00.000Z";
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("platform_check_permission")) return { rows: [{ decision: "allowed" }], rowCount: 1 };
        if (sql.includes("platform_mark_purchase_notification_read")) {
          return { rows: [{ result: { status: "read", readAt } }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
      release: vi.fn()
    };
    const pool = { connect: vi.fn(async () => client), query: vi.fn() };

    const response = await request(appWith(pool))
      .post(`/purchase-notifications/${NOTIFICATION_ID}/read`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "read", readAt });
    expect(client.query).toHaveBeenCalledWith(
      "SELECT public.platform_mark_purchase_notification_read($1::uuid, $2::uuid, $3::uuid) AS result",
      [USER_ID, NOTIFICATION_ID, expect.any(String)]
    );
    expect(client.query).toHaveBeenCalledWith("COMMIT");
  });

  it("does not reveal notifications belonging to another recipient", async () => {
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("platform_check_permission")) return { rows: [{ decision: "allowed" }], rowCount: 1 };
        if (sql.includes("platform_mark_purchase_notification_read")) {
          return { rows: [{ result: { status: "not_found" } }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
      release: vi.fn()
    };
    const pool = { connect: vi.fn(async () => client), query: vi.fn() };
    const response = await request(appWith(pool))
      .post(`/purchase-notifications/${NOTIFICATION_ID}/read`);
    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "platform_notification_not_found" });
  });
});
