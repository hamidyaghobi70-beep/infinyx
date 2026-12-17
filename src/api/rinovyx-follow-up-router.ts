import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import { MerchantSuspendedError, TenantAuthorizationError, TenantPersistenceError } from "../persistence/tenant-transaction.js";
import { PostgresSecurityAuditSink } from "../security/postgres-security-audit-sink.js";
import { runAuthorizedTenantOperation } from "../security/authorized-tenant-operation.js";
import { recordSecurityAuditEvent } from "../security/security-audit.js";
import {
  RinovyxMarketingRecoveryCapabilityUnavailableError,
  type RinovyxMarketingRecoveryCapabilityPort
} from "../core/rinovyx-marketing-recovery-capability.js";

type FollowUpStatus = "open" | "completed" | "cancelled";
interface FollowUpRow {
  readonly follow_up_id: string;
  readonly customer_id: string;
  readonly title: string;
  readonly due_at: Date | string;
  readonly notes: string | null;
  readonly status: FollowUpStatus;
  readonly completed_at: Date | string | null;
  readonly created_at: Date | string;
  readonly updated_at: Date | string;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/u;
const OFFSET_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/u;

function tenantSelector(request: Request, response: Response): string | null {
  const value = request.query.tenantId;
  if (typeof value !== "string" || !value.trim() || value.length > 256 || CONTROL_CHARACTERS.test(value)) {
    response.status(400).json({ error: "invalid_tenant_selector" });
    return null;
  }
  return value;
}
function bodyObject(request: Request): Record<string, unknown> | null {
  const value: unknown = request.body;
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function text(value: unknown, max: number): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== "string") return undefined;
  const result = value.trim();
  return !result || result.length > max || CONTROL_CHARACTERS.test(result) ? undefined : result;
}
function dateTime(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const match = OFFSET_DATE_TIME.exec(value);
  if (!match) return undefined;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  const hour = Number(value.slice(11, 13));
  const minute = Number(value.slice(14, 16));
  const second = Number(value.slice(17, 19));
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const monthDays = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const daysInMonth = month >= 1 && month <= 12 ? (monthDays[month - 1] ?? 0) : 0;
  if (day < 1 || day > daysInMonth || hour > 23 || minute > 59 || second > 59) return undefined;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString();
}
function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}
function serialize(row: FollowUpRow) {
  return {
    followUpId: row.follow_up_id,
    customerId: row.customer_id,
    title: row.title,
    dueAt: iso(row.due_at),
    notes: row.notes,
    status: row.status,
    completedAt: row.completed_at === null ? null : iso(row.completed_at),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at)
  };
}
function fail(response: Response, error: unknown): void {
  if (error instanceof MerchantSuspendedError) response.status(423).json({ error: "merchant_suspended" });
  else if (error instanceof TenantAuthorizationError) response.status(404).json({ error: "tenant_not_found" });
  else if (error instanceof TenantPersistenceError) response.status(503).json({ error: "tenant_service_unavailable" });
  else if (error instanceof RinovyxMarketingRecoveryCapabilityUnavailableError) response.status(503).json({ error: "recovery_capability_unavailable" });
  else response.status(500).json({ error: "internal_error" });
}

/**
 * Internal-only follow-up records. due_at is an instant; clients display it using
 * the Store's configured timezone. No email, push, SMS, social message or worker is triggered.
 */
export function createRinovyxFollowUpRouter(
  pool: Pool,
  recoveryCapability?: RinovyxMarketingRecoveryCapabilityPort
): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();
  const tenantPool = createTenantSqlPool(pool);
  const auditSink = new PostgresSecurityAuditSink(pool);

  router.post("/marketing/agent/recovery/suggest", (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantSelector(request, response);
    if (!tenantId) return;
    if (!recoveryCapability) {
      response.status(503).json({ error: "recovery_capability_unavailable" });
      return;
    }
    const body = bodyObject(request);
    if (!body || Object.keys(body).length !== 1 ||
        typeof body.customerId !== "string" || !UUID_PATTERN.test(body.customerId)) {
      response.status(400).json({ error: "invalid_acquisition_agent_request" });
      return;
    }
    const customerId = body.customerId;
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "customer.read", audit: { sink: auditSink, correlationId },
      execute: async transaction => {
        const rows = await transaction.query<{
          name: string; record_type: "lead" | "customer"; source: "manual" | "instagram" | "website" | "referral" | "other" | "unknown";
          created_at: Date | string; open_follow_up_count: number; last_completed_follow_up_at: Date | string | null;
          has_order: boolean;
        }>(
          `SELECT c.name, c.record_type, c.source, c.created_at,
                  (SELECT count(*)::int FROM customer_follow_ups f
                    WHERE f.tenant_id = c.tenant_id AND f.customer_id = c.customer_id AND f.status = 'open')
                    AS open_follow_up_count,
                  (SELECT max(f.completed_at) FROM customer_follow_ups f
                    WHERE f.tenant_id = c.tenant_id AND f.customer_id = c.customer_id AND f.status = 'completed')
                    AS last_completed_follow_up_at,
                  EXISTS (SELECT 1 FROM orders o
                    WHERE o.tenant_id = c.tenant_id AND o.customer_id = c.customer_id
                      AND o.status IN ('confirmed', 'fulfilled')) AS has_order
             FROM customers c
            WHERE c.tenant_id = $1 AND c.customer_id = $2::uuid AND c.archived_at IS NULL`,
          [tenantId, customerId]
        );
        const row = rows[0];
        if (!row) return null;
        const plan = recoveryCapability.suggest({
            customerName: row.name,
            recordType: row.record_type,
            source: row.source,
            createdAt: iso(row.created_at),
            now: new Date().toISOString(),
            openFollowUpCount: row.open_follow_up_count,
            lastCompletedFollowUpAt: row.last_completed_follow_up_at === null
              ? null : iso(row.last_completed_follow_up_at),
            hasOrder: row.has_order
        });
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action", outcome: "succeeded", correlationId,
          actorUserId: principal.userId, tenantId,
          resourceType: "rinovyx.acquisition_follow_up_suggestion", resourceId: customerId
        }, transaction);
        return plan;
      }
    }).then(plan => plan
      ? response.status(200).json({ suggestion: plan })
      : response.status(404).json({ error: "active_customer_not_found" }))
      .catch(error => fail(response, error));
  });

  router.get("/store/follow-ups", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantSelector(request, response);
    if (!tenantId) return;
    const status = request.query.status;
    if (status !== undefined && status !== "open" && status !== "completed" && status !== "cancelled") {
      response.status(400).json({ error: "invalid_follow_up_status" }); return;
    }
    const customerId = request.query.customerId;
    if (customerId !== undefined && (typeof customerId !== "string" || !UUID_PATTERN.test(customerId))) {
      response.status(400).json({ error: "invalid_customer_id" }); return;
    }
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "customer.read", audit: { sink: auditSink, correlationId: randomUUID() },
      execute: transaction => transaction.query<FollowUpRow>(
        `SELECT follow_up_id::text AS follow_up_id, customer_id::text AS customer_id,
                title, due_at, notes, status, completed_at, created_at, updated_at
           FROM customer_follow_ups
          WHERE tenant_id = $1
            AND ($2::text IS NULL OR status = $2)
            AND ($3::uuid IS NULL OR customer_id = $3::uuid)
          ORDER BY (status = 'open') DESC, due_at ASC, follow_up_id ASC
          LIMIT 100`, [tenantId, status ?? null, customerId ?? null]
      )
    }).then(rows => response.status(200).json({ followUps: rows.map(serialize) }))
      .catch(error => fail(response, error));
  });

  router.post("/store/follow-ups", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantSelector(request, response);
    if (!tenantId) return;
    const body = bodyObject(request);
    const allowed = new Set(["customerId", "title", "dueAt", "notes"]);
    if (!body || Object.keys(body).some(key => !allowed.has(key))) {
      response.status(400).json({ error: "invalid_follow_up" }); return;
    }
    const customerId = body.customerId;
    const title = text(body.title, 160);
    const dueAt = dateTime(body.dueAt);
    const notes = body.notes === undefined ? null : text(body.notes, 1000);
    if (typeof customerId !== "string" || !UUID_PATTERN.test(customerId) ||
        title === undefined || title === null || !dueAt || notes === undefined) {
      response.status(400).json({ error: "invalid_follow_up_fields" }); return;
    }
    const id = randomUUID();
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "customer.followup.manage", audit: { sink: auditSink, correlationId },
      execute: async transaction => {
        const inserted = await transaction.query<{ follow_up_id: string }>(
          `INSERT INTO customer_follow_ups
             (follow_up_id, tenant_id, customer_id, title, due_at, notes)
           SELECT $1::uuid, $2, customer_id, $4, $5::timestamptz, $6
             FROM customers
            WHERE tenant_id = $2 AND customer_id = $3::uuid AND archived_at IS NULL
           RETURNING follow_up_id::text AS follow_up_id`,
          [id, tenantId, customerId, title, dueAt, notes]
        );
        if (inserted.length === 0) return false;
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action", outcome: "succeeded", correlationId,
          actorUserId: principal.userId, tenantId,
          resourceType: "customer_follow_up", resourceId: id
        }, transaction);
        return true;
      }
    }).then(created => created
      ? response.status(201).json({ followUpId: id })
      : response.status(404).json({ error: "active_customer_not_found" }))
      .catch(error => fail(response, error));
  });

  router.patch("/store/follow-ups/:followUpId", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantSelector(request, response);
    if (!tenantId) return;
    const id = request.params.followUpId;
    if (typeof id !== "string" || !UUID_PATTERN.test(id)) {
      response.status(400).json({ error: "invalid_follow_up_id" }); return;
    }
    const body = bodyObject(request);
    const allowed = new Set(["title", "dueAt", "notes", "status"]);
    const keys = body ? Object.keys(body) : [];
    if (!body || keys.length === 0 || keys.some(key => !allowed.has(key))) {
      response.status(400).json({ error: "invalid_follow_up_fields" }); return;
    }
    const updates: { column: string; value: string | null }[] = [];
    for (const key of keys) {
      if (key === "status") {
        if (body.status !== "open" && body.status !== "completed" && body.status !== "cancelled") {
          response.status(400).json({ error: "invalid_follow_up_status" }); return;
        }
        updates.push({ column: "status", value: body.status });
      } else if (key === "dueAt") {
        const value = dateTime(body.dueAt);
        if (!value) { response.status(400).json({ error: "invalid_follow_up_due_at" }); return; }
        updates.push({ column: "due_at", value });
      } else {
        const value = text(body[key], key === "title" ? 160 : 1000);
        if (value === undefined || (key === "title" && value === null)) {
          response.status(400).json({ error: `invalid_follow_up_${key}` }); return;
        }
        updates.push({ column: key, value });
      }
    }
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "customer.followup.manage", audit: { sink: auditSink, correlationId },
      execute: async transaction => {
        const assignments = updates.map((item, index) =>
          `${item.column} = $${index + 1}${item.column === "due_at" ? "::timestamptz" : ""}`);
        const values: unknown[] = updates.map(item => item.value);
        const statusIndex = updates.findIndex(item => item.column === "status");
        if (statusIndex >= 0) {
          assignments.push(`completed_at = CASE WHEN $${statusIndex + 1}::text = 'completed' THEN now() ELSE NULL END`);
        }
        assignments.push("updated_at = now()");
        values.push(id, tenantId);
        const rows = await transaction.query<{ follow_up_id: string }>(
          `UPDATE customer_follow_ups SET ${assignments.join(", ")}
            WHERE follow_up_id = $${values.length - 1}::uuid AND tenant_id = $${values.length}
            RETURNING follow_up_id::text AS follow_up_id`, values
        );
        if (rows.length === 0) return false;
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action", outcome: "succeeded", correlationId,
          actorUserId: principal.userId, tenantId,
          resourceType: "customer_follow_up", resourceId: id
        }, transaction);
        return true;
      }
    }).then(updated => updated
      ? response.status(200).json({ status: "updated" })
      : response.status(404).json({ error: "follow_up_not_found" }))
      .catch(error => fail(response, error));
  });

  return router;
}
