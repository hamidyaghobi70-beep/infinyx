import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import { MerchantSuspendedError, TenantAuthorizationError, TenantPersistenceError } from "../persistence/tenant-transaction.js";
import { PostgresSecurityAuditSink } from "../security/postgres-security-audit-sink.js";
import { runAuthorizedTenantOperation } from "../security/authorized-tenant-operation.js";
import { recordSecurityAuditEvent } from "../security/security-audit.js";

type RecordType = "lead" | "customer";
type Source = "manual" | "instagram" | "website" | "referral" | "other" | "unknown";

interface CustomerRow {
  readonly customer_id: string;
  readonly record_type: RecordType;
  readonly name: string;
  readonly email: string | null;
  readonly phone: string | null;
  readonly source: Source;
  readonly acquisition_class?: "seller_owned_channel" | "rinovyx_agent" | "rinovyx_platform" | "unknown";
  readonly acquisition_channel?: string | null;
  readonly acquisition_actor?: string;
  readonly acquisition_recorded_at?: Date | string | null;
  readonly notes: string | null;
  readonly archived_at: Date | string | null;
  readonly created_at: Date | string;
  readonly updated_at: Date | string;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const SOURCES = new Set<Source>(["manual", "instagram", "website", "referral", "other", "unknown"]);
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/u;

function readTenantSelector(request: Request, response: Response): string | null {
  const value = request.query.tenantId;
  if (typeof value !== "string" || value.trim().length === 0 || value.length > 256 ||
      CONTROL_CHARACTERS.test(value)) {
    response.status(400).json({ error: "invalid_tenant_selector" });
    return null;
  }
  return value;
}

function readBody(request: Request): Record<string, unknown> | null {
  const body: unknown = request.body;
  return body && typeof body === "object" && !Array.isArray(body)
    ? body as Record<string, unknown> : null;
}

function optionalText(value: unknown, maximum: number): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== "string") return undefined;
  const normalized = value.trim();
  if (!normalized || normalized.length > maximum || CONTROL_CHARACTERS.test(normalized)) return undefined;
  return normalized;
}

function readSource(value: unknown): Source | undefined {
  return typeof value === "string" && SOURCES.has(value as Source) ? value as Source : undefined;
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function serialize(row: CustomerRow) {
  const verifiedSellerOwned = row.acquisition_class === "seller_owned_channel";
  return {
    customerId: row.customer_id,
    recordType: row.record_type,
    name: row.name,
    // Only verified seller-owned acquisition may expose seller CRM contact data.
    // Agent, platform, unknown and legacy/unverified provenance stay private.
    email: verifiedSellerOwned ? row.email : null,
    phone: verifiedSellerOwned ? row.phone : null,
    source: row.source,
    acquisitionClass: row.acquisition_class ?? "unknown",
    acquisitionChannel: row.acquisition_channel ?? null,
    acquisitionActor: row.acquisition_actor ?? "unverified",
    acquisitionRecordedAt: row.acquisition_recorded_at == null ? null : iso(row.acquisition_recorded_at),
    notes: verifiedSellerOwned ? row.notes : null,
    archivedAt: row.archived_at === null ? null : iso(row.archived_at),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at)
  };
}

function handleError(response: Response, error: unknown): void {
  if (error instanceof MerchantSuspendedError) response.status(423).json({ error: "merchant_suspended" });
  else if (error instanceof TenantAuthorizationError) response.status(404).json({ error: "tenant_not_found" });
  else if (error instanceof TenantPersistenceError) response.status(503).json({ error: "tenant_service_unavailable" });
  else response.status(500).json({ error: "internal_error" });
}

/**
 * Manual Lead/Customer records. Source attribution is an owner-entered assertion;
 * no social scraping, message ingestion, external delivery or AI-provider call occurs.
 */
export function createRinovyxCustomerRouter(pool: Pool): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();
  const tenantPool = createTenantSqlPool(pool);
  const auditSink = new PostgresSecurityAuditSink(pool);

  router.get("/store/customers", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = readTenantSelector(request, response);
    if (!tenantId) return;
    const includeArchived = request.query.includeArchived === "true";
    if (request.query.includeArchived !== undefined &&
        request.query.includeArchived !== "true" && request.query.includeArchived !== "false") {
      response.status(400).json({ error: "invalid_include_archived" }); return;
    }
    const type = request.query.recordType;
    if (type !== undefined && type !== "lead" && type !== "customer") {
      response.status(400).json({ error: "invalid_record_type" }); return;
    }
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "customer.read", audit: { sink: auditSink, correlationId: randomUUID() },
      execute: transaction => transaction.query<CustomerRow>(
        `SELECT customer_id::text AS customer_id, record_type, name, email, phone, source,\n                acquisition_class, acquisition_channel, acquisition_actor, acquisition_recorded_at, notes,
                archived_at, created_at, updated_at
           FROM customers
          WHERE tenant_id = $1 AND ($2::boolean OR archived_at IS NULL)
            AND ($3::text IS NULL OR record_type = $3)
          ORDER BY created_at DESC, customer_id DESC
          LIMIT 100`, [tenantId, includeArchived, type ?? null]
      )
    }).then(rows => response.status(200).json({ customers: rows.map(serialize) }))
      .catch(error => handleError(response, error));
  });

  router.post("/store/customers", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = readTenantSelector(request, response);
    if (!tenantId) return;
    const body = readBody(request);
    const allowed = new Set(["recordType", "name", "email", "phone", "source", "notes", "sourceCode"]);
    if (!body || Object.keys(body).some(key => !allowed.has(key))) {
      response.status(400).json({ error: "invalid_customer" }); return;
    }
    const name = optionalText(body.name, 160);
    const email = body.email === undefined ? null : optionalText(body.email, 254);
    const phone = body.phone === undefined ? null : optionalText(body.phone, 32);
    const notes = body.notes === undefined ? null : optionalText(body.notes, 1000);
    const source = body.source === undefined ? "unknown" : readSource(body.source);
    const sourceCode = body.sourceCode === undefined || body.sourceCode === null ? null : body.sourceCode;
    if ((body.recordType !== "lead" && body.recordType !== "customer") ||
        name === undefined || name === null || email === undefined || phone === undefined ||
        notes === undefined || source === undefined ||
        (sourceCode !== null && (typeof sourceCode !== "string" || !/^[A-Z0-9]{6,32}$/u.test(sourceCode))) ||
        (email !== null && (email.length < 3 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)))) {
      response.status(400).json({ error: "invalid_customer_fields" }); return;
    }
    const id = randomUUID();
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "customer.create", audit: { sink: auditSink, correlationId },
      execute: async transaction => {
        let campaignId: string | null = null;
        if (sourceCode !== null) {
          // Serialize attributed acquisition against suspension enforcement.
          // Manual customer records remain available while suspended.
          await transaction.query(
            "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
            ["rinovyx-service:" + tenantId]
          );
          const activeSuspensions = await transaction.query<{ suspension_id: string }>(
            `SELECT suspension_id::text AS suspension_id
               FROM rinovyx_merchant_service_suspensions
              WHERE tenant_id = $1 AND lifted_at IS NULL
              LIMIT 1 FOR SHARE`, [tenantId]
          );
          if (activeSuspensions.length > 0) return "merchant_suspended" as const;
          const campaigns = await transaction.query<{ campaign_id: string }>(
            `SELECT campaign_id::text AS campaign_id
               FROM marketing_campaigns
              WHERE tenant_id = $1 AND source_code = $2 AND status = $3
                AND (starts_at IS NULL OR starts_at <= now())
                AND (ends_at IS NULL OR ends_at > now())
              FOR SHARE`,
            [tenantId, sourceCode, "active"]
          );
          if (campaigns.length !== 1) return "campaign_not_attributable" as const;
          campaignId = campaigns[0]!.campaign_id;
        }
        await transaction.query(
          `INSERT INTO customers
             (customer_id, tenant_id, record_type, name, email, phone, source, notes, campaign_id)
           VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9::uuid)`,
          [id, tenantId, body.recordType, name, email, phone, source, notes, campaignId]
        );
        if (campaignId !== null) {
          const attribution = await transaction.query<{ attributed: boolean }>(
            "SELECT public.rinovyx_record_seller_campaign_acquisition($1, $2::uuid, $3::uuid) AS attributed",
            [tenantId, id, campaignId]
          );
          if (attribution[0]?.attributed !== true) {
            throw new Error("trusted_seller_campaign_attribution_failed");
          }
        }
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action", outcome: "succeeded", correlationId,
          actorUserId: principal.userId, tenantId, resourceType: "customer", resourceId: id
        }, transaction);
      }
    }).then(result => {
      if (result === "campaign_not_attributable") {
        response.status(422).json({ error: "campaign_not_attributable" });
        return;
      }
      if (result === "merchant_suspended") {
        response.status(409).json({ error: "merchant_suspended" });
        return;
      }
      response.status(201).json({ customerId: id });
    }).catch(error => handleError(response, error));
  });

  router.patch("/store/customers/:customerId", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = readTenantSelector(request, response);
    if (!tenantId) return;
    const id = request.params.customerId;
    if (typeof id !== "string" || !UUID_PATTERN.test(id)) {
      response.status(400).json({ error: "invalid_customer_id" }); return;
    }
    const body = readBody(request);
    const allowed = new Set(["name", "email", "phone", "source", "notes"]);
    const keys = body ? Object.keys(body) : [];
    if (!body || keys.length === 0 || keys.some(key => !allowed.has(key))) {
      response.status(400).json({ error: "invalid_customer_fields" }); return;
    }
    const updates: { column: string; value: string | null }[] = [];
    for (const key of keys) {
      if (key === "source") {
        const source = readSource(body.source);
        if (!source) { response.status(400).json({ error: "invalid_customer_source" }); return; }
        updates.push({ column: "source", value: source });
      } else {
        const maximum = key === "name" ? 160 : key === "email" ? 254 : key === "phone" ? 32 : 1000;
        const value = optionalText(body[key], maximum);
        if (value === undefined || (key === "name" && value === null) ||
            (key === "email" && value !== null &&
              (value.length < 3 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(value)))) {
          response.status(400).json({ error: `invalid_customer_${key}` }); return;
        }
        updates.push({ column: key, value });
      }
    }
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "customer.update", audit: { sink: auditSink, correlationId },
      execute: async transaction => {
        const existing = await transaction.query<{ source: Source }>(
          "SELECT source FROM customers WHERE customer_id = $1::uuid AND tenant_id = $2 FOR UPDATE",
          [id, tenantId]
        );
        if (existing.length === 0) return false;
        const websiteBuyer = existing[0]!.source === "website";
        if (websiteBuyer && updates.some(item =>
          item.column === "email" || item.column === "phone" || item.column === "notes" ||
          (item.column === "source" && item.value !== "website")
        )) {
          return "website_buyer_data_managed_by_platform" as const;
        }
        const assignments = updates.map((item, index) => `${item.column} = $${index + 1}`);
        const values: unknown[] = updates.map(item => item.value);
        values.push(id, tenantId);
        const rows = await transaction.query<{ customer_id: string }>(
          `UPDATE customers SET ${assignments.join(", ")}, updated_at = now()
            WHERE customer_id = $${values.length - 1}::uuid AND tenant_id = $${values.length}
            RETURNING customer_id::text AS customer_id`, values
        );
        if (rows.length === 0) return false;
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action", outcome: "succeeded", correlationId,
          actorUserId: principal.userId, tenantId, resourceType: "customer", resourceId: id
        }, transaction);
        return true;
      }
    }).then(updated => {
      if (updated === "website_buyer_data_managed_by_platform") {
        return response.status(409).json({ error: "website_buyer_data_managed_by_platform" });
      }
      return updated
        ? response.status(200).json({ status: "updated" })
        : response.status(404).json({ error: "customer_not_found" });
    })
      .catch(error => handleError(response, error));
  });

  router.post("/store/customers/:customerId/convert", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = readTenantSelector(request, response);
    if (!tenantId) return;
    const id = request.params.customerId;
    if (typeof id !== "string" || !UUID_PATTERN.test(id)) {
      response.status(400).json({ error: "invalid_customer_id" }); return;
    }
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "customer.update", audit: { sink: auditSink, correlationId },
      execute: async transaction => {
        const rows = await transaction.query<{ record_type: RecordType }>(
          `UPDATE customers SET record_type = 'customer', converted_at = now(), updated_at = now()
            WHERE customer_id = $1::uuid AND tenant_id = $2 AND record_type = 'lead'
              AND archived_at IS NULL
            RETURNING record_type`, [id, tenantId]
        );
        if (rows.length === 0) return false;
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action", outcome: "succeeded", correlationId,
          actorUserId: principal.userId, tenantId, resourceType: "customer", resourceId: id
        }, transaction);
        return true;
      }
    }).then(converted => converted
      ? response.status(200).json({ status: "converted", recordType: "customer" })
      : response.status(404).json({ error: "lead_not_found" }))
      .catch(error => handleError(response, error));
  });

  router.patch("/store/customers/:customerId/archive", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = readTenantSelector(request, response);
    if (!tenantId) return;
    const id = request.params.customerId;
    if (typeof id !== "string" || !UUID_PATTERN.test(id)) {
      response.status(400).json({ error: "invalid_customer_id" }); return;
    }
    const body = readBody(request);
    if (!body || typeof body.archived !== "boolean" || Object.keys(body).length !== 1) {
      response.status(400).json({ error: "invalid_archive_state" }); return;
    }
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "customer.update", audit: { sink: auditSink, correlationId },
      execute: async transaction => {
        const rows = await transaction.query<{ customer_id: string }>(
          `UPDATE customers SET archived_at = ${body.archived ? "COALESCE(archived_at, now())" : "NULL"},
                  updated_at = now()
            WHERE customer_id = $1::uuid AND tenant_id = $2
            RETURNING customer_id::text AS customer_id`, [id, tenantId]
        );
        if (rows.length === 0) return false;
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action", outcome: "succeeded", correlationId,
          actorUserId: principal.userId, tenantId, resourceType: "customer", resourceId: id
        }, transaction);
        return true;
      }
    }).then(updated => updated
      ? response.status(200).json({ status: body.archived ? "archived" : "restored" })
      : response.status(404).json({ error: "customer_not_found" }))
      .catch(error => handleError(response, error));
  });

  return router;
}
