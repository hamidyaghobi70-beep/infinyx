import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import {
  buildRinovyxGrowthUrl,
  createRinovyxGrowthCode,
  createRinovyxQrSvg,
  type RinovyxGrowthChannel,
  type RinovyxGrowthLinkKind
} from "../core/rinovyx-growth-engine.js";
import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import { MerchantSuspendedError, TenantAuthorizationError, TenantPersistenceError } from "../persistence/tenant-transaction.js";
import { PostgresSecurityAuditSink } from "../security/postgres-security-audit-sink.js";
import { runAuthorizedTenantOperation } from "../security/authorized-tenant-operation.js";
import { recordSecurityAuditEvent } from "../security/security-audit.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;
const KINDS = new Set<RinovyxGrowthLinkKind>(["store", "product", "customer_invite", "seller_invite", "campaign"]);
const CHANNELS = new Set<RinovyxGrowthChannel>([
  "seller_social", "smart_marketing_agent", "platform_discovery", "search_engine",
  "customer_referral", "seller_referral", "partner", "offline_qr"
]);

interface StoreRow { readonly storefront_slug: string | null; readonly storefront_status: string; }
interface LinkRow {
  readonly link_id: string;
  readonly link_code: string;
  readonly link_kind: RinovyxGrowthLinkKind;
  readonly channel: RinovyxGrowthChannel;
  readonly product_id: string | null;
  readonly campaign_code: string | null;
  readonly disabled_at: Date | string | null;
  readonly expires_at: Date | string | null;
  readonly created_at: Date | string;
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
function iso(value: Date | string | null): string | null {
  if (value === null) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}
function fail(response: Response, error: unknown): void {
  if (error instanceof MerchantSuspendedError) response.status(423).json({ error: "merchant_suspended" });
  else if (error instanceof TenantAuthorizationError) response.status(404).json({ error: "tenant_not_found" });
  else if (error instanceof TenantPersistenceError) response.status(503).json({ error: "tenant_service_unavailable" });
  else response.status(500).json({ error: "internal_error" });
}
function publicOrigin(): string | null {
  const domain = process.env.RINOVYX_BASE_DOMAIN;
  if (typeof domain !== "string" || !/^(?:[a-z0-9-]+\.)*[a-z0-9-]+\.[a-z]{2,}$/iu.test(domain) ||
      domain.includes("..") || CONTROL.test(domain)) return null;
  return `https://${domain.toLowerCase()}`;
}

/** Seller-owned growth links. Every read/write is tenant-authorized and audited. */
export function createRinovyxGrowthRouter(pool: Pool): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();
  const tenantPool = createTenantSqlPool(pool);
  const auditSink = new PostgresSecurityAuditSink(pool);


  router.get("/growth/attribution", (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantSelector(request, response);
    if (!tenantId) return;
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "marketing.read", audit: { sink: auditSink, correlationId: randomUUID() },
      execute: tx => tx.query<{
        channel: string; landing_views: string; unique_visitors: string;
      }>(
        `SELECT channel,
                count(*)::text AS landing_views,
                count(DISTINCT visitor_hash)::text AS unique_visitors
           FROM rinovyx_growth_attribution_events
          WHERE tenant_id = $1 AND event_type = 'landing_view'
          GROUP BY channel
          ORDER BY count(*) DESC, channel ASC`,
        [tenantId]
      )
    }).then(channels => {
      response.status(200).json({ channels: channels.map(item => ({
        channel: item.channel,
        landingViews: item.landing_views,
        uniqueVisitors: item.unique_visitors
      })) });
    }).catch(error => fail(response, error));
  });

  router.get("/growth/referrals", (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantSelector(request, response);
    if (!tenantId) return;
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "marketing.read", audit: { sink: auditSink, correlationId: randomUUID() },
      execute: tx => tx.query<{
        link_id: string; link_code: string; conversions: string; latest_conversion_at: Date | string | null;
      }>(
        `SELECT link.link_id::text AS link_id, link.link_code,
                count(conversion.conversion_id)::text AS conversions,
                max(conversion.converted_at) AS latest_conversion_at
           FROM rinovyx_growth_links link
           LEFT JOIN rinovyx_seller_referral_conversions conversion
             ON conversion.referrer_tenant_id = link.tenant_id
            AND conversion.link_id = link.link_id
          WHERE link.tenant_id = $1
            AND link.link_kind = 'seller_invite'
            AND link.channel = 'seller_referral'
          GROUP BY link.link_id, link.link_code, link.created_at
          ORDER BY link.created_at DESC, link.link_id DESC
          LIMIT 100`,
        [tenantId]
      )
    }).then(rows => {
      response.status(200).json({ referrals: rows.map(row => ({
        linkId: row.link_id,
        code: row.link_code,
        successfulSellerSignups: row.conversions,
        latestConversionAt: row.latest_conversion_at === null ? null : iso(row.latest_conversion_at)
      })) });
    }).catch(error => fail(response, error));
  });

  router.get("/growth/links", (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantSelector(request, response);
    if (!tenantId) return;
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "marketing.read", audit: { sink: auditSink, correlationId: randomUUID() },
      execute: async tx => {
        const [rows, stores] = await Promise.all([
          tx.query<LinkRow>(
            `SELECT link_id::text AS link_id, link_code, link_kind, channel,
                    product_id::text AS product_id, campaign_code, disabled_at, expires_at, created_at
               FROM rinovyx_growth_links
              WHERE tenant_id = $1
              ORDER BY created_at DESC, link_id DESC
              LIMIT 100`, [tenantId]
          ),
          tx.query<StoreRow>("SELECT storefront_slug, storefront_status FROM tenants WHERE id = $1", [tenantId])
        ]);
        return { rows, slug: stores[0]?.storefront_slug ?? null };
      }
    }).then(result => {
      const origin = publicOrigin();
      const links = result.rows.map(row => ({
        linkId: row.link_id,
        code: row.link_code,
        kind: row.link_kind,
        channel: row.channel,
        url: origin && result.slug ? buildRinovyxGrowthUrl({
          tenantId, storeSlug: result.slug, kind: row.link_kind, channel: row.channel,
          ...(row.product_id ? { productId: row.product_id } : {}),
          ...(row.campaign_code ? { campaignCode: row.campaign_code } : {})
        }, origin, row.link_code) : null,
        disabledAt: iso(row.disabled_at),
        expiresAt: iso(row.expires_at),
        createdAt: iso(row.created_at)
      }));
      response.status(200).json({ links });
    }).catch(error => fail(response, error));
  });

  router.post("/growth/links", (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantSelector(request, response);
    if (!tenantId) return;
    const body = bodyObject(request);
    const allowed = new Set(["kind", "channel", "productId", "campaignCode"]);
    if (!body || Object.keys(body).some(key => !allowed.has(key)) ||
        typeof body.kind !== "string" || !KINDS.has(body.kind as RinovyxGrowthLinkKind) ||
        typeof body.channel !== "string" || !CHANNELS.has(body.channel as RinovyxGrowthChannel)) {
      response.status(400).json({ error: "invalid_growth_link" }); return;
    }
    const kind = body.kind as RinovyxGrowthLinkKind;
    const channel = body.channel as RinovyxGrowthChannel;
    const productId = body.productId;
    const campaignCode = body.campaignCode;
    if ((kind === "product" && (typeof productId !== "string" || !UUID.test(productId))) ||
        (kind !== "product" && productId !== undefined) ||
        (kind === "campaign" && (typeof campaignCode !== "string" || !/^[A-F0-9]{10,24}$/u.test(campaignCode))) ||
        (kind !== "campaign" && campaignCode !== undefined) ||
        (kind === "customer_invite" && channel !== "customer_referral") ||
        (kind === "seller_invite" && channel !== "seller_referral")) {
      response.status(400).json({ error: "invalid_growth_link_target" }); return;
    }
    const origin = publicOrigin();
    if (!origin) { response.status(503).json({ error: "growth_links_not_configured" }); return; }
    const linkId = randomUUID();
    const code = createRinovyxGrowthCode();
    const correlationId = randomUUID();

    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "marketing.manage", audit: { sink: auditSink, correlationId },
      execute: async tx => {
        const stores = await tx.query<StoreRow>(
          "SELECT storefront_slug, storefront_status FROM tenants WHERE id = $1",
          [tenantId]
        );
        const store = stores[0];
        if (!store?.storefront_slug || store.storefront_status !== "published") {
          return { error: "storefront_not_published" } as const;
        }
        if (kind === "product") {
          const products = await tx.query<{ product_id: string }>(
            "SELECT product_id::text AS product_id FROM products WHERE tenant_id = $1 AND product_id = $2::uuid AND archived_at IS NULL AND availability_status = 'active' AND (stock_quantity IS NULL OR stock_quantity > 0)",
            [tenantId, productId]
          );
          if (!products[0]) return { error: "growth_link_target_not_found" } as const;
        }
        if (kind === "campaign") {
          const campaigns = await tx.query<{ source_code: string }>(
            "SELECT source_code FROM marketing_campaigns WHERE tenant_id = $1 AND source_code = $2",
            [tenantId, campaignCode]
          );
          if (!campaigns[0]) return { error: "growth_link_target_not_found" } as const;
        }
        const rows = await tx.query<LinkRow>(
          `INSERT INTO rinovyx_growth_links
             (link_id, tenant_id, link_code, link_kind, channel, created_by_user_id,
              referrer_user_id, product_id, campaign_code)
           VALUES ($1::uuid, $2, $3, $4, $5, $6::uuid, $7::uuid, $8::uuid, $9)
           RETURNING link_id::text AS link_id, link_code, link_kind, channel,
                     product_id::text AS product_id, campaign_code, disabled_at, expires_at, created_at`,
          [
            linkId, tenantId, code, kind, channel, principal.userId,
            kind === "customer_invite" || kind === "seller_invite" ? principal.userId : null,
            productId ?? null, campaignCode ?? null
          ]
        );
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action", outcome: "succeeded", correlationId,
          actorUserId: principal.userId, tenantId,
          resourceType: "rinovyx.growth_link", resourceId: linkId
        }, tx);
        return { row: rows[0]!, slug: store.storefront_slug } as const;
      }
    }).then(result => {
      if ("error" in result) {
        response.status(result.error === "storefront_not_published" ? 409 : 404).json({ error: result.error });
        return;
      }
      const row = result.row;
      const url = buildRinovyxGrowthUrl({
        tenantId, storeSlug: result.slug, kind, channel,
        ...(row.product_id ? { productId: row.product_id } : {}),
        ...(row.campaign_code ? { campaignCode: row.campaign_code } : {})
      }, origin, row.link_code);
      response.status(201).json({
        link: { linkId: row.link_id, code: row.link_code, kind: row.link_kind, channel: row.channel, url,
          disabledAt: null, expiresAt: iso(row.expires_at), createdAt: iso(row.created_at) }
      });
    }).catch(error => fail(response, error));
  });


  router.get("/growth/links/:linkId/qr", (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "private, no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantSelector(request, response);
    if (!tenantId) return;
    const linkId = request.params.linkId;
    if (typeof linkId !== "string" || !UUID.test(linkId)) {
      response.status(400).json({ error: "invalid_growth_link_id" }); return;
    }
    const origin = publicOrigin();
    if (!origin) { response.status(503).json({ error: "growth_links_not_configured" }); return; }
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "marketing.read", audit: { sink: auditSink, correlationId: randomUUID() },
      execute: async tx => {
        const [rows, stores] = await Promise.all([
          tx.query<LinkRow>(
            `SELECT link_id::text AS link_id, link_code, link_kind, channel,
                    product_id::text AS product_id, campaign_code, disabled_at, expires_at, created_at
               FROM rinovyx_growth_links
              WHERE tenant_id = $1 AND link_id = $2::uuid
              LIMIT 1`, [tenantId, linkId]
          ),
          tx.query<StoreRow>("SELECT storefront_slug, storefront_status FROM tenants WHERE id = $1", [tenantId])
        ]);
        return { row: rows[0] ?? null, slug: stores[0]?.storefront_slug ?? null, status: stores[0]?.storefront_status ?? null };
      }
    }).then(result => {
      const row = result.row;
      if (!row || !result.slug) { response.status(404).json({ error: "growth_link_not_found" }); return; }
      if (result.status !== "published") { response.status(409).json({ error: "storefront_not_published" }); return; }
      if (row.disabled_at !== null ||
          (row.expires_at !== null && new Date(row.expires_at).getTime() <= Date.now())) {
        response.status(410).json({ error: "growth_link_inactive" }); return;
      }
      const url = buildRinovyxGrowthUrl({
        tenantId, storeSlug: result.slug, kind: row.link_kind, channel: row.channel,
        ...(row.product_id ? { productId: row.product_id } : {}),
        ...(row.campaign_code ? { campaignCode: row.campaign_code } : {})
      }, origin, row.link_code);
      response.status(200).type("image/svg+xml")
        .setHeader("Content-Disposition", "inline; filename=rinovyx-growth-qr.svg");
      response.send(createRinovyxQrSvg(url));
    }).catch(error => fail(response, error));
  });

  router.post("/growth/links/:linkId/disable", (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantSelector(request, response);
    if (!tenantId) return;
    const linkId = request.params.linkId;
    if (typeof linkId !== "string" || !UUID.test(linkId)) {
      response.status(400).json({ error: "invalid_growth_link_id" }); return;
    }
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "marketing.manage", audit: { sink: auditSink, correlationId },
      execute: async tx => {
        const rows = await tx.query<{ link_id: string }>(
          `UPDATE rinovyx_growth_links SET disabled_at = COALESCE(disabled_at, clock_timestamp())
            WHERE tenant_id = $1 AND link_id = $2::uuid
            RETURNING link_id::text AS link_id`, [tenantId, linkId]
        );
        if (!rows[0]) return false;
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action", outcome: "succeeded", correlationId,
          actorUserId: principal.userId, tenantId,
          resourceType: "rinovyx.growth_link", resourceId: linkId
        }, tx);
        return true;
      }
    }).then(found => response.status(found ? 200 : 404).json(found ? { disabled: true } : { error: "growth_link_not_found" }))
      .catch(error => fail(response, error));
  });

  return router;
}
