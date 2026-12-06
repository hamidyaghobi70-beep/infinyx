import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import { TenantAuthorizationError, TenantPersistenceError } from "../persistence/tenant-transaction.js";
import { PostgresSecurityAuditSink } from "../security/postgres-security-audit-sink.js";
import { runAuthorizedTenantOperation } from "../security/authorized-tenant-operation.js";
import { recordSecurityAuditEvent } from "../security/security-audit.js";

class MerchantServiceSuspendedError extends Error {
  constructor() { super("RINOVYX merchant services are suspended."); }
}

async function assertMarketingServiceNotSuspended(tx: import("../persistence/tenant-transaction.js").TenantTransaction, tenantId: string): Promise<void> {
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", ["rinovyx-service:" + tenantId]);
  const active = await tx.query<{ suspension_id: string }>(
    `SELECT suspension_id::text AS suspension_id
       FROM rinovyx_merchant_service_suspensions
      WHERE tenant_id = $1 AND lifted_at IS NULL
      LIMIT 1`, [tenantId]
  );
  if (active[0]) throw new MerchantServiceSuspendedError();
}

type CampaignChannel = "instagram" | "website" | "referral" | "offline" | "other";
type CampaignStatus = "draft" | "active" | "paused" | "completed";
interface CampaignRow {
  readonly campaign_id: string;
  readonly name: string;
  readonly objective: string;
  readonly channel: CampaignChannel;
  readonly status: CampaignStatus;
  readonly source_code: string;
  readonly content_draft: string | null;
  readonly starts_at: Date | string | null;
  readonly ends_at: Date | string | null;
  readonly created_at: Date | string;
  readonly updated_at: Date | string;
}
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;
const CHANNELS = new Set<CampaignChannel>(["instagram", "website", "referral", "offline", "other"]);
const STATUSES = new Set<CampaignStatus>(["draft", "active", "paused", "completed"]);

function canTransitionCampaign(from: CampaignStatus, to: CampaignStatus): boolean {
  if (from === to) return true;
  if (from === "draft") return to === "active";
  if (from === "active") return to === "paused" || to === "completed";
  if (from === "paused") return to === "active" || to === "completed";
  return false;
}

function tenantSelector(request: Request, response: Response): string | null {
  const value = request.query.tenantId;
  if (typeof value !== "string" || !value.trim() || value.length > 256 || CONTROL.test(value)) {
    response.status(400).json({ error: "invalid_tenant_selector" });
    return null;
  }
  return value;
}
function bodyObject(request: Request): Record<string, unknown> | null {
  const value: unknown = request.body;
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function cleanText(value: unknown, maximum: number): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  return normalized.length < 1 || normalized.length > maximum || CONTROL.test(normalized) ? null : normalized;
}
function iso(value: Date | string | null): string | null {
  if (value === null) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}
function serialize(row: CampaignRow) {
  return {
    campaignId: row.campaign_id,
    name: row.name,
    objective: row.objective,
    channel: row.channel,
    status: row.status,
    sourceCode: row.source_code,
    contentDraft: row.content_draft,
    startsAt: iso(row.starts_at),
    endsAt: iso(row.ends_at),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at)
  };
}
function fail(response: Response, error: unknown): void {
  if (error instanceof MerchantServiceSuspendedError) response.status(423).json({ error: "merchant_services_suspended" });
  else if (error instanceof TenantAuthorizationError) response.status(404).json({ error: "tenant_not_found" });
  else if (error instanceof TenantPersistenceError) response.status(503).json({ error: "tenant_service_unavailable" });
  else response.status(500).json({ error: "internal_error" });
}

/**
 * Seller-controlled marketing campaign workspace. It records campaigns and
 * source identifiers; it does not publish content, buy ads, scrape platforms,
 * message customers or invoke paid AI providers.
 */
export function createRinovyxMarketingRouter(pool: Pool): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();
  const tenantPool = createTenantSqlPool(pool);
  const auditSink = new PostgresSecurityAuditSink(pool);

  router.get("/marketing/campaigns", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantSelector(request, response);
    if (!tenantId) return;
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "marketing.read", audit: { sink: auditSink, correlationId: randomUUID() },
      execute: tx => tx.query<CampaignRow>(
        `SELECT campaign_id::text AS campaign_id, name, objective, channel, status,
                source_code, content_draft, starts_at, ends_at, created_at, updated_at
           FROM marketing_campaigns WHERE tenant_id = $1
          ORDER BY created_at DESC, campaign_id DESC LIMIT 100`, [tenantId]
      )
    }).then(rows => response.status(200).json({ campaigns: rows.map(serialize) }))
      .catch(error => fail(response, error));
  });

  router.post("/marketing/campaigns", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantSelector(request, response);
    if (!tenantId) return;
    const body = bodyObject(request);
    const allowed = new Set(["name", "objective", "channel", "contentDraft"]);
    if (!body || Object.keys(body).some(key => !allowed.has(key))) {
      response.status(400).json({ error: "invalid_campaign" }); return;
    }
    const name = cleanText(body.name, 160);
    const objective = cleanText(body.objective, 500);
    const contentDraft = body.contentDraft === undefined || body.contentDraft === null
      ? null : cleanText(body.contentDraft, 10000);
    if (!name || !objective || typeof body.channel !== "string" ||
        !CHANNELS.has(body.channel as CampaignChannel) ||
        (body.contentDraft !== undefined && body.contentDraft !== null && contentDraft === null)) {
      response.status(400).json({ error: "invalid_campaign_fields" }); return;
    }
    const campaignId = randomUUID();
    const sourceCode = randomUUID().replace(/-/gu, "").slice(0, 12).toUpperCase();
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "marketing.manage", audit: { sink: auditSink, correlationId },
      execute: async tx => {
        await assertMarketingServiceNotSuspended(tx, tenantId);
        const rows = await tx.query<CampaignRow>(
          `INSERT INTO marketing_campaigns
             (campaign_id, tenant_id, name, objective, channel, source_code, content_draft)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING campaign_id::text AS campaign_id, name, objective, channel, status,
                     source_code, content_draft, starts_at, ends_at, created_at, updated_at`,
          [campaignId, tenantId, name, objective, body.channel, sourceCode, contentDraft]
        );
        const row = rows[0]!;
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action", outcome: "succeeded", correlationId,
          actorUserId: principal.userId, tenantId,
          resourceType: "rinovyx.marketing_campaign", resourceId: campaignId
        }, tx);
        return row;
      }
    }).then(row => response.status(201).json({ campaign: serialize(row) }))
      .catch(error => fail(response, error));
  });

  router.patch("/marketing/campaigns/:campaignId", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantSelector(request, response);
    if (!tenantId) return;
    const campaignId = request.params.campaignId;
    if (typeof campaignId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(campaignId)) {
      response.status(400).json({ error: "invalid_campaign_id" }); return;
    }
    const body = bodyObject(request);
    const allowed = new Set(["name", "objective", "status", "contentDraft"]);
    if (!body || Object.keys(body).length === 0 || Object.keys(body).some(key => !allowed.has(key))) {
      response.status(400).json({ error: "invalid_campaign_update" }); return;
    }
    const name = body.name === undefined ? undefined : cleanText(body.name, 160);
    const objective = body.objective === undefined ? undefined : cleanText(body.objective, 500);
    const contentDraft = body.contentDraft === undefined ? undefined :
      (body.contentDraft === null ? null : cleanText(body.contentDraft, 10000));
    if ((body.name !== undefined && !name) || (body.objective !== undefined && !objective) ||
        (body.contentDraft !== undefined && body.contentDraft !== null && contentDraft === null) ||
        (body.status !== undefined && (typeof body.status !== "string" || !STATUSES.has(body.status as CampaignStatus)))) {
      response.status(400).json({ error: "invalid_campaign_fields" }); return;
    }
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "marketing.manage", audit: { sink: auditSink, correlationId },
      execute: async tx => {
        if (body.status === "active") await assertMarketingServiceNotSuspended(tx, tenantId);
        const currentRows = await tx.query<CampaignRow>(
          `SELECT campaign_id::text AS campaign_id, name, objective, channel, status,
                  source_code, content_draft, starts_at, ends_at, created_at, updated_at
             FROM marketing_campaigns
            WHERE tenant_id = $1 AND campaign_id = $2::uuid
            FOR UPDATE`,
          [tenantId, campaignId]
        );
        const current = currentRows[0];
        if (!current) return null;
        if (body.status !== undefined &&
            !canTransitionCampaign(current.status, body.status as CampaignStatus)) {
          return { error: "invalid_campaign_transition" } as const;
        }
        const rows = await tx.query<CampaignRow>(
          `UPDATE marketing_campaigns
              SET name = COALESCE($3, name),
                  objective = COALESCE($4, objective),
                  status = COALESCE($5, status),
                  content_draft = CASE WHEN $6::boolean THEN $7::varchar ELSE content_draft END,
                  updated_at = now()
            WHERE tenant_id = $1 AND campaign_id = $2::uuid
            RETURNING campaign_id::text AS campaign_id, name, objective, channel, status,
                      source_code, content_draft, starts_at, ends_at, created_at, updated_at`,
          [tenantId, campaignId, name ?? null, objective ?? null, body.status ?? null,
            body.contentDraft !== undefined, contentDraft ?? null]
        );
        const row = rows[0];
        if (!row) return null;
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action", outcome: "succeeded", correlationId,
          actorUserId: principal.userId, tenantId,
          resourceType: "rinovyx.marketing_campaign", resourceId: campaignId
        }, tx);
        return { campaign: row };
      }
    }).then(result => {
      if (!result) { response.status(404).json({ error: "campaign_not_found" }); return; }
      if ("error" in result) { response.status(409).json({ error: result.error }); return; }
      response.status(200).json({ campaign: serialize(result.campaign) });
    }).catch(error => fail(response, error));
  });


  router.post("/marketing/campaigns/:campaignId/generate-draft", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantSelector(request, response);
    if (!tenantId) return;
    const campaignId = request.params.campaignId;
    if (typeof campaignId !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(campaignId)) {
      response.status(400).json({ error: "invalid_campaign_id" }); return;
    }
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "marketing.manage", audit: { sink: auditSink, correlationId },
      execute: async tx => {
        await assertMarketingServiceNotSuspended(tx, tenantId);
        const rows = await tx.query<CampaignRow>(
          `SELECT campaign_id::text AS campaign_id, name, objective, channel, status,
                  source_code, content_draft, starts_at, ends_at, created_at, updated_at
             FROM marketing_campaigns WHERE tenant_id = $1 AND campaign_id = $2::uuid`,
          [tenantId, campaignId]
        );
        const campaign = rows[0];
        if (!campaign) return null;
        const copy = campaign.channel === "instagram"
          ? `[نام محصول یا خدمت]\n\nبرای ${campaign.objective}، این پیشنهاد را بررسی کنید.\n\nبرای دریافت جزئیات و راهنمایی بیشتر، به ما پیام دهید.\n\n[راه ارتباطی فروشگاه]\n\n#معرفی_محصول #خرید_آگاهانه`
          : campaign.channel === "website"
            ? `عنوان: [نام محصول یا خدمت]\n\n${campaign.objective}\n\nویژگی‌ها و اطلاعات دقیق محصول را اینجا اضافه کنید.\n\nبرای دریافت اطلاعات بیشتر یا ثبت سفارش، با فروشگاه تماس بگیرید.\n\n[لینک یا راه ارتباطی فروشگاه]`
            : `[نام محصول یا خدمت]\n\nهدف این پیام: ${campaign.objective}\n\nاطلاعات واقعی محصول، قیمت و شرایط خرید را اضافه کنید.\n\nبرای راهنمایی یا ثبت سفارش با فروشگاه در ارتباط باشید.\n\n[راه ارتباطی فروشگاه]`;
        const updated = await tx.query<CampaignRow>(
          `UPDATE marketing_campaigns SET content_draft = $3, updated_at = now()
            WHERE tenant_id = $1 AND campaign_id = $2::uuid
            RETURNING campaign_id::text AS campaign_id, name, objective, channel, status,
                      source_code, content_draft, starts_at, ends_at, created_at, updated_at`,
          [tenantId, campaignId, copy]
        );
        const row = updated[0];
        if (!row) return null;
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action", outcome: "succeeded", correlationId,
          actorUserId: principal.userId, tenantId,
          resourceType: "rinovyx.marketing_campaign", resourceId: campaignId
        }, tx);
        return row;
      }
    }).then(row => {
      if (!row) { response.status(404).json({ error: "campaign_not_found" }); return; }
      response.status(200).json({ campaign: serialize(row), generation: "local-template" });
    }).catch(error => fail(response, error));
  });

  return router;
}
