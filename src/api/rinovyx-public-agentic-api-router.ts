import { createHash, randomUUID } from "node:crypto";
import express, { Router, type Request, type RequestHandler, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import type { Pool } from "pg";
import { createPostgresRinovyxAgenticLedger } from "../agent/postgres-rinovyx-agentic-engine-ledger.js";
import { createRinovyxAgenticMarketingEngine, RINOVYX_AGENTIC_ENGINE_VERSION } from "../core/rinovyx-agentic-marketing-engine.js";
import type { RinovyxMarketingProductContext, RinovyxMarketingChannel } from "../core/rinovyx-marketing-engine.js";
import { RinovyxLocalAgentOrchestrator } from "../core/rinovyx-local-agent-orchestrator.js";
import { RINOVYX_OPENAI_COMPATIBLE_MARKETING_PROVIDER } from "../core/rinovyx-marketing-language-model.js";
import type { RinovyxCharacter } from "../core/rinovyx-marketing-persona.js";
import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import { withRinovyxApiKeyTenantTransaction } from "../persistence/rinovyx-api-key-tenant-transaction.js";
import type { RinovyxAgenticApiKeyCredential } from "./rinovyx-agentic-api-key-auth.js";
import { createRinovyxAgenticApiKeyAuthMiddleware, requireRinovyxAgenticApiKeyScope } from "./rinovyx-agentic-api-key-auth.js";
import { PostgresRateLimitStore } from "../persistence/postgres-rate-limit-store.js";

const CHANNELS = new Set<RinovyxMarketingChannel>(["instagram", "website", "referral", "offline"]);
const GOALS = new Set(["awareness", "consideration", "purchase_intent"]);
const CATEGORY_LABELS: Readonly<Record<string, string>> = Object.freeze({
  apparel: "پوشاک",
  jewelry_accessories: "زیورآلات و اکسسوری",
  bags_shoes: "کیف و کفش",
  decor_handicrafts_art: "دکوراسیون و صنایع دستی",
  cosmetics_personal_care: "آرایشی و مراقبت شخصی",
  home_kitchen: "خانه و آشپزخانه",
  toys_children: "اسباب‌بازی و محصولات کودک",
  books_stationery_cultural: "کتاب و نوشت‌افزار",
  food_home_made: "مواد غذایی و خوراکی خانگی",
  tools_equipment_parts: "ابزار و قطعات"
});
const MAX_BODY_BYTES = 32 * 1024;
const MAX_DESCRIPTION_CHARS = 5_000;

interface DraftInput {
  readonly product: {
    readonly name: string;
    readonly description: string | null;
    readonly category: string | null;
    readonly attributes: readonly { readonly name: string; readonly value: string }[];
    readonly priceProvided: boolean;
  };
  readonly channel: RinovyxMarketingChannel;
  readonly goal: "awareness" | "consideration" | "purchase_intent";
  readonly persona: "hana" | "hamid";
  readonly variants: 1 | 2 | 3;
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}
function exactKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(value).every(key => allowed.includes(key));
}
function boundedText(value: unknown, min: number, max: number): value is string {
  return typeof value === "string" && value.trim() === value &&
    value.length >= min && value.length <= max &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(value);
}

export function parseRinovyxPublicMarketingDraftInput(value: unknown): DraftInput | null {
  if (!record(value) || !exactKeys(value, ["product", "channel", "goal", "persona", "language", "variants"]) ||
      !record(value.product) || !exactKeys(value.product, ["name", "description", "category", "attributes", "price"]) ||
      !boundedText(value.product.name, 1, 200) ||
      (value.product.description !== undefined && !boundedText(value.product.description, 0, MAX_DESCRIPTION_CHARS)) ||
      (value.product.category !== undefined && !boundedText(value.product.category, 1, 80)) ||
      !CHANNELS.has(value.channel as RinovyxMarketingChannel) ||
      !GOALS.has(String(value.goal)) ||
      (value.persona !== undefined && value.persona !== "hana" && value.persona !== "hamid") ||
      (value.language !== undefined && value.language !== "fa") ||
      (value.variants !== undefined && (!Number.isInteger(value.variants) || Number(value.variants) < 1 || Number(value.variants) > 3))) {
    return null;
  }

  let priceProvided = false;
  if (value.product.price !== undefined) {
    if (!record(value.product.price) || !exactKeys(value.product.price, ["amount", "currency"]) ||
        typeof value.product.price.amount !== "number" || !Number.isFinite(value.product.price.amount) ||
        value.product.price.amount <= 0 ||
        !boundedText(value.product.price.currency, 3, 3) ||
        !/^[A-Z]{3}$/u.test(value.product.price.currency)) return null;
    priceProvided = true;
  }

  const attributes: Array<{ name: string; value: string }> = [];
  if (value.product.attributes !== undefined) {
    if (!Array.isArray(value.product.attributes) || value.product.attributes.length > 40) return null;
    for (const item of value.product.attributes) {
      if (!record(item) || !exactKeys(item, ["name", "value"]) ||
          !boundedText(item.name, 1, 80) || !boundedText(item.value, 1, 300)) return null;
      attributes.push({ name: item.name, value: item.value });
    }
  }

  return Object.freeze({
    product: Object.freeze({
      name: value.product.name,
      description: typeof value.product.description === "string" ? value.product.description : null,
      category: typeof value.product.category === "string" ? value.product.category : null,
      attributes: Object.freeze(attributes),
      priceProvided
    }),
    channel: value.channel as RinovyxMarketingChannel,
    goal: value.goal as DraftInput["goal"],
    persona: value.persona === "hamid" ? "hamid" : "hana",
    variants: (value.variants ?? 3) as 1 | 2 | 3
  });
}

function sendError(response: Response, status: number, code: string, message: string, retryable = false): void {
  response.status(status).json({
    error: { code, message, request_id: randomUUID(), retryable, details: [] }
  });
}

function toProductContext(input: DraftInput): RinovyxMarketingProductContext {
  const attributeText = input.product.attributes.map(item => item.name + ": " + item.value).join("\n");
  const description = [input.product.description, attributeText].filter(Boolean).join("\n");
  return {
    storeName: "فروشگاه",
    businessDescription: null,
    websiteUrl: null,
    productName: input.product.name,
    productDescription: description || null,
    productCategory: input.product.category
      ? CATEGORY_LABELS[input.product.category] ?? input.product.category
      : null,
    // Caller-supplied prices are deliberately excluded from generation and evidence.
    priceMinorUnits: "",
    currencyCode: null,
    channel: input.channel,
    character: input.persona as RinovyxCharacter
  };
}

function outputEnvelope(output: unknown, input: DraftInput, operationId: string, replayed: boolean) {
  if (!record(output) || !Array.isArray(output.variants) ||
      !Array.isArray(output.missingInformation) || !Array.isArray(output.safetyNotes) ||
      typeof output.caption !== "string" || typeof output.callToAction !== "string") {
    throw new TypeError("Marketing engine returned an invalid draft shape.");
  }
  const intelligence = record(output.marketingIntelligence) ? output.marketingIntelligence : {};
  const variants = output.variants.slice(0, input.variants).map((text: unknown, index: number) => ({
    angle: Array.isArray(output.variantAngles) ? output.variantAngles[index] : "مشخصه مستند",
    text,
    rationale: Array.isArray(intelligence.variantRationales)
      ? intelligence.variantRationales[index] : undefined
  }));
  const warnings = [
    "تمام اطلاعات محصول از درخواست مشتری دریافت شده و تأیید مستقل پلتفرم محسوب نمی‌شود.",
    ...(input.product.priceProvided
      ? ["قیمت ارسالی در تولید محتوا استفاده نشده و مرجع مالی یا اثبات قیمت نیست."]
      : []),
    "خروجی پیش‌نویس است؛ انتشار، ارسال پیام یا خرید تبلیغات انجام نشده.",
    ...(Array.isArray(output.safetyNotes) ? output.safetyNotes : [])
  ];
  const recommendedMetric = typeof intelligence.recommendedMetric === "string"
    ? intelligence.recommendedMetric
    : "نرخ تعامل یا کلیک باید با ابزار اندازه‌گیری معتبر ثبت شود.";
  const experimentHypothesis = typeof intelligence.experimentHypothesis === "string"
    ? intelligence.experimentHypothesis
    : "عملکرد نسخه‌ها باید با آزمون مقایسه‌ای و نمونه کافی ارزیابی شود.";
  return {
    request_id: randomUUID(),
    operation_id: operationId,
    status: "completed" as const,
    engine_version: RINOVYX_AGENTIC_ENGINE_VERSION,
    policy_version: "rinovyx-public-marketing-v1",
    replayed,
    variants,
    evidence_used: [
      "نام و مشخصات محصول ارسالی در همین درخواست؛ منبع اظهارشده مشتری و تأییدنشده."
    ],
    assumptions: [
      "اطلاعات ارسالی درباره محصول برای تهیه پیش‌نویس اولیه درست فرض شده، اما راستی‌آزمایی نشده است.",
      "مخاطب هدف از هدف بازاریابی و دسته‌بندی اعلام‌شده به‌صورت فرضیه پیشنهاد می‌شود."
    ],
    missing_information: output.missingInformation,
    warnings,
    recommended_cta: output.callToAction,
    measurement_plan: [
      recommendedMetric,
      experimentHypothesis,
      "رویداد بازدید یا کلیک به‌تنهایی اثبات‌کننده پرداخت یا رابطه علّی با فروش نیست."
    ]
  };
}

export interface RinovyxPublicAgenticApi {
  readonly middleware: Router;
  readonly router: Router;
}

/**
 * Public draft API foundation. It is intentionally not mounted by default.
 * Public requests use only caller-declared product context and local generation:
 * no private seller records, no authoritative price, no remote model dispatch.
 */
export function createRinovyxPublicAgenticApi(
  pool: Pool,
  rateLimitHashKey: Buffer
): RinovyxPublicAgenticApi {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  if (!Buffer.isBuffer(rateLimitHashKey) || rateLimitHashKey.length !== 32) {
    throw new TypeError("A 32-byte rate-limit hash key is required.");
  }

  const tenantPool = createTenantSqlPool(pool);
  const auth = createRinovyxAgenticApiKeyAuthMiddleware(pool);
  const keyStore = new PostgresRateLimitStore(pool, rateLimitHashKey, "rinovyx-public-key");
  const tenantStore = new PostgresRateLimitStore(pool, rateLimitHashKey, "rinovyx-public-tenant");

  const middleware = Router();
  middleware.use(auth);
  middleware.use(rateLimit({
    windowMs: 60_000,
    limit: 30,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    store: keyStore,
    keyGenerator: (_request, response) => {
      const credential = response.locals.rinovyxAgenticApiKey as RinovyxAgenticApiKeyCredential | undefined;
      if (!credential) throw new Error("API-key identity is unavailable.");
      return credential.keyId;
    },
    passOnStoreError: false
  }));
  middleware.use(rateLimit({
    windowMs: 60_000,
    limit: 120,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    store: tenantStore,
    keyGenerator: (_request, response) => {
      const credential = response.locals.rinovyxAgenticApiKey as RinovyxAgenticApiKeyCredential | undefined;
      if (!credential) throw new Error("API-key tenant identity is unavailable.");
      return credential.tenantId;
    },
    passOnStoreError: false
  }));

  const router = Router();
  const orchestrator = new RinovyxLocalAgentOrchestrator(RINOVYX_OPENAI_COMPATIBLE_MARKETING_PROVIDER);

  router.get("/operations/:operationId", requireRinovyxAgenticApiKeyScope("marketing.draft"),
    async (request: Request, response: Response): Promise<void> => {
      response.setHeader("Cache-Control", "no-store");
      const credential = response.locals.rinovyxAgenticApiKey as RinovyxAgenticApiKeyCredential | undefined;
      const operationId = request.params.operationId;
      if (!credential) { sendError(response, 401, "unauthorized", "کلید دسترسی معتبر ارائه نشده است."); return; }
      if (typeof operationId !== "string" || !/^[a-f0-9]{64}$/u.test(operationId)) {
        sendError(response, 400, "invalid_operation_id", "شناسه عملیات معتبر نیست.");
        return;
      }
      try {
        const rows = await withRinovyxApiKeyTenantTransaction(
          tenantPool, credential, "marketing.draft",
          transaction => transaction.query<{
            operation_id: string;
            state: "RESERVED" | "DISPATCHED" | "COMPLETED" | "UNKNOWN_OUTCOME";
            updated_at: Date | string;
          }>(
            "SELECT operation_id, state, updated_at FROM public.rinovyx_agentic_engine_get_status($1,$2)",
            [credential.tenantId, operationId]
          )
        );
        const row = rows[0];
        if (!row) { sendError(response, 404, "operation_not_found", "عملیات پیدا نشد یا به این کلید تعلق ندارد."); return; }
        const status = row.state === "RESERVED" ? "accepted" :
          row.state === "DISPATCHED" ? "running" :
          row.state === "COMPLETED" ? "completed" : "pending_reconciliation";
        response.status(200).json({
          operation_id: row.operation_id,
          status,
          updated_at: new Date(row.updated_at).toISOString(),
          retry_guidance: status === "pending_reconciliation"
            ? "درخواست را دوباره اجرا نکنید؛ ابتدا با پشتیبانی برای تطبیق نتیجه تماس بگیرید."
            : status === "completed"
              ? "برای دریافت امن نتیجه، همان درخواست اولیه را با همان Idempotency-Key تکرار کنید."
              : "تا مشخص‌شدن وضعیت، همان Idempotency-Key را حفظ کنید و کلید تازه نسازید."
        });
      } catch {
        sendError(response, 503, "temporarily_unavailable", "وضعیت عملیات موقتاً قابل دریافت نیست.", true);
      }
    }
  );

  router.post("/marketing/drafts", requireRinovyxAgenticApiKeyScope("marketing.draft"),
    async (request: Request, response: Response): Promise<void> => {
      response.setHeader("Cache-Control", "no-store");
      const credential = response.locals.rinovyxAgenticApiKey as RinovyxAgenticApiKeyCredential | undefined;
      if (!credential) { sendError(response, 401, "unauthorized", "کلید دسترسی معتبر ارائه نشده است."); return; }

      const input = parseRinovyxPublicMarketingDraftInput(request.body);
      if (!input) { sendError(response, 400, "invalid_request", "ساختار یا فیلدهای درخواست معتبر نیستند."); return; }
      const idempotencyKey = request.get("Idempotency-Key");
      if (!idempotencyKey || idempotencyKey.trim() !== idempotencyKey ||
          idempotencyKey.length > 200 || /[\u0000-\u001f\u007f-\u009f]/u.test(idempotencyKey)) {
        sendError(response, 400, "idempotency_key_required", "هدر Idempotency-Key معتبر و الزامی است.");
        return;
      }

      const operationId = createHash("sha256")
        .update(credential.tenantId + "\0" + idempotencyKey, "utf8")
        .digest("hex");
      const subjectId = "api-key:" + credential.keyId;
      const principal = {
        tenantId: credential.tenantId,
        subjectId,
        permissions: ["marketing.draft"]
      } as const;

      const ledger = createPostgresRinovyxAgenticLedger(
        credential.tenantId,
        (tenantId, _permission, work) => {
          if (tenantId !== credential.tenantId) throw new Error("Tenant scope mismatch.");
          return withRinovyxApiKeyTenantTransaction(
            tenantPool, credential, "marketing.draft", work
          );
        }
      );
      const engine = createRinovyxAgenticMarketingEngine({
        authorize: async candidate =>
          candidate.tenantId === credential.tenantId &&
          candidate.subjectId === subjectId &&
          candidate.permissions.includes("marketing.draft"),
        validate: (operation, value) =>
          operation === "marketing_draft" && record(value) &&
          record(value.context) && value.context.productName === input.product.name &&
          value.context.channel === input.channel,
        ledger,
        execute: async () => {
          const draft = await orchestrator.run({
            agent: "marketing",
            context: toProductContext(input),
            sellerGoal: input.goal
          });
          return { output: draft, usage: { quantity: 1, unit: "operation" as const } };
        }
      });

      const result = await engine.run(principal, {
        tenantId: credential.tenantId,
        subjectId,
        operationId,
        idempotencyKey,
        operation: "marketing_draft",
        input: {
          context: toProductContext(input),
          goal: input.goal,
          persona: input.persona,
          variants: input.variants
        }
      });

      if (result.status !== "completed") {
        if (result.status === "pending_reconciliation") {
          sendError(response, 503, "operation_pending_reconciliation", result.message, true);
          return;
        }
        const status = result.code === "FORBIDDEN" ? 403 :
          result.code === "QUOTA_EXCEEDED" ? 429 :
          result.code === "IDEMPOTENCY_CONFLICT" ? 409 : 400;
        sendError(response, status, result.code.toLowerCase(), result.message, status === 429);
        return;
      }

      try {
        response.status(200).json(outputEnvelope(result.output, input, operationId, result.replayed));
      } catch {
        sendError(response, 500, "invalid_engine_response", "خروجی موتور قابل استفاده نیست؛ درخواست دوباره اجرا نشود.", false);
      }
    }
  );

  return { middleware, router };
}

export function createRinovyxPublicAgenticJsonParser(): RequestHandler {
  return express.json({ limit: MAX_BODY_BYTES, strict: true });
}
