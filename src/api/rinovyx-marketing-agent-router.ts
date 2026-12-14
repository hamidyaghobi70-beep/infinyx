import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import { RinovyxAgentOperationGateway } from "../agent/index.js";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { type RinovyxCharacter, type RinovyxMarketingChannel, type RinovyxMarketingDraft, type RinovyxMarketingProductContext } from "../core/rinovyx-marketing-agent.js";
import { RinovyxLocalAgentOrchestrator } from "../core/rinovyx-local-agent-orchestrator.js";
import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import { MerchantSuspendedError, TenantAuthorizationError, TenantPersistenceError } from "../persistence/tenant-transaction.js";
import { PostgresSecurityAuditSink } from "../security/postgres-security-audit-sink.js";
import { runAuthorizedTenantOperation } from "../security/authorized-tenant-operation.js";
import { recordSecurityAuditEvent } from "../security/security-audit.js";

interface ProductContextRow {
  readonly store_name: string;
  readonly business_description: string | null;
  readonly website_url: string | null;
  readonly product_name: string;
  readonly product_description: string | null;
  readonly category_code: string | null;
  readonly price_minor_units: string;
  readonly currency_code: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const CHANNELS = new Set<RinovyxMarketingChannel>(["instagram", "website", "referral", "offline"]);

const PRODUCT_CATEGORY_LABELS: Readonly<Record<string, string>> = {
  jewelry_accessories: "زیورآلات و اکسسوری",
  apparel: "پوشاک",
  bags_shoes: "کیف و کفش",
  apparel_bags_shoes: "پوشاک، کیف و کفش",
  decor_handicrafts_art: "دکوراسیون و صنایع دستی",
  cosmetics_personal_care: "آرایشی و مراقبت شخصی",
  home_kitchen: "خانه و آشپزخانه",
  furniture_large_appliances: "مبلمان و لوازم خانگی بزرگ",
  toys_children: "اسباب‌بازی و محصولات کودک",
  books_stationery_cultural: "کتاب و نوشت‌افزار",
  food_home_made: "مواد غذایی و خوراکی خانگی",
  tools_equipment_parts: "ابزار و قطعات",
  mobile_computer_electronics: "موبایل، کامپیوتر و لوازم الکترونیکی"
};

function productCategoryLabel(categoryCode: string | null): string | null {
  if (!categoryCode || !Object.hasOwn(PRODUCT_CATEGORY_LABELS, categoryCode)) return null;
  return PRODUCT_CATEGORY_LABELS[categoryCode] ?? null;
}

function tenantSelector(request: Request, response: Response): string | null {
  const value = request.query.tenantId;
  if (typeof value !== "string" || !value.trim() || value.length > 256 ||
      /[\u0000-\u001f\u007f-\u009f]/u.test(value)) {
    response.status(400).json({ error: "invalid_tenant_selector" });
    return null;
  }
  return value;
}

function fail(response: Response, error: unknown): void {
  if (error instanceof MerchantSuspendedError) response.status(423).json({ error: "merchant_suspended" });
  else if (error instanceof TenantAuthorizationError) response.status(404).json({ error: "tenant_not_found" });
  else if (error instanceof TenantPersistenceError) response.status(503).json({ error: "tenant_service_unavailable" });
  else response.status(500).json({ error: "internal_error" });
}

/** Tenant-protected marketing planning endpoint. It never publishes or spends. */
export function createRinovyxMarketingAgentRouter(
  pool: Pool,
  orchestrator = new RinovyxLocalAgentOrchestrator()
): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();
  const tenantPool = createTenantSqlPool(pool);
  const auditSink = new PostgresSecurityAuditSink(pool);
  const marketingOperationGateway = new RinovyxAgentOperationGateway({
    execute: async (agentId, operation, payload) => {
      if (agentId !== "marketing" || operation !== "marketing.content_draft" ||
          !payload || typeof payload !== "object" || Array.isArray(payload)) {
        throw new TypeError("Invalid marketing agent operation.");
      }
      return orchestrator.run({
        agent: "marketing",
        context: payload as RinovyxMarketingProductContext
      });
    }
  });

  router.post("/marketing/agent/draft", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantSelector(request, response);
    if (!tenantId) return;

    const body: unknown = request.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      response.status(400).json({ error: "invalid_marketing_agent_request" });
      return;
    }
    const input = body as Record<string, unknown>;
    if (Object.keys(input).some(key => !["productId", "channel", "character"].includes(key)) ||
        typeof input.productId !== "string" || !UUID.test(input.productId) ||
        typeof input.channel !== "string" || !CHANNELS.has(input.channel as RinovyxMarketingChannel) ||
        (input.character !== undefined && input.character !== "hamid" && input.character !== "hana" && input.character !== "ario" && input.character !== "rina")) {
      response.status(400).json({ error: "invalid_marketing_agent_fields" });
      return;
    }

    const productId = input.productId as string;
    const channel = input.channel as RinovyxMarketingChannel;
    // Public API uses the canonical companion names. Legacy identifiers remain accepted during V1 migration.
    const character = (input.character === "hamid" || input.character === "ario" ? "ario" : "rina") as RinovyxCharacter;
    const correlationId = randomUUID();
    void (async () => {
      try {
        // Keep the tenant transaction limited to authorization and the product read.
        // Model generation can take seconds and must never hold a database transaction open.
        const productContext = await runAuthorizedTenantOperation({
          pool: tenantPool,
          principal,
          tenantId,
          resourceTenantId: tenantId,
          permission: "marketing.manage",
          audit: { sink: auditSink, correlationId },
          execute: async tx => {
            const rows = await tx.query<ProductContextRow>(
              "SELECT t.name AS store_name, t.business_description, t.website_url, " +
              "p.name AS product_name, p.description AS product_description, p.category_code, " +
              "p.price_minor_units::text AS price_minor_units, t.currency_code " +
              "FROM tenants t JOIN products p ON p.tenant_id = t.id " +
              "WHERE t.id = $1 AND p.product_id = $2::uuid AND p.archived_at IS NULL " +
              "AND p.availability_status = 'active' " +
              "AND (p.stock_quantity IS NULL OR p.stock_quantity > 0)",
              [tenantId, productId]
            );
            const row = rows[0];
            if (!row) return null;
            return {
              storeName: row.store_name,
              businessDescription: row.business_description,
              websiteUrl: row.website_url,
              productName: row.product_name,
              productDescription: row.product_description,
              productCategory: productCategoryLabel(row.category_code),
              priceMinorUnits: row.price_minor_units,
              currencyCode: row.currency_code,
              channel,
              character,
              variationKey: correlationId
            } satisfies RinovyxMarketingProductContext;
          }
        });
        if (!productContext) {
          response.status(404).json({ error: "active_product_not_found" });
          return;
        }

        // The transaction above has committed and released its connection.
        const operationResult = await marketingOperationGateway.run({
          agentId: "marketing",
          operation: "marketing.content_draft",
          payload: productContext
        });
        if (operationResult.status !== "completed") {
          throw new Error("Marketing agent operation was not authorized.");
        }

        // Re-check tenant permission and suspension before recording completion.
        await runAuthorizedTenantOperation({
          pool: tenantPool,
          principal,
          tenantId,
          resourceTenantId: tenantId,
          permission: "marketing.manage",
          audit: { sink: auditSink, correlationId },
          execute: tx => recordSecurityAuditEvent(auditSink, {
            type: "privileged.action",
            outcome: "succeeded",
            correlationId,
            actorUserId: principal.userId,
            tenantId,
            resourceType: "rinovyx.marketing_agent_draft",
            resourceId: productId
          }, tx)
        });
        const draft = operationResult.value as RinovyxMarketingDraft;
        const publicCharacter = draft.character === "ario" ? "hamid" : "hana";
        response.status(200).json({ draft: { ...draft, character: publicCharacter } });
      } catch (error) {
        fail(response, error);
      }
    })();
  });


  router.get("/marketing/agent/performance", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantSelector(request, response);
    if (!tenantId) return;
    void runAuthorizedTenantOperation({
      pool: tenantPool,
      principal,
      tenantId,
      resourceTenantId: tenantId,
      permission: "marketing.read",
      audit: { sink: auditSink, correlationId: randomUUID() },
      execute: async tx => tx.query<{
        campaign_id: string;
        name: string;
        channel: string;
        status: string;
        source_code: string;
        lead_count: string;
        customer_count: string;
        converted_lead_count: string;
        order_count: string;
        recorded_order_value: string;
        currency_code: string | null;
        currency_minor_unit_exponent: number | null;
      }>(
        `WITH campaign_scope AS (
           SELECT campaign_id, name, channel, status, source_code, created_at
             FROM marketing_campaigns
            WHERE tenant_id = $1
            ORDER BY created_at DESC, campaign_id DESC
            LIMIT 100
         ), customer_stats AS (
           SELECT campaign_id,
                  count(*) FILTER (WHERE record_type = 'lead' OR converted_at IS NOT NULL)::text AS lead_count,
                  count(*) FILTER (WHERE record_type = 'customer')::text AS customer_count,
                  count(*) FILTER (WHERE converted_at IS NOT NULL)::text AS converted_lead_count
             FROM customers
            WHERE tenant_id = $1 AND campaign_id IN (SELECT campaign_id FROM campaign_scope)
              AND archived_at IS NULL
            GROUP BY campaign_id
         ), order_stats AS (
           SELECT campaign_id, currency_code, currency_minor_unit_exponent,
                  count(*) FILTER (WHERE status IN ('confirmed', 'fulfilled'))::text AS order_count,
                  COALESCE(sum(total_minor_units) FILTER (WHERE status IN ('confirmed', 'fulfilled')), 0)::text AS recorded_order_value
             FROM orders
            WHERE tenant_id = $1 AND campaign_id IN (SELECT campaign_id FROM campaign_scope)
            GROUP BY campaign_id, currency_code, currency_minor_unit_exponent
         )
         SELECT c.campaign_id::text AS campaign_id, c.name, c.channel, c.status, c.source_code,
                COALESCE(cs.lead_count, '0') AS lead_count,
                COALESCE(cs.customer_count, '0') AS customer_count,
                COALESCE(cs.converted_lead_count, '0') AS converted_lead_count,
                COALESCE(os.order_count, '0') AS order_count,
                COALESCE(os.recorded_order_value, '0') AS recorded_order_value,
                os.currency_code, os.currency_minor_unit_exponent
           FROM campaign_scope c
           LEFT JOIN customer_stats cs ON cs.campaign_id = c.campaign_id
           LEFT JOIN order_stats os ON os.campaign_id = c.campaign_id
          ORDER BY c.created_at DESC, c.campaign_id DESC, os.currency_code ASC`,
        [tenantId]
      )
    }).then(rows => {
      const campaigns = new Map<string, {
        campaignId: string; name: string; channel: string; status: string; sourceCode: string;
        leads: number; customers: number; convertedLeads: number; conversionRatePercent: number;
        attributedOrders: number;
        recordedOrderValuesByCurrency: Array<{
          currencyCode: string; currencyMinorUnitExponent: number; attributedOrders: number;
          recordedOrderValueMinorUnits: string;
        }>;
      }>();
      for (const row of rows) {
        let campaign = campaigns.get(row.campaign_id);
        if (!campaign) {
          campaign = {
            campaignId: row.campaign_id, name: row.name, channel: row.channel,
            status: row.status, sourceCode: row.source_code,
            leads: Number(row.lead_count), customers: Number(row.customer_count),
            convertedLeads: Number(row.converted_lead_count),
            conversionRatePercent: Number(row.lead_count) === 0 ? 0 :
              Math.round(1000 * Number(row.converted_lead_count) / Number(row.lead_count)) / 10,
            attributedOrders: 0, recordedOrderValuesByCurrency: []
          };
          campaigns.set(row.campaign_id, campaign);
        }
        const orderCount = Number(row.order_count ?? "0");
        campaign.attributedOrders += orderCount;
        if (row.currency_code && row.currency_minor_unit_exponent !== null && orderCount > 0) {
          campaign.recordedOrderValuesByCurrency.push({
            currencyCode: row.currency_code,
            currencyMinorUnitExponent: row.currency_minor_unit_exponent,
            attributedOrders: orderCount,
            recordedOrderValueMinorUnits: row.recorded_order_value
          });
        }
      }
      const campaignResults = [...campaigns.values()].map(campaign => ({
        ...campaign,
        currencyCode: campaign.recordedOrderValuesByCurrency.length === 1
          ? campaign.recordedOrderValuesByCurrency[0]!.currencyCode : null,
        currencyMinorUnitExponent: campaign.recordedOrderValuesByCurrency.length === 1
          ? campaign.recordedOrderValuesByCurrency[0]!.currencyMinorUnitExponent : null,
        recordedOrderValueMinorUnits: campaign.recordedOrderValuesByCurrency.length === 1
          ? campaign.recordedOrderValuesByCurrency[0]!.recordedOrderValueMinorUnits : null
      }));
      const totals = campaignResults.reduce((result, campaign) => ({
        leads: result.leads + campaign.leads,
        customers: result.customers + campaign.customers,
        convertedLeads: result.convertedLeads + campaign.convertedLeads,
        attributedOrders: result.attributedOrders + campaign.attributedOrders
      }), { leads: 0, customers: 0, convertedLeads: 0, attributedOrders: 0 });
      const findings: string[] = [];
      if (totals.leads === 0) {
        findings.push("برای ارزیابی جذب، هنوز سرنخ منتسبی در کمپین‌های بررسی‌شده ثبت نشده است.");
      } else if (totals.convertedLeads === 0) {
        findings.push("سرنخ ثبت شده اما تبدیل ثبت‌شده‌ای دیده نمی‌شود؛ کیفیت مخاطب و پیگیری بررسی شود.");
      } else if (totals.attributedOrders === 0) {
        findings.push("تبدیل مشتری ثبت شده اما سفارش منتسبی وجود ندارد؛ مسیر خرید و تناسب پیشنهاد بررسی شود.");
      } else {
        findings.push("قیف جذب تا سفارش دارای داده ثبت‌شده است؛ عملکرد کمپین‌ها به تفکیک کانال مقایسه شود.");
      }
      const unconvertedLeads = Math.max(0, totals.leads - totals.convertedLeads);
      return response.status(200).json({
        campaigns: campaignResults,
        analysis: {
          capability: "analysis",
          mode: "local_rules_no_external_ai",
          scope: "latest_100_campaigns",
          metrics: totals,
          findings
        },
        recovery: {
          capability: "recovery",
          mode: "local_rules_no_external_ai",
          unconvertedLeadCount: unconvertedLeads,
          suggestedAction: unconvertedLeads > 0
            ? "سرنخ‌های تبدیل‌نشده را بررسی و برای هر مورد از پیشنهاد پیگیری استفاده کنید."
            : "در داده کمپین‌های بررسی‌شده، سرنخ تبدیل‌نشده‌ای ثبت نشده است.",
          suggestionEndpoint: "/marketing/agent/recovery/suggest",
          taskCreated: false,
          messageSent: false
        },
        limitations: [
          "تحلیل بر اساس حداکثر ۱۰۰ کمپین اخیر و داده‌های ثبت‌شده همان فروشگاه است.",
          "Attributed order value is a recorded order amount, not proof of payment, revenue recognition or profit.",
          "Ad spend and platform-level attribution are not included in this tenant report.",
          "Recovery counts are not a claim that a lead is stale or ready to buy; each follow-up suggestion requires seller review."
        ]
      });
    }).catch(error => fail(response, error));
  });

  return router;
}
