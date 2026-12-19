export const RINOVYX_RINA_TOOL_MAX_CALLS_PER_TURN = 4;
export const RINOVYX_RINA_TOOL_MAX_ARGUMENT_BYTES = 4_096;
export const RINOVYX_RINA_TOOL_MAX_RESULT_BYTES = 24_000;
export const RINOVYX_RINA_TOOL_TIMEOUT_MS = 5_000;

function withToolTimeout<T>(operation: () => Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Rina tool timed out")), timeoutMs);
  });
  return Promise.race([Promise.resolve().then(operation), timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

export type RinovyxRinaToolName = "store.get_profile" | "catalog.search" | "catalog.get_product" | "marketing.build_plan" | "marketing.create_draft";

export interface RinovyxRinaToolCall {
  readonly name: string;
  readonly arguments: unknown;
}

export interface RinovyxRinaToolResult {
  readonly name: RinovyxRinaToolName;
  readonly ok: boolean;
  readonly result?: unknown;
  readonly error?: "invalid_arguments" | "not_found" | "unavailable" | "result_too_large";
}

export interface RinovyxRinaCatalogPort {
  getStoreProfile(): Promise<unknown | null>;
  search(input: { readonly query: string; readonly limit: 20 }): Promise<unknown>;
  getProduct(input: { readonly productId: string }): Promise<unknown | null>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;

function boundedJson(value: unknown, maximumBytes: number): string | null {
  try {
    const serialized = JSON.stringify(value);
    if (typeof serialized !== "string" || Buffer.byteLength(serialized, "utf8") > maximumBytes) return null;
    return serialized;
  } catch {
    return null;
  }
}

function exactRecord(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const actual = Object.keys(value as Record<string, unknown>).sort();
  return actual.length === keys.length && actual.every((key, index) => key === [...keys].sort()[index]);
}

function parseSearchArguments(value: unknown): { query: string; limit: 20 } | null {
  if (!exactRecord(value, ["query"])) return null;
  const query = value.query;
  if (typeof query !== "string") return null;
  const normalized = query.normalize("NFC").trim();
  if (normalized.length > 80 || CONTROL.test(normalized)) return null;
  return { query: normalized, limit: 20 };
}

function parseMarketingPlanArguments(value: unknown): { goal: "awareness" | "consideration" | "purchase_intent" } | null {
  if (!exactRecord(value, ["goal"]) || !["awareness", "consideration", "purchase_intent"].includes(String(value.goal))) return null;
  return { goal: value.goal as "awareness" | "consideration" | "purchase_intent" };
}
function parseMarketingDraftArguments(value: unknown): { productId: string; channel: "instagram" | "storefront" | "referral" } | null {
  if (!exactRecord(value, ["productId", "channel"]) || typeof value.productId !== "string" || !UUID.test(value.productId) || !["instagram", "storefront", "referral"].includes(String(value.channel))) return null;
  return { productId: value.productId.toLowerCase(), channel: value.channel as "instagram" | "storefront" | "referral" };
}
function readProductEvidence(value: unknown): { name: string; description: string | null; availabilityStatus: string | null; stockQuantity: number | null } | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.name !== "string" || !row.name.trim()) return null;
  return { name: row.name.normalize("NFC").trim().slice(0, 160), description: typeof row.description === "string" ? row.description.normalize("NFC").trim().slice(0, 600) : null, availabilityStatus: typeof row.availabilityStatus === "string" ? row.availabilityStatus : null, stockQuantity: typeof row.stockQuantity === "number" && Number.isSafeInteger(row.stockQuantity) && row.stockQuantity >= 0 ? row.stockQuantity : null };
}
function createMarketingDraft(product: { name: string; description: string | null }, channel: "instagram" | "storefront" | "referral") {
  const detail = product.description ? "\n\n" + product.description : "";
  const copy = channel === "instagram" ? "با " + product.name + " آشنا شوید." + detail + "\n\nبرای دیدن جزئیات، صفحه محصول فروشگاه را ببینید." : channel === "storefront" ? product.name + detail + "\n\nبرای اطلاعات بیشتر و ثبت سفارش، از مسیر درج‌شده در فروشگاه اقدام کنید." : "اگر به " + product.name + " نیاز دارید، می‌توانید جزئیات آن را در فروشگاه RINOVYX ببینید." + detail;
  return Object.freeze({ status: "draft_only", channel, title: product.name, copy, evidence: Object.freeze(["نام محصول از کاتالوگ فروشنده", ...(product.description ? ["توضیحات ثبت‌شده محصول"] : [])]), requiresSellerReview: true, publicationPerformed: false });
}
function parseProductArguments(value: unknown): { productId: string } | null {
  if (!exactRecord(value, ["productId"]) || typeof value.productId !== "string" ||
      !UUID.test(value.productId)) return null;
  return { productId: value.productId.toLowerCase() };
}

/**
 * Strict allowlist for model-requested Rina tools. The injected port must
 * already be bound to the authenticated seller's tenant; this registry never
 * accepts tenant IDs from model arguments and never exposes arbitrary methods.
 */
export function createRinovyxRinaToolRegistry(
  port: RinovyxRinaCatalogPort,
  options: { readonly timeoutMs?: number; readonly mode?: "marketing" | "seller" } = {}
) {
  const configuredTimeout = options.timeoutMs ?? RINOVYX_RINA_TOOL_TIMEOUT_MS;
  const timeoutMs = Number.isSafeInteger(configuredTimeout)
    ? Math.min(15_000, Math.max(100, configuredTimeout))
    : RINOVYX_RINA_TOOL_TIMEOUT_MS;
  if (!port || typeof port.getStoreProfile !== "function" || typeof port.search !== "function" || typeof port.getProduct !== "function") {
    throw new TypeError("Tenant-scoped Rina catalog tools are required.");
  }

  return Object.freeze({
    definitions: Object.freeze([
      Object.freeze({
        type: "function" as const,
        function: Object.freeze({
          name: "store_get_profile",
          strict: true,
          description: "Read the authenticated seller's own store profile and business description.",
          parameters: Object.freeze({ type: "object", additionalProperties: false, properties: Object.freeze({}), required: Object.freeze([]) })
        })
      }),
      Object.freeze({
        type: "function" as const,
        function: Object.freeze({
          name: "catalog_search",
          strict: true,
          description: "Search products in the authenticated seller's own catalog. Never search other stores.",
          parameters: Object.freeze({
            type: "object",
            additionalProperties: false,
            properties: Object.freeze({ query: Object.freeze({ type: "string", maxLength: 80 }) }),
            required: Object.freeze(["query"])
          })
        })
      }),
      Object.freeze({ type: "function" as const, function: Object.freeze({ name: "marketing_build_plan", strict: true, description: "Build an evidence-based marketing plan from the authenticated seller profile and catalog. Recommendations only; no external actions or spending.", parameters: Object.freeze({ type: "object", additionalProperties: false, properties: Object.freeze({ goal: Object.freeze({ type: "string", enum: Object.freeze(["awareness", "consideration", "purchase_intent"]) }) }), required: Object.freeze(["goal"]) }) }) }),
      Object.freeze({ type: "function" as const, function: Object.freeze({ name: "marketing_create_draft", strict: true, description: "Create a channel-specific draft from verified seller product data. Draft only; never publish or message customers.", parameters: Object.freeze({ type: "object", additionalProperties: false, properties: Object.freeze({ productId: Object.freeze({ type: "string", format: "uuid" }), channel: Object.freeze({ type: "string", enum: Object.freeze(["instagram", "storefront", "referral"]) }) }), required: Object.freeze(["productId", "channel"]) }) }) }),
      Object.freeze({
        type: "function" as const,
        function: Object.freeze({
          name: "catalog_get_product",
          strict: true,
          description: "Read one product belonging to the authenticated seller by product ID.",
          parameters: Object.freeze({
            type: "object",
            additionalProperties: false,
            properties: Object.freeze({ productId: Object.freeze({ type: "string", format: "uuid" }) }),
            required: Object.freeze(["productId"])
          })
        })
      })
    ].filter(definition => options.mode !== "seller" || !["marketing_build_plan", "marketing_create_draft"].includes(definition.function.name))),
    async executeTurn(calls: readonly RinovyxRinaToolCall[]): Promise<readonly RinovyxRinaToolResult[]> {
      if (!Array.isArray(calls) || calls.length > RINOVYX_RINA_TOOL_MAX_CALLS_PER_TURN) {
        return Object.freeze([{ name: "catalog.search", ok: false, error: "invalid_arguments" }]);
      }
      const results: RinovyxRinaToolResult[] = [];
      for (const call of calls) {
        if (options.mode === "seller" && (call?.name === "marketing_build_plan" || call?.name === "marketing_create_draft")) {
          results.push({ name: call.name === "marketing_build_plan" ? "marketing.build_plan" : "marketing.create_draft", ok: false, error: "invalid_arguments" });
          continue;
        }
        if (!call || typeof call.name !== "string" ||
            boundedJson(call.arguments, RINOVYX_RINA_TOOL_MAX_ARGUMENT_BYTES) === null) {
          results.push({ name: "catalog.search", ok: false, error: "invalid_arguments" });
          continue;
        }
        try {
          let result: unknown;
          let name: RinovyxRinaToolName;
          if (call.name === "store_get_profile") {
            if (!exactRecord(call.arguments, [])) {
              results.push({ name: "store.get_profile", ok: false, error: "invalid_arguments" });
              continue;
            }
            name = "store.get_profile";
            result = await withToolTimeout(() => port.getStoreProfile(), timeoutMs);
            if (result === null) {
              results.push({ name, ok: false, error: "not_found" });
              continue;
            }
          } else if (call.name === "catalog_search") {
            const args = parseSearchArguments(call.arguments);
            if (!args) {
              results.push({ name: "catalog.search", ok: false, error: "invalid_arguments" });
              continue;
            }
            name = "catalog.search";
            result = await withToolTimeout(() => port.search(args), timeoutMs);
          } else if (call.name === "marketing_build_plan") {
            const args = parseMarketingPlanArguments(call.arguments);
            if (!args) { results.push({ name: "marketing.build_plan", ok: false, error: "invalid_arguments" }); continue; }
            name = "marketing.build_plan";
            const profile = await withToolTimeout(() => port.getStoreProfile(), timeoutMs);
            const catalog = await withToolTimeout(() => port.search({ query: "", limit: 20 }), timeoutMs);
            if (profile === null) { results.push({ name, ok: false, error: "not_found" }); continue; }
            const products = catalog && typeof catalog === "object" && Array.isArray((catalog as Record<string, unknown>).products) ? (catalog as { products: unknown[] }).products : [];
            const usable = products.map(readProductEvidence).filter((item): item is NonNullable<typeof item> => item !== null);
            result = { goal: args.goal, productsReviewed: products.length, productsWithUsableNames: usable.length, priorities: [...(usable.length === 0 ? ["ابتدا حداقل یک محصول با نام معتبر ثبت کنید."] : []), ...(usable.some(item => !item.description) ? ["توضیحات ناقص محصولات را با ویژگی‌های واقعی تکمیل کنید؛ هیچ ویژگی حدس زده نشود."] : []), ...(usable.some(item => item.availabilityStatus === "out_of_stock" || item.stockQuantity === 0) ? ["محصولات ناموجود را از پیشنهاد فروش فعال کنار بگذارید و موجودی را بررسی کنید."] : []), args.goal === "awareness" ? "برای محصول آماده عرضه، محتوای معرفی بدون ادعای اثبات‌نشده آماده کنید." : args.goal === "consideration" ? "اطلاعات تصمیم‌گیری مشتری را کامل کنید و به پرسش‌های واقعی پاسخ دهید." : "برای محصول موجود، دعوت روشن به مشاهده صفحه محصول و مسیر سفارش آماده کنید."], nextStep: usable.length > 0 ? "یک محصول موجود و دارای اطلاعات کافی انتخاب و برای آن پیش‌نویس کانال‌محور بسازید." : "ابتدا کاتالوگ را تکمیل کنید.", recommendationsOnly: true, publicationPerformed: false };
          } else if (call.name === "marketing_create_draft") {
            const args = parseMarketingDraftArguments(call.arguments);
            if (!args) { results.push({ name: "marketing.create_draft", ok: false, error: "invalid_arguments" }); continue; }
            name = "marketing.create_draft";
            const product = await withToolTimeout(() => port.getProduct({ productId: args.productId }), timeoutMs);
            if (product === null) { results.push({ name, ok: false, error: "not_found" }); continue; }
            const evidence = readProductEvidence(product);
            if (!evidence) { results.push({ name, ok: false, error: "unavailable" }); continue; }
            result = createMarketingDraft(evidence, args.channel);
          } else if (call.name === "catalog_get_product") {
            const args = parseProductArguments(call.arguments);
            if (!args) {
              results.push({ name: "catalog.get_product", ok: false, error: "invalid_arguments" });
              continue;
            }
            name = "catalog.get_product";
            result = await withToolTimeout(() => port.getProduct(args), timeoutMs);
            if (result === null) {
              results.push({ name, ok: false, error: "not_found" });
              continue;
            }
          } else {
            results.push({ name: "catalog.search", ok: false, error: "invalid_arguments" });
            continue;
          }
          if (boundedJson(result, RINOVYX_RINA_TOOL_MAX_RESULT_BYTES) === null) {
            results.push({ name, ok: false, error: "result_too_large" });
            continue;
          }
          results.push({ name, ok: true, result });
        } catch {
          results.push({
            name: call.name === "store_get_profile" ? "store.get_profile" :
              call.name === "catalog_get_product" ? "catalog.get_product" : "catalog.search",
            ok: false,
            error: "unavailable"
          });
        }
      }
      return Object.freeze(results);
    }
  });
}
