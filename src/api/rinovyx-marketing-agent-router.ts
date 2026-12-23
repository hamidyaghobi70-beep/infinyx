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
import { createPostgresRinovyxRinaLeadQueue } from "../persistence/postgres-rinovyx-rina-lead-queue.js";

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

const PRODUCT_CATEGORY_LABELS: Readonly<Record<string, string>> = {
  apparel_bags_shoes: "پوشاک، کیف و کفش",
  jewelry_accessories: "زیورآلات و اکسسوری",
  home_kitchen_decor: "خانه، آشپزخانه و دکوراسیون",
  handicrafts_art: "صنایع‌دستی و محصولات هنری",
  beauty_personal_care: "زیبایی و مراقبت شخصی",
  food_grocery: "خوراکی و محصولات غذایی",
  toys_children: "کودک، اسباب‌بازی و سرگرمی",
  books_stationery: "کتاب، نوشت‌افزار و لوازم تحریر"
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
  readonly accessPermission?: "marketing.manage" | "marketing.read";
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
      }), input.accessPermission ?? "marketing.manage");
      if (!reservation) return null;
      return {
        state: reservation.state,
        providerId: reservation.providerId,
        modelId: reservation.modelId,
        maximumInputTokens: reservation.maximumInputTokens,
        maximumOutputTokens: reservation.maximumOutputTokens,
        markDispatched: async () => authorized(transaction =>
          markDurableAiProviderUsageDispatched(transaction, input.tenantId, reservation.reservationId),
          input.accessPermission ?? "marketing.manage"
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
    if (Object.keys(input).some(key => !["conversationId", "message", "assistantRole"].includes(key)) ||
        typeof input.conversationId !== "string" || !UUID.test(input.conversationId) ||
        typeof input.message !== "string" || !input.message.trim() || input.message.length > 4_000 ||
        (input.assistantRole !== undefined && input.assistantRole !== "marketing") ||
        /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(input.message)) {
      response.status(400).json({ error: "invalid_rina_conversation_fields" });
      return;
    }
    const conversationId = input.conversationId;
    const message = input.message;
    const assistantRole = "marketing" as const;
    const accessPermission = "marketing.manage" as const;
    const systemPrompt = undefined;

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
      correlationId,
      conversationPermission: accessPermission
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
      auditSink,
      accessPermission
    }));
    const rinaPrincipal = {
      tenantId,
      subjectId: principal.userId,
      permissions: [accessPermission]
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
        tools: createRinovyxRinaToolRegistry(catalog, { mode: assistantRole }),
        ...(systemPrompt ? { systemPrompt } : {}),
        authorize: async candidate => {
          if (candidate.tenantId !== tenantId || candidate.subjectId !== principal.userId) return false;
          return runAuthorizedTenantOperation({
            pool: tenantPool,
            principal,
            tenantId,
            resourceTenantId: tenantId,
            permission: accessPermission,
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
    if (Object.keys(input).some(key => !["productId", "channel"].includes(key)) ||
        typeof input.productId !== "string" || !UUID.test(input.productId) ||
        typeof input.channel !== "string" || !CHANNELS.has(input.channel as RinovyxMarketingChannel)) {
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
    const character: RinovyxCharacter = "rina";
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
            candidate.sellerGoal === null;
        },
        ledger,
        execute: async ({ operation, input: value }) => {
          if (operation !== "marketing_draft" || !value || typeof value !== "object" || Array.isArray(value)) {
            throw new TypeError("Unsupported agentic marketing operation.");
          }
          const payload = value as {
            readonly context: RinovyxMarketingProductContext;
            readonly sellerGoal: null;
            readonly evidenceScope: { readonly tenantId: string; readonly productId: string; readonly observedAt: string };
          };
          const output = await marketingCapability.executeDraft({
            context: payload.context,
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
          sellerGoal: null,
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
      const rawDraft = engineResult.output;
      if (!rawDraft || typeof rawDraft !== "object" || Array.isArray(rawDraft)) {
        response.status(503).json({ error: "marketing_draft_unavailable" });
        return;
      }
      const draftRecord = rawDraft as Record<string, unknown>;
      const rawVariants = Array.isArray(draftRecord.variants) ? draftRecord.variants : [];
      const variants = rawVariants.map(item => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object" && !Array.isArray(item) &&
            typeof (item as Record<string, unknown>).text === "string") {
          return (item as Record<string, string>).text;
        }
        return null;
      });
      const missingInformation = Array.isArray(draftRecord.missingInformation) &&
        draftRecord.missingInformation.every(item => typeof item === "string")
        ? draftRecord.missingInformation as string[] : null;
      const safetyNotes = Array.isArray(draftRecord.safetyNotes) &&
        draftRecord.safetyNotes.every(item => typeof item === "string")
        ? draftRecord.safetyNotes as string[] : null;
      if (variants.length !== 3 || variants.some(item => typeof item !== "string") ||
          typeof draftRecord.callToAction !== "string" || !missingInformation || !safetyNotes) {
        response.status(503).json({ error: "marketing_draft_unavailable" });
        return;
      }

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
      // Expose only product-copy fields. Internal campaign intelligence, strategy,
      // quality internals and attribution metadata are not part of the V1 assistant.
      response.status(200).json({
        draft: {
          variants,
          callToAction: draftRecord.callToAction,
          missingInformation,
          safetyNotes
        }
      });
    }).catch(error => fail(response, error));
  });


  // Seller consent is explicit and disabled by default. This preference controls
  // eligibility only; it does not activate sources or imply a live search.
  router.get("/marketing/agent/prospect-preferences", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantSelector(request, response);
    if (!tenantId) return;
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool,
      principal,
      tenantId,
      resourceTenantId: tenantId,
      permission: "marketing.read",
      audit: { sink: auditSink, correlationId },
      execute: async transaction => {
        const rows = await transaction.query<{
          enabled: boolean;
          discovery_modes: string[];
        }>(
          `SELECT enabled, discovery_modes
             FROM public.rinovyx_rina_prospect_preferences
            WHERE tenant_id = $1 AND user_id = $2::uuid
            LIMIT 1`,
          [tenantId, principal.userId]
        );
        return rows[0] ?? { enabled: false, discovery_modes: ["related_pages", "buyer_intent"] };
      }
    }).then(preferences => response.status(200).json({
      enabled: preferences.enabled,
      discoveryModes: preferences.discovery_modes
    })).catch(error => fail(response, error));
  });

  router.put("/marketing/agent/prospect-preferences", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantSelector(request, response);
    if (!tenantId) return;
    const body: unknown = request.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      response.status(400).json({ error: "invalid_prospect_preferences" }); return;
    }
    const input = body as Record<string, unknown>;
    const allowedKeys = new Set(["enabled", "discoveryModes"]);
    const modes = input.discoveryModes === undefined
      ? ["related_pages", "buyer_intent"]
      : input.discoveryModes;
    if (Object.keys(input).some(key => !allowedKeys.has(key)) ||
        typeof input.enabled !== "boolean" ||
        !Array.isArray(modes) || modes.length < 1 || modes.length > 2 ||
        modes.some(mode => mode !== "related_pages" && mode !== "buyer_intent") ||
        new Set(modes).size !== modes.length) {
      response.status(400).json({ error: "invalid_prospect_preferences" }); return;
    }
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool,
      principal,
      tenantId,
      resourceTenantId: tenantId,
      permission: "marketing.manage",
      audit: { sink: auditSink, correlationId },
      execute: async transaction => {
        const rows = await transaction.query<{
          enabled: boolean;
          discovery_modes: string[];
        }>(
          `INSERT INTO public.rinovyx_rina_prospect_preferences
             (tenant_id,user_id,enabled,discovery_modes)
           VALUES ($1,$2::uuid,$3,$4::text[])
           ON CONFLICT (tenant_id,user_id) DO UPDATE
             SET enabled = EXCLUDED.enabled,
                 discovery_modes = EXCLUDED.discovery_modes,
                 updated_at = clock_timestamp()
           RETURNING enabled, discovery_modes`,
          [tenantId, principal.userId, input.enabled, modes]
        );
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action",
          outcome: "succeeded",
          correlationId,
          actorUserId: principal.userId,
          tenantId,
          resourceType: "rinovyx.rina.prospect_preferences",
          resourceId: principal.userId
        }, transaction);
        const saved = rows[0];
        if (!saved) throw new Error("Rina prospect preferences were not persisted.");
        return saved;
      }
    }).then(preferences => response.status(200).json({
      saved: true,
      enabled: preferences.enabled,
      discoveryModes: preferences.discovery_modes
    })).catch(error => fail(response, error));
  });

  // Seller-facing Rina prospect review queue. Discovery ingestion is intentionally
  // worker-only; these routes expose only tenant-scoped public evidence pointers.
  router.get("/marketing/agent/leads", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantSelector(request, response);
    if (!tenantId) return;
    const rawLimit = request.query.limit;
    if (rawLimit !== undefined && (typeof rawLimit !== "string" || !/^\d{1,2}$/u.test(rawLimit))) {
      response.status(400).json({ error: "invalid_limit" }); return;
    }
    const queue = createPostgresRinovyxRinaLeadQueue({ pool, principal, auditSink, correlationId: randomUUID() });
    void queue.listPending({ tenantId, subjectId: principal.userId }, rawLimit === undefined ? 30 : Number(rawLimit))
      .then(leads => response.status(200).json({ leads, count: leads.length }))
      .catch(error => fail(response, error));
  });

  router.post("/marketing/agent/leads/:leadId/review", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantSelector(request, response);
    if (!tenantId) return;
    const leadId = request.params.leadId;
    const body: unknown = request.body;
    if (typeof leadId !== "string" || !UUID.test(leadId) || !body || typeof body !== "object" || Array.isArray(body) ||
        !["approved", "rejected"].includes(String((body as Record<string, unknown>).decision))) {
      response.status(400).json({ error: "invalid_lead_review" }); return;
    }
    const queue = createPostgresRinovyxRinaLeadQueue({ pool, principal, auditSink, correlationId: randomUUID() });
    void queue.review({ tenantId, subjectId: principal.userId, leadId }, (body as { decision: "approved" | "rejected" }).decision)
      .then(updated => response.status(updated ? 200 : 404).json(updated ? { reviewed: true, crmCustomerId: updated.crmCustomerId } : { error: "lead_not_found" }))
      .catch(error => fail(response, error));
  });

  // V1 deliberately excludes campaign-to-order attribution and performance claims.
  router.get("/marketing/agent/performance", (request: Request, response: Response): void => {
    if (!getAuthenticatedPrincipal(request)) { response.status(401).json({ error: "unauthorized" }); return; }
    response.status(410).json({ error: "marketing_performance_not_in_v1" });
  });

    return router;
}
