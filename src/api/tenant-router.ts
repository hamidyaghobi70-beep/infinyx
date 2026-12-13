import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool, PoolClient } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { createSecurityAuditEvent } from "../security/security-audit.js";
import { getCurrencyMetadata } from "../money/iso4217.js";
import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import {
  TenantAuthorizationError,
  TenantPersistenceError
} from "../persistence/tenant-transaction.js";
import { PostgresSecurityAuditSink } from "../security/postgres-security-audit-sink.js";
import { runAuthorizedTenantOperation } from "../security/authorized-tenant-operation.js";

interface TenantProfileRow {
  readonly id: string;
  readonly name: string;
}

interface TenantMemberRow {
  readonly membership_id: string;
  readonly user_id: string;
  readonly role: "owner" | "admin" | "manager" | "editor" | "viewer";
  readonly status: "active" | "suspended" | "removed";
  readonly generation: number;
  readonly version: string | number;
}

interface TenantMemberSummaryRow {
  readonly role: "owner" | "admin" | "manager" | "editor" | "viewer";
  readonly status: "active" | "suspended" | "removed";
}

const TENANT_ID_MAX_LENGTH = 256;
const MEMBERSHIP_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

class InvalidSellerReferralCodeError extends Error {}

function readTenantSelector(request: Request, response: Response): string | null {
  const tenantId = request.query.tenantId;
  if (typeof tenantId !== "string" || tenantId.trim().length === 0 ||
      tenantId.length > TENANT_ID_MAX_LENGTH ||
      /[\u0000-\u001f\u007f-\u009f]/u.test(tenantId)) {
    response.status(400).json({ error: "invalid_tenant_selector" });
    return null;
  }
  return tenantId;
}

function handleOperationError(response: Response, error: unknown): void {
  if (error instanceof TenantAuthorizationError) {
    response.status(404).json({ error: "tenant_not_found" });
    return;
  }
  if (error instanceof TenantPersistenceError) {
    response.status(503).json({ error: "tenant_service_unavailable" });
    return;
  }
  response.status(500).json({ error: "internal_error" });
}

/**
 * Tenant profile and membership governance routes. Mount only behind
 * createAuthenticatedApiApp's session-authentication middleware.
 */
export function createTenantRouter(pool: Pool): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }

  const router = Router();
  const tenantPool = createTenantSqlPool(pool);
  const auditSink = new PostgresSecurityAuditSink(pool);

  router.post("/tenant", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }

    const body = request.body as Record<string, unknown> | undefined;
    const allowed = new Set(["name", "timezone", "currencyCode", "referralCode"]);
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).some(key => !allowed.has(key))) {
      response.status(400).json({ error: "invalid_tenant" });
      return;
    }
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const timezone = body.timezone === undefined ? "UTC" : body.timezone;
    if (name.length < 1 || name.length > 160 ||
        /[\u0000-\u001f\u007f-\u009f]/u.test(name)) {
      response.status(400).json({ error: "invalid_tenant_name" });
      return;
    }
    if (typeof timezone !== "string" || timezone.length < 1 || timezone.length > 128) {
      response.status(400).json({ error: "invalid_store_timezone" });
      return;
    }
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    } catch {
      response.status(400).json({ error: "invalid_store_timezone" });
      return;
    }
    const referralCode = body.referralCode === undefined
      ? null
      : typeof body.referralCode === "string" && /^[A-F0-9]{16,24}$/u.test(body.referralCode)
        ? body.referralCode : undefined;
    if (referralCode === undefined) {
      response.status(400).json({ error: "invalid_seller_referral_code" });
      return;
    }
    const currencyCode = typeof body.currencyCode === "string"
      ? body.currencyCode.trim().toUpperCase() : "";
    let currency: ReturnType<typeof getCurrencyMetadata>;
    try {
      currency = getCurrencyMetadata(currencyCode);
    } catch {
      response.status(400).json({ error: "invalid_store_currency" });
      return;
    }

    const tenantId = randomUUID();
    const correlationId = randomUUID();
    void (async () => {
      let client: PoolClient;
      try {
        client = await pool.connect();
      } catch {
        response.status(503).json({ error: "tenant_service_unavailable" });
        return;
      }

      let transactionOpen = false;
      let destroyClient = false;
      try {
        await client.query("BEGIN");
        transactionOpen = true;
        await client.query("SELECT set_config('app.user_id', $1, true)", [principal.userId]);
        // The existing tenant RLS policy requires the target tenant context
        // before INSERT; setting it afterwards makes first-time onboarding fail closed.
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
        await client.query(
          "INSERT INTO tenants (id, name, timezone, currency_code, currency_minor_unit_exponent) VALUES ($1, $2, $3, $4, $5)",
          [tenantId, name, timezone, currency.code, currency.minorUnitExponent]
        );
        await client.query(
          `INSERT INTO tenant_memberships (tenant_id, user_id, internal_user_id, role)
           VALUES ($1, $2::text, $3::uuid, 'owner')`,
          [tenantId, principal.userId, principal.userId]
        );
        if (referralCode !== null) {
          const referral = await client.query<{ recorded: boolean }>(
            "SELECT public.rinovyx_record_seller_referral_signup($1, $2, $3::uuid) AS recorded",
            [referralCode, tenantId, principal.userId]
          );
          if (referral.rows[0]?.recorded !== true) throw new InvalidSellerReferralCodeError();
        }

        const event = createSecurityAuditEvent({
          type: "privileged.action",
          outcome: "succeeded",
          correlationId,
          actorUserId: principal.userId,
          tenantId,
          resourceType: "tenant",
          resourceId: tenantId
        });
        await client.query(
          `INSERT INTO security_audit_events
             (event_id, event_type, outcome, correlation_id, actor_user_id,
              tenant_id, resource_type, resource_id, occurred_at)
           VALUES ($1::uuid, $2, $3, $4::uuid, $5::uuid, $6, $7, $8, $9)`,
          [event.eventId, event.type, event.outcome, event.correlationId,
           event.actorUserId, event.tenantId, event.resourceType,
           event.resourceId, event.occurredAt]
        );

        await client.query("COMMIT");
        transactionOpen = false;
        response.status(201).json({ tenantId, role: "owner" });
      } catch (error) {
        if (transactionOpen) {
          try {
            await client.query("ROLLBACK");
          } catch {
            destroyClient = true;
          }
        } else {
          destroyClient = true;
        }
        if (error instanceof InvalidSellerReferralCodeError) {
          response.status(400).json({ error: "invalid_seller_referral_code" });
        } else {
          response.status(503).json({ error: "tenant_service_unavailable" });
        }
      } finally {
        try {
          client.release(
            destroyClient ? new Error("Discarding an uncertain PostgreSQL client.") : undefined
          );
        } catch {
          // Preserve the transaction result.
        }
      }
    })();
  });

  router.get("/tenant/profile", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const tenantId = readTenantSelector(request, response);
    if (!tenantId) return;

    void runAuthorizedTenantOperation({
      pool: tenantPool,
      principal,
      tenantId,
      resourceTenantId: tenantId,
      permission: "tenant.read",
      audit: { sink: auditSink, correlationId: randomUUID() },
      execute: async transaction => {
        const rows = await transaction.query<TenantProfileRow>(
          "SELECT id, name FROM tenants WHERE id = $1",
          [tenantId]
        );
        return rows[0] ?? null;
      }
    }).then(profile => {
      if (!profile) {
        response.status(404).json({ error: "tenant_not_found" });
        return;
      }
      response.status(200).json({ tenant: profile });
    }).catch(error => handleOperationError(response, error));
  });

  router.get("/tenant/members", (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Pragma", "no-cache");
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const tenantId = readTenantSelector(request, response);
    if (!tenantId) return;

    void runAuthorizedTenantOperation({
      pool: tenantPool,
      principal,
      tenantId,
      resourceTenantId: tenantId,
      permission: "tenant.members.read",
      audit: { sink: auditSink, correlationId: randomUUID() },
      execute: async transaction => transaction.query<TenantMemberSummaryRow>(
        `SELECT DISTINCT ON (user_id) role, status
           FROM tenant_memberships
          WHERE tenant_id = $1
          ORDER BY user_id, generation DESC`,
        [tenantId]
      )
    }).then(members => {
      response.status(200).json({
        members: members.map(member => ({
          role: member.role,
          status: member.status
        }))
      });
    }).catch(error => handleOperationError(response, error));
  });

  router.patch("/tenant/members/:membershipId/status", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const tenantId = readTenantSelector(request, response);
    if (!tenantId) return;

    const membershipId = request.params.membershipId;
    if (typeof membershipId !== "string" || !MEMBERSHIP_ID_PATTERN.test(membershipId)) {
      response.status(400).json({ error: "invalid_membership_id" });
      return;
    }
    const requestedStatus = (request.body as { status?: unknown } | undefined)?.status;
    if (requestedStatus !== "active" && requestedStatus !== "suspended" && requestedStatus !== "removed") {
      response.status(400).json({ error: "invalid_membership_status" });
      return;
    }

    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool,
      principal,
      tenantId,
      resourceTenantId: tenantId,
      permission: "tenant.members.manage",
      audit: { sink: auditSink, correlationId },
      execute: async transaction => {
        const targetRows = await transaction.query<TenantMemberRow>(
          `SELECT target.membership_id::text AS membership_id,
                  target.user_id::text AS user_id,
                  target.role, target.status, target.generation, target.version
             FROM tenant_memberships AS target
            WHERE target.tenant_id = $1
              AND target.membership_id = $2::uuid
              AND target.generation = (
                SELECT MAX(latest.generation)
                  FROM tenant_memberships AS latest
                 WHERE latest.tenant_id = target.tenant_id
                   AND latest.user_id = target.user_id
              )
            FOR UPDATE OF target`,
          [tenantId, membershipId]
        );
        const target = targetRows[0];
        if (!target) return { outcome: "not_found" as const };
        if (target.role === "owner" || target.user_id === principal.userId) {
          await transaction.query(
            `INSERT INTO tenant_membership_audit_events
               (tenant_id, actor_user_id, target_user_id, target_membership_id,
                requested_status, previous_status, outcome, reason_code, correlation_id)
             VALUES ($1, $2, $3, $4::uuid, $5, $6, 'denied', $7, $8::uuid)`,
            [tenantId, principal.userId, target.user_id, membershipId, requestedStatus,
             target.status, target.role === "owner" ? "owner_governance_required" : "self_change_denied",
             correlationId]
          );
          return { outcome: "denied" as const };
        }
        if (target.status === requestedStatus) {
          await transaction.query(
            `INSERT INTO tenant_membership_audit_events
               (tenant_id, actor_user_id, target_user_id, target_membership_id,
                requested_status, previous_status, outcome, reason_code, correlation_id)
             VALUES ($1, $2, $3, $4::uuid, $5, $6, 'noop', 'already_in_requested_state', $7::uuid)`,
            [tenantId, principal.userId, target.user_id, membershipId,
             requestedStatus, target.status, correlationId]
          );
          return { outcome: "noop" as const };
        }
        const allowedTransition =
          (target.status === "active" && (requestedStatus === "suspended" || requestedStatus === "removed")) ||
          (target.status === "suspended" && (requestedStatus === "active" || requestedStatus === "removed"));
        if (!allowedTransition) {
          await transaction.query(
            `INSERT INTO tenant_membership_audit_events
               (tenant_id, actor_user_id, target_user_id, target_membership_id,
                requested_status, previous_status, outcome, reason_code, correlation_id)
             VALUES ($1, $2, $3, $4::uuid, $5, $6, 'denied', 'invalid_lifecycle_transition', $7::uuid)`,
            [tenantId, principal.userId, target.user_id, membershipId,
             requestedStatus, target.status, correlationId]
          );
          return { outcome: "denied" as const };
        }

        // The deferred database trigger requires this successful audit row
        // to exist in the same transaction as the lifecycle update.
        await transaction.query(
          `INSERT INTO tenant_membership_audit_events
             (tenant_id, actor_user_id, target_user_id, target_membership_id,
              requested_status, previous_status, outcome, reason_code, correlation_id)
           VALUES ($1, $2, $3, $4::uuid, $5, $6, 'succeeded', 'membership_lifecycle_updated', $7::uuid)`,
          [tenantId, principal.userId, target.user_id, membershipId,
           requestedStatus, target.status, correlationId]
        );
        const updated = await transaction.query<{ membership_id: string }>(
          `UPDATE tenant_memberships
              SET status = $1, status_changed_at = now(), status_changed_by = $2,
                  status_change_correlation_id = $3::uuid, version = version + 1
            WHERE tenant_id = $4 AND membership_id = $5::uuid AND version = $6
          RETURNING membership_id::text AS membership_id`,
          [requestedStatus, principal.userId, correlationId, tenantId, membershipId, target.version]
        );
        if (updated.length !== 1) {
          throw new TenantPersistenceError();
        }
        return { outcome: "updated" as const };
      }
    }).then(result => {
      if (result.outcome === "not_found") {
        response.status(404).json({ error: "membership_not_found" });
      } else if (result.outcome === "denied") {
        response.status(403).json({ error: "membership_change_denied" });
      } else {
        response.status(200).json({ status: result.outcome });
      }
    }).catch(error => handleOperationError(response, error));
  });

  return router;
}
