import { createHash, randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import { createPostgresRinovyxAgenticLedger } from "../agent/postgres-rinovyx-agentic-engine-ledger.js";
import { createRinovyxRinaConversationUsageAdapter } from "../agent/rinovyx-rina-conversation-usage-adapter.js";
import { markDurableAiProviderUsageDispatched, markDurableAiProviderUsageUnknown, releaseDurableAiProviderUsageBeforeDispatch, reserveDurableAiProviderUsage, settleDurableAiProviderUsage } from "../agent/postgres-ai-provider-usage-ledger.js";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal, type AuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { createRinovyxRinaToolRegistry } from "../core/rinovyx-rina-tool-registry.js";
import { RinovyxRinaConversationCapabilityUnavailableError, type RinovyxRinaConversationCapabilityPort } from "../core/rinovyx-rina-conversation-capability.js";
import { createPostgresRinovyxRinaConversationStore } from "../persistence/postgres-rinovyx-rina-conversation-store.js";
import { createPostgresRinovyxRinaCatalog } from "../persistence/postgres-rinovyx-rina-catalog.js";
import { createPostgresRinovyxRinaLeadQueue } from "../persistence/postgres-rinovyx-rina-lead-queue.js";
import { type RinovyxMarketingChannel, type RinovyxMarketingProductContext } from "../core/rinovyx-marketing-engine.js";
import { createRinovyxAgenticMarketingEngine } from "../core/rinovyx-agentic-marketing-engine.js";
import type { RinovyxCharacter } from "../core/rinovyx-marketing-persona.js";
import type { RinovyxMarketingUsageGuard } from "../core/rinovyx-marketing-language-provider.js";
import { RinovyxMarketingAgentCapabilityUnavailableError, type RinovyxMarketingAgentCapabilityPort } from "../core/rinovyx-marketing-agent-capability.js";
import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import { MerchantSuspendedError, TenantAuthorizationError, TenantPersistenceError, type TenantTransaction } from "../persistence/tenant-transaction.js";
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
  readonly product_updated_at: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const CHANNELS = new Set<RinovyxMarketingChannel>(["instagram", "website", "referral", "offline"]);
const SELLER_GOALS = new Set(["awareness", "consideration", "purchase_intent"]);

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

function createMarketingUsageGuard(input: {
  readonly pool: ReturnType<typeof createTenantSqlPool>;
  readonly principal: AuthenticatedPrincipal;
  readonly tenantId: string;
  readonly correlationId: string;
  readonly idempotencyKey: string | null;
  readonly auditSink: PostgresSecurityAuditSink;
}): RinovyxMarketingUsageGuard {
  const authorized = <Result>(
    execute: (transaction: TenantTransaction) => Promise<Result>,
    permission: "marketing.manage" | "marketing.read" = "marketing.manage"
  ) => runAuthorizedTenantOperation({
      pool: input.pool,
      principal: input.principal,
      tenantId: input.tenantId,
      resourceTenantId: input.tenantId,
      permission,
      audit: { sink: input.auditSink, correlationId: input.correlationId },
      execute
    });

  return {
    reserve: async request => {
      if (!input.idempotencyKey) return null;
      const reservation = await authorized(transaction => reserveDurableAiProviderUsage(transaction, {
        tenantId: input.tenantId,
        operationClass: request.operationClass,
        idempotencyKey: input.idempotencyKey!,
        requestFingerprint: request.requestFingerprint,
        reservationId: randomUUID()
      }), "marketing.manage");
      if (!reservation) return null;
      return {
        state: reservation.state,
        providerId: reservation.providerId,
        modelId: reservation.modelId,
        maximumInputTokens: reservation.maximumInputTokens,
        maximumOutputTokens: reservation.maximumOutputTokens,
        markDispatched: async () => authorized(transaction =>
          markDurableAiProviderUsageDispatched(transaction, input.tenantId, reservation.reservationId),
          "marketing.manage"
        ),
        // Accounting transitions must remain possible if the merchant is
        // suspended after dispatch. Read permission preserves tenant membership
        // and RLS while avoiding the commercial-write suspension gate.
        markUnknownOutcome: async () => {
          await authorized(transaction =>
            markDurableAiProviderUsageUnknown(transaction, input.tenantId, reservation.reservationId),
            "marketing.read"
          );
        },
        settle: usage => authorized(transaction =>
          settleDurableAiProviderUsage(transaction, {
            tenantId: input.tenantId,
            reservationId: reservation.reservationId,
            inputTokens: usage.inputTokens,
            outputTokens: usage.outputTokens,
            providerRequestId: usage.providerRequestId,
            evidenceHash: usage.evidenceHash
          }),
          "marketing.read"
        ),
        releaseBeforeDispatch: async evidenceHash => {
          await authorized(transaction =>
            releaseDurableAiProviderUsageBeforeDispatch(
              transaction, input.tenantId, reservation.reservationId, evidenceHash
            ),
            "marketing.read"
          );
        }
      };
    }
  };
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
  if (error instanceof RinovyxMarketingAgentCapabilityUnavailableError || error instanceof RinovyxRinaConversationCapabilityUnavailableError) response.status(503).json({ error: "marketing_agent_unavailable" });
  else if (error instanceof MerchantSuspendedError) response.status(423).json({ error: "merchant_suspended" });
  else if (error instanceof TenantAuthorizationError) response.status(404).json({ error: "tenant_not_found" });
  else if (error instanceof TenantPersistenceError && error.databaseCode === "23505") response.status(409).json({ error: "idempotency_conflict" });
  else if (error instanceof TenantPersistenceError) response.status(503).json({ error: "tenant_service_unavailable" });
  else response.status(500).json({ error: "internal_error" });
}

/** Tenant-protected draft endpoint. Publication is impossible; provider spend requires durable budget admission. */
export function createRinovyxMarketingAgentRouter(
  pool: Pool,
  marketingCapability?: RinovyxMarketingAgentCapabilityPort,
  rinaConversationCapability?: RinovyxRinaConversationCapabilityPort
): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();
  const tenantPool = createTenantSqlPool(pool);
  const auditSink = new PostgresSecurityAuditSink(pool);

  // Read-only catalog discovery tool for Rina. The tenant boundary is enforced
  // by the authenticated principal, membership check, transaction scope and RLS.
  router.get("/marketing/agent/catalog-search", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantSelector(request, response);
    if (!tenantId) return;

    const rawQuery = request.query.q;
    if (rawQuery !== undefined && typeof rawQuery !== "string") {
      response.status(400).json({ error: "invalid_catalog_query" });
      return;
    }
    const query = typeof rawQuery === "string" ? rawQuery.normalize("NFC").trim() : "";
    if (query.length > 80 || /[\u0000-\u001f\u007f-\u009f]/u.test(query)) {
      response.status(400).json({ error: "invalid_catalog_query" });
      return;
    }

    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool,
      principal,
      tenantId,
      resourceTenantId: tenantId,
      permission: "marketing.read",
      audit: { sink: auditSink, correlationId },
      execute: async tx => {
        const rows = await tx.query<{
          product_id: string;
          name: string;
          description: string | null;
          category_code: string | null;
          price_minor_units: string;
          currency_code: string | null;
          stock_quantity: number | null;
          availability_status: "active" | "out_of_stock" | "inactive";
          updated_at: string;
        }>(
          "SELECT p.product_id::text AS product_id, p.name, p.description, p.category_code, " +
          "p.price_minor_units::text AS price_minor_units, t.currency_code, p.stock_quantity, " +
          "p.availability_status, p.updated_at::text AS updated_at " +
          "FROM products p JOIN tenants t ON t.id = p.tenant_id " +
          "WHERE p.tenant_id = $1 AND p.archived_at IS NULL " +
          "AND ($2 = '' OR position(lower($2) in lower(coalesce(p.name, '') || ' ' || coalesce(p.description, ''))) > 0) " +
          "ORDER BY p.updated_at DESC, p.product_id ASC LIMIT 20",
          [tenantId, query]
        );
        return rows.map(row => ({
          productId: row.product_id,
          name: row.name,
          description: row.description,
          categoryCode: row.category_code,
          category: productCategoryLabel(row.category_code),
          priceMinorUnits: row.price_minor_units,
          currencyCode: row.currency_code,
          stockQuantity: row.stock_quantity,
          availabilityStatus: row.availability_status,
          updatedAt: row.updated_at
        }));
      }
    }).then(products => {
      response.status(200).json({
        tool: "catalog.search",
        tenantScoped: true,
        query,
        limit: 20,
        products
      });
    }).catch(error => fail(response, error));
  });

  // Read-only detail lookup; product ownership is re-checked inside the tenant transaction.
  router.get("/marketing/agent/catalog/:productId", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantSelector(request, response);
    if (!tenantId) return;
    const productId = request.params.productId;
    if (typeof productId !== "string" || !UUID.test(productId)) {
      response.status(400).json({ error: "invalid_product_id" });
      return;
    }

    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool,
      principal,
      tenantId,
      resourceTenantId: tenantId,
      permission: "marketing.read",
      audit: { sink: auditSink, correlationId },
      execute: async tx => {
        const rows = await tx.query<{
          product_id: string;
          name: string;
          description: string | null;
          sku: string | null;
          category_code: string | null;
          price_minor_units: string;
          currency_code: string | null;
          stock_quantity: number | null;
          availability_status: "active" | "out_of_stock" | "inactive";
          created_at: string;
          updated_at: string;
        }>(
          "SELECT p.product_id::text AS product_id, p.name, p.description, p.sku, p.category_code, " +
          "p.price_minor_units::text AS price_minor_units, t.currency_code, p.stock_quantity, " +
          "p.availability_status, p.created_at::text AS created_at, p.updated_at::text AS updated_at " +
          "FROM products p JOIN tenants t ON t.id = p.tenant_id " +
          "WHERE p.tenant_id = $1 AND p.product_id = $2::uuid AND p.archived_at IS NULL LIMIT 1",
          [tenantId, productId]
        );
        const row = rows[0];
        if (!row) return null;
        return {
          productId: row.product_id,
          name: row.name,
          description: row.description,
          sku: row.sku,
          categoryCode: row.category_code,
          category: productCategoryLabel(row.category_code),
          priceMinorUnits: row.price_minor_units,
          currencyCode: row.currency_code,
          stockQuantity: row.stock_quantity,
          availabilityStatus: row.availability_status,
          createdAt: row.created_at,
          updatedAt: row.updated_at
        };
      }
    }).then(product => {
      if (!product) { response.status(404).json({ error: "product_not_found" }); return; }
      response.status(200).json({ tool: "catalog.get_product", tenantScoped: true, product });
    }).catch(error => fail(response, error));
  });

  // Durable seller-owned lead review queue. Reviewing a lead never sends outreach.
  router.get("/marketing/agent/leads", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantSelector(request, response);
    if (!tenantId) return;
    const rawLimit = request.query.limit;
    if (rawLimit !== undefined && (typeof rawLimit !== "string" || !/^\\d{1,2}$/u.test(rawLimit))) {
      response.status(400).json({ error: "invalid_lead_limit" });
      return;
    }
    const limit = rawLimit === undefined ? 30 : Number(rawLimit);
    if (limit < 1 || limit > 50) { response.status(400).json({ error: "invalid_lead_limit" }); return; }
    const correlationId = randomUUID();
    const queue = createPostgresRinovyxRinaLeadQueue({ pool, principal, auditSink, correlationId });
    void queue.listPending({ tenantId, subjectId: principal.userId }, limit).then(leads => {
      response.status(200).json({
        leads,
        policy: {
          externalOutreachEnabled: false,
          automaticMessagingEnabled: false,
          automaticPublicationEnabled: false,
          reviewApprovalMeansSellerReviewedOnly: true
        }
      });
    }).catch(error => fail(response, error));
  });

  router.post("/marketing/agent/leads/:leadId/review", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantSelector(request, response);
    if (!tenantId) return;
    const leadId = request.params.leadId;
    const body: unknown = request.body;
    if (typeof leadId !== "string" || !UUID.test(leadId) ||
        !body || typeof body !== "object" || Array.isArray(body)) {
      response.status(400).json({ error: "invalid_lead_review_request" });
      return;
    }
    const input = body as Record<string, unknown>;
    if (Object.keys(input).length !== 1 || (input.decision !== "approved" && input.decision !== "rejected")) {
      response.status(400).json({ error: "invalid_lead_review_decision" });
      return;
    }
    const correlationId = randomUUID();
    const queue = createPostgresRinovyxRinaLeadQueue({ pool, principal, auditSink, correlationId });
    void queue.review({ tenantId, subjectId: principal.userId, leadId }, input.decision).then(updated => {
      if (!updated) { response.status(409).json({ error: "lead_not_pending_or_not_found" }); return; }
      response.status(200).json({
        leadId,
        reviewState: input.decision,
        externalOutreachPerformed: false,
        publicationPerformed: false
      });
    }).catch(error => fail(response, error));
  });

  router.post("/marketing/agent/conversation", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantSelector(request, response);
    if (!tenantId) return;
    if (!rinaConversationCapability) {
      response.status(503).json({ error: "rina_conversation_unavailable" });
      return;
    }

    const body: unknown = request.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      response.status(400).json({ error: "invalid_rina_conversation_request" });
      return;
    }
    const input = body as Record<string, unknown>;
    if (Object.keys(input).some(key => !["conversationId", "message"].includes(key)) ||
        typeof input.conversationId !== "string" || !UUID.test(input.conversationId) ||
        typeof input.message !== "string" || !input.message.trim() || input.message.length > 4_000 ||
        /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(input.message)) {
      response.status(400).json({ error: "invalid_rina_conversation_fields" });
      return;
    }
    const conversationId = input.conversationId;
    const message = input.message;

    const idempotencyKey = request.header("Idempotency-Key") ?? null;
    if (idempotencyKey === null) {
      response.status(400).json({ error: "idempotency_key_required" });
      return;
    }
    if (idempotencyKey.length < 1 || idempotencyKey.length > 200 ||
        idempotencyKey.trim() !== idempotencyKey ||
        /[\u0000-\u001f\u007f-\u009f]/u.test(idempotencyKey)) {
      response.status(400).json({ error: "invalid_idempotency_key" });
      return;
    }

    const correlationId = randomUUID();
    const conversations = createPostgresRinovyxRinaConversationStore({
      pool,
      principal,
      auditSink,
      correlationId
    });
    const catalog = createPostgresRinovyxRinaCatalog({
      pool,
      principal,
      tenantId,
      auditSink,
      correlationId
    });
    const usage = createRinovyxRinaConversationUsageAdapter(createMarketingUsageGuard({
      pool: tenantPool,
      principal,
      tenantId,
      correlationId,
      idempotencyKey,
      auditSink
    }));
    const rinaPrincipal = {
      tenantId,
      subjectId: principal.userId,
      permissions: ["marketing.read", "marketing.manage"]
    } as const;

    void rinaConversationCapability.turn({
      principal: rinaPrincipal,
      request: {
        tenantId,
        subjectId: principal.userId,
        conversationId,
        message
      },
      dependencies: {
        conversations,
        usage,
        tools: createRinovyxRinaToolRegistry(catalog),
        authorize: async candidate => {
          if (candidate.tenantId !== tenantId || candidate.subjectId !== principal.userId) return false;
          return runAuthorizedTenantOperation({
            pool: tenantPool,
            principal,
            tenantId,
            resourceTenantId: tenantId,
            permission: "marketing.manage",
            audit: { sink: auditSink, correlationId },
            execute: async () => true
          });
        }
      }
    }).then(result => {
      if (result.status === "completed") { response.status(200).json(result); return; }
      if (result.status === "pending_reconciliation") { response.status(202).json(result); return; }
      if (result.status === "unavailable") { response.status(503).json(result); return; }
      if (result.code === "QUOTA_EXCEEDED") { response.status(429).json(result); return; }
      if (result.code === "CONVERSATION_CONFLICT") { response.status(409).json(result); return; }
      if (result.code === "INVALID_MESSAGE") { response.status(400).json(result); return; }
      response.status(403).json(result);
    }).catch(error => fail(response, error));
  });

  router.post("/marketing/agent/draft", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantSelector(request, response);
    if (!tenantId) return;
    if (!marketingCapability) {
      response.status(503).json({ error: "marketing_agent_unavailable" });
      return;
    }

    const body: unknown = request.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      response.status(400).json({ error: "invalid_marketing_agent_request" });
      return;
    }
    const input = body as Record<string, unknown>;
    if (Object.keys(input).some(key => !["productId", "channel", "character", "sellerGoal"].includes(key)) ||
        typeof input.productId !== "string" || !UUID.test(input.productId) ||
        typeof input.channel !== "string" || !CHANNELS.has(input.channel as RinovyxMarketingChannel) ||
        (input.character !== undefined && !["hanieh", "hamid", "hana", "ario", "rina"].includes(String(input.character))) ||
        (input.sellerGoal !== undefined && (typeof input.sellerGoal !== "string" || !SELLER_GOALS.has(input.sellerGoal)))) {
      response.status(400).json({ error: "invalid_marketing_agent_fields" });
      return;
    }

    const idempotencyKey = request.header("Idempotency-Key") ?? null;
    if (idempotencyKey === null) {
      response.status(400).json({ error: "idempotency_key_required" });
      return;
    }
    if (
      idempotencyKey.length < 1 || idempotencyKey.length > 200 ||
      idempotencyKey.trim() !== idempotencyKey ||
      /[\u0000-\u001f\u007f-\u009f]/u.test(idempotencyKey)
    ) {
      response.status(400).json({ error: "invalid_idempotency_key" });
      return;
    }

    const productId = input.productId as string;
    const channel = input.channel as RinovyxMarketingChannel;
    const character = (input.character ?? "rina") as RinovyxCharacter;
    const sellerGoal = input.sellerGoal as "awareness" | "consideration" | "purchase_intent" | undefined;
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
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
          "p.price_minor_units::text AS price_minor_units, t.currency_code, p.updated_at::text AS product_updated_at " +
          "FROM tenants t JOIN products p ON p.tenant_id = t.id " +
          "WHERE t.id = $1 AND p.product_id = $2::uuid AND p.archived_at IS NULL " +
          "AND p.availability_status = 'active' " +
          "AND (p.stock_quantity IS NULL OR p.stock_quantity > 0)",
          [tenantId, productId]
        );
        const row = rows[0];
        if (!row) return null;
        const context = {
          storeName: row.store_name,
          businessDescription: row.business_description,
          websiteUrl: row.website_url,
          productName: row.product_name,
          productDescription: row.product_description,
          productCategory: productCategoryLabel(row.category_code),
          priceMinorUnits: row.price_minor_units,
          currencyCode: row.currency_code,
          channel,
          character
        };
        return { context, observedAt: row.product_updated_at };
      }
    }).then(async product => {
      if (!product) { response.status(404).json({ error: "active_product_not_found" }); return; }
      const { context, observedAt } = product;

      // The product engine owns operation-level idempotency. Provider token spend
      // remains independently guarded by the AI usage ledger inside the orchestrator.
      const agenticPrincipal = {
        tenantId,
        subjectId: principal.userId,
        permissions: ["marketing.manage", "marketing.read"]
      } as const;
      const operationId = createHash("sha256")
        .update(tenantId + "\\0" + idempotencyKey, "utf8")
        .digest("hex");
      const usageGuard = createMarketingUsageGuard({
        pool: tenantPool,
        principal,
        tenantId,
        correlationId,
        idempotencyKey,
        auditSink
      });
      const ledger = createPostgresRinovyxAgenticLedger(
        tenantId,
        (ledgerTenantId, permission, execute) => {
          if (ledgerTenantId !== tenantId) throw new TenantAuthorizationError();
          return runAuthorizedTenantOperation({
            pool: tenantPool,
            principal,
            tenantId,
            resourceTenantId: tenantId,
            permission,
            audit: { sink: auditSink, correlationId },
            execute
          });
        }
      );
      const agenticEngine = createRinovyxAgenticMarketingEngine({
        authorize: async candidate => {
          if (candidate.tenantId !== tenantId || candidate.subjectId !== principal.userId) return false;
          return runAuthorizedTenantOperation({
            pool: tenantPool,
            principal,
            tenantId,
            resourceTenantId: tenantId,
            permission: "marketing.manage",
            audit: { sink: auditSink, correlationId },
            execute: async () => true
          });
        },
        validate: (operation, value) => {
          if (operation !== "marketing_draft" || !value || typeof value !== "object" || Array.isArray(value)) return false;
          const candidate = value as Record<string, unknown>;
          return candidate.productId === productId &&
            candidate.channel === channel &&
            candidate.context !== null && typeof candidate.context === "object" && !Array.isArray(candidate.context) &&
            candidate.evidenceScope !== null && typeof candidate.evidenceScope === "object" && !Array.isArray(candidate.evidenceScope) &&
            (candidate.sellerGoal === null || SELLER_GOALS.has(String(candidate.sellerGoal)));
        },
        ledger,
        execute: async ({ operation, input: value }) => {
          if (operation !== "marketing_draft" || !value || typeof value !== "object" || Array.isArray(value)) {
            throw new TypeError("Unsupported agentic marketing operation.");
          }
          const payload = value as {
            readonly context: RinovyxMarketingProductContext;
            readonly sellerGoal: "awareness" | "consideration" | "purchase_intent" | null;
            readonly evidenceScope: { readonly tenantId: string; readonly productId: string; readonly observedAt: string };
          };
          const output = await marketingCapability.executeDraft({
            context: payload.context,
            ...(payload.sellerGoal === null ? {} : { sellerGoal: payload.sellerGoal }),
            evidenceScope: payload.evidenceScope,
            usageGuard
          });
          return { output, usage: { quantity: 1, unit: "operation" as const } };
        }
      });
      const engineResult = await agenticEngine.run(agenticPrincipal, {
        tenantId,
        subjectId: principal.userId,
        operationId,
        idempotencyKey,
        operation: "marketing_draft",
        input: {
          productId,
          channel,
          character,
          sellerGoal: sellerGoal ?? null,
          context,
          evidenceScope: { tenantId, productId, observedAt }
        }
      });
      if (engineResult.status !== "completed") {
        const statusCode = engineResult.status === "pending_reconciliation" ? 503 :
          engineResult.code === "QUOTA_EXCEEDED" ? 429 :
          engineResult.code === "FORBIDDEN" ? 403 : 400;
        response.status(statusCode).json({
          error: engineResult.status === "pending_reconciliation" ? "operation_pending_reconciliation" : engineResult.code.toLowerCase(),
          operationId
        });
        return;
      }
      const draft = engineResult.output;

      // Persist the successful operation audit in a short, fresh authorized transaction.
      await runAuthorizedTenantOperation({
        pool: tenantPool,
        principal,
        tenantId,
        resourceTenantId: tenantId,
        permission: "marketing.manage",
        audit: { sink: auditSink, correlationId },
        execute: async tx => {
          await recordSecurityAuditEvent(auditSink, {
            type: "privileged.action",
            outcome: "succeeded",
            correlationId,
            actorUserId: principal.userId,
            tenantId,
            resourceType: "rinovyx.marketing_agent_draft",
            resourceId: productId
          }, tx);
        }
      });
      response.status(200).json({ draft });
    }).catch(error => fail(response, error));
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
        landing_views: string;
        unique_visitors: string;
        signup_completions: string;
        growth_order_events: string;
        currency_code: string | null;
        currency_minor_unit_exponent: number | null;
      }>(
        `WITH campaign_scope AS (
           SELECT campaign_id, name, channel, status, source_code, created_at, starts_at, ends_at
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
         ), growth_stats AS (
           SELECT growth_link.campaign_code,
                  count(*) FILTER (WHERE event.event_type = 'landing_view')::text AS landing_views,
                  count(DISTINCT event.visitor_hash) FILTER (WHERE event.event_type = 'landing_view')::text AS unique_visitors,
                  count(*) FILTER (WHERE event.event_type = 'signup_completed')::text AS signup_completions,
                  count(*) FILTER (WHERE event.event_type = 'order_completed')::text AS growth_order_events
             FROM rinovyx_growth_links growth_link
             JOIN rinovyx_growth_attribution_events event
               ON event.tenant_id = growth_link.tenant_id
              AND event.link_code = growth_link.link_code
             JOIN campaign_scope campaign
               ON campaign.source_code = growth_link.campaign_code
            WHERE growth_link.tenant_id = $1
              AND growth_link.link_kind = 'campaign'
              AND event.occurred_at >= COALESCE(campaign.starts_at, campaign.created_at)
              AND event.occurred_at <= COALESCE(campaign.ends_at, now())
            GROUP BY growth_link.campaign_code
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
                COALESCE(gs.landing_views, '0') AS landing_views,
                COALESCE(gs.unique_visitors, '0') AS unique_visitors,
                COALESCE(gs.signup_completions, '0') AS signup_completions,
                COALESCE(gs.growth_order_events, '0') AS growth_order_events,
                os.currency_code, os.currency_minor_unit_exponent
           FROM campaign_scope c
           LEFT JOIN customer_stats cs ON cs.campaign_id = c.campaign_id
           LEFT JOIN growth_stats gs ON gs.campaign_code = c.source_code
           LEFT JOIN order_stats os ON os.campaign_id = c.campaign_id
          ORDER BY c.created_at DESC, c.campaign_id DESC, os.currency_code ASC`,
        [tenantId]
      )
    }).then(rows => {
      const campaigns = new Map<string, {
        campaignId: string; name: string; channel: string; status: string; sourceCode: string;
        leads: number; customers: number; convertedLeads: number; conversionRatePercent: number;
        attributedOrders: number;
        landingViews: number;
        uniqueVisitors: number;
        signupCompletions: number;
        growthOrderEvents: number;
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
            attributedOrders: 0,
            landingViews: Number(row.landing_views),
            uniqueVisitors: Number(row.unique_visitors),
            signupCompletions: Number(row.signup_completions),
            growthOrderEvents: Number(row.growth_order_events),
            recordedOrderValuesByCurrency: []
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
        findings.push("برای بررسی نتیجه جذب مشتری، هنوز هیچ مشتری بالقوه‌ای در برنامه‌های تبلیغاتی بررسی‌شده ثبت نشده است.");
      } else if (totals.convertedLeads === 0) {
        findings.push("مشتری بالقوه ثبت شده، اما هنوز خریدی ثبت نشده؛ مناسب‌بودن گروه مشتریان و پیگیری آن‌ها بررسی شود.");
      } else if (totals.attributedOrders === 0) {
        findings.push("مشتری خرید کرده، اما سفارشی به این برنامه تبلیغاتی وصل نشده؛ مسیر خرید و پیشنهاد محصول بررسی شود.");
      } else {
        findings.push("مسیر رسیدن مشتری تا ثبت سفارش اطلاعات کافی دارد؛ نتیجه برنامه‌های تبلیغاتی بر اساس روش تبلیغ مقایسه شود.");
      }
      return response.status(200).json({
        campaigns: campaignResults,
        analysis: {
          capability: "analysis",
          mode: "local_rules_no_external_ai",
          scope: "latest_100_campaigns",
          metrics: totals,
          findings
        },
        limitations: [
          "این بررسی بر پایه اطلاعات ثبت‌شده همان فروشگاه و حداکثر ۱۰۰ برنامه تبلیغاتی اخیر انجام می‌شود.",
          "مبلغ سفارش ثبت‌شده فقط مبلغ سفارش را نشان می‌دهد و به‌تنهایی پرداخت قطعی، درآمد نهایی یا سود را ثابت نمی‌کند.",
          "بازدید و رویدادهای رشد فقط از لینک‌های کمپین ثبت‌شده و در بازه کمپین شمرده می‌شوند؛ بازدید یکتا بر پایه شناسه مستعار است و به‌تنهایی اثبات‌کننده علاقه یا خرید نیست.",
          "رویداد تکمیل سفارش در سامانه رشد، شاخص ثبت رویداد است و جایگزین سفارش تأییدشده در جدول سفارش‌ها یا اثبات پرداخت نیست.",
          "هزینه تبلیغات و اطلاعات دقیق بازدید و خرید از هر بستر تبلیغاتی در این گزارش وجود ندارد.",
          "تعداد مشتریان بالقوه‌ای که هنوز خرید نکرده‌اند به معنی بی‌علاقگی یا آمادگی خرید آن‌ها نیست؛ این گزارش فقط شاخص‌های ثبت‌شده را خلاصه می‌کند و در این نسخه پیگیری خودکار یا ارسال پیام وجود ندارد."
        ]
      });
    }).catch(error => fail(response, error));
  });

  return router;
}
