import { raw, Router, type Request, type Response } from "express";
import { rateLimit, type Store } from "express-rate-limit";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { createPrivateObjectStorage, readPrivateObjectStorageConfig } from "../storage/private-object-storage.js";
import type { Pool } from "pg";
import { resolveRinovyxStorefrontSlug } from "../core/rinovyx-storefront-host.js";
import { createBuyerContactRequestDigest, createBuyerDeliveryConfirmationToken, decryptBuyerContactField, encryptBuyerContact } from "../security/rinovyx-buyer-contact-encryption.js";
import { decryptSellerBankField, isValidIranianCardNumber, isValidIranianIban, normalizeIranianBankIdentifier, SellerBankDetailsEncryptionConfigurationError } from "../security/rinovyx-seller-bank-details-encryption.js";


const PUBLIC_STORE_SLUG = /^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$/u;
const GROWTH_LINK_CODE = /^[A-F0-9]{16,24}$/u;
const ATTRIBUTION_VISITOR_COOKIE = "rvx_attribution_visitor";
const PUBLIC_PRODUCT_IMAGE_MAX_BYTES = 10 * 1024 * 1024;

function readAttributionVisitorKey(request: Request): string | null {
  const cookieHeader = request.get("cookie") ?? "";
  const matches = cookieHeader.split(";")
    .map(part => part.trim())
    .filter(part => part.startsWith(ATTRIBUTION_VISITOR_COOKIE + "="));
  if (matches.length !== 1) return null;
  const value = matches[0]!.slice(ATTRIBUTION_VISITOR_COOKIE.length + 1);
  return /^[A-Za-z0-9_-]{43}$/u.test(value) ? value : null;
}

function isRinovyxBaseHost(request: Request, configuredDomain: string | undefined): boolean {
  if (typeof configuredDomain !== "string" || configuredDomain.length < 1) return false;
  const host = request.get("host");
  if (typeof host !== "string") return false;
  return host.toLowerCase().split(":")[0] === configuredDomain.toLowerCase();
}

function isValidPublicBaseDomain(value: string | undefined): value is string {
  if (typeof value !== "string" || value.length < 1 || value.length > 253) return false;
  const labels = value.toLowerCase().split(".");
  return labels.length >= 2 && labels.every(label =>
    label.length >= 1 && label.length <= 63 &&
    /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u.test(label)
  );
}

interface PublicStorefrontRow {
  readonly storefront: Record<string, unknown> | null;
}

interface PublicDepositLine {
  readonly productId: string;
  readonly productName: string;
  readonly quantity: number;
  readonly lineTotalMinorUnits: number;
  readonly depositMinorUnits: number;
  readonly sellerRemainingMinorUnits: number;
}

function sanitizePublicDepositLines(value: unknown): PublicDepositLine[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 50) return null;
  const lines: PublicDepositLine[] = [];
  for (const candidate of value) {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return null;
    const line = candidate as Record<string, unknown>;
    if (typeof line.productId !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(line.productId) ||
        typeof line.productName !== "string" || line.productName.length < 1 || line.productName.length > 160 ||
        !Number.isSafeInteger(line.quantity) || (line.quantity as number) < 1 ||
        !Number.isSafeInteger(line.lineTotalMinorUnits) || (line.lineTotalMinorUnits as number) < 2 ||
        !Number.isSafeInteger(line.depositMinorUnits) || (line.depositMinorUnits as number) < 0 ||
        !Number.isSafeInteger(line.sellerRemainingMinorUnits) || (line.sellerRemainingMinorUnits as number) < 1 ||
        (line.lineTotalMinorUnits as number) !== (line.depositMinorUnits as number) + (line.sellerRemainingMinorUnits as number)) {
      return null;
    }
    lines.push({
      productId: line.productId,
      productName: line.productName,
      quantity: line.quantity as number,
      lineTotalMinorUnits: line.lineTotalMinorUnits as number,
      depositMinorUnits: line.depositMinorUnits as number,
      sellerRemainingMinorUnits: line.sellerRemainingMinorUnits as number
    });
  }
  return lines;
}

type PrivateReceiptStorage = ReturnType<typeof createPrivateObjectStorage>;
interface PublicStorefrontRouterOptions {
  readonly receiptStorage?: PrivateReceiptStorage | null;
  readonly productImageStorage?: PrivateReceiptStorage | null;
  readonly fetcher?: typeof fetch;
  /** Shared persistent store factory; production composition supplies PostgreSQL-backed namespaces. */
  readonly rateLimitStoreFactory?: (namespace: string) => Store;
}

function detectReceiptContentType(bytes: Buffer): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (bytes.length >= 5 && bytes.toString("ascii", 0, 5) === "%PDF-") return "application/pdf";
  return null;
}
async function readBoundedPrivateProductImageResponse(objectResponse: Awaited<ReturnType<typeof fetch>>, expectedBytes: number): Promise<Buffer> {
  if (!Number.isSafeInteger(expectedBytes) || expectedBytes < 1 || expectedBytes > PUBLIC_PRODUCT_IMAGE_MAX_BYTES) throw new Error("Private product image size is outside the permitted range.");
  const reader = objectResponse.body?.getReader();
  if (!reader) throw new Error("Private product image response has no body.");
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      const chunk = Buffer.from(result.value);
      totalBytes += chunk.length;
      if (totalBytes > expectedBytes || totalBytes > PUBLIC_PRODUCT_IMAGE_MAX_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new Error("Private product image response exceeded its declared size.");
      }
      chunks.push(chunk);
    }
  } finally { reader.releaseLock(); }
  if (totalBytes !== expectedBytes) throw new Error("Private product image response size mismatch.");
  return Buffer.concat(chunks, totalBytes);
}


/**
 * Public read-only storefront lookup. The database function returns only
 * published, explicitly public profile fields and active product snapshots.
 * Host headers are parsed directly; forwarded-host headers are never trusted.
 */
export function createRinovyxPublicStorefrontRouter(pool: Pool, options: PublicStorefrontRouterOptions = {}): Router {
  if (!pool || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();
  const fetcher = options.fetcher ?? fetch;
  const rateLimitStore = (namespace: string): { readonly store?: Store } => {
    const store = options.rateLimitStoreFactory?.(namespace);
    return store ? { store } : {};
  };
  let receiptStorage = options.receiptStorage;
  if (receiptStorage === undefined) {
    const config = readPrivateObjectStorageConfig();
    if (config) {
      try { receiptStorage = createPrivateObjectStorage(config); }
      catch { receiptStorage = null; }
    }
  }
  let productImageStorage = options.productImageStorage;
  if (productImageStorage === undefined) {
    productImageStorage = null;
    if (process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED === "true") {
      const config = readPrivateObjectStorageConfig();
      if (config) {
        try { productImageStorage = createPrivateObjectStorage(config); }
        catch { productImageStorage = null; }
      }
    }
  }
  // Public endpoint budgets use distinct shared-store namespaces in the
  // production composition. The in-memory fallback is only for isolated
  // local/test composition; multi-instance deployments must supply a shared store.
  const orderStatusRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: true,
    ...rateLimitStore("order-status"),
    legacyHeaders: false,
    handler: (_request, response) => response.status(429).json({ error: "order_status_rate_limited" })
  });
  const receiptConfirmationRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false,
    ...rateLimitStore("receipt-confirmation"),
    handler: (_request, response) => response.status(429).json({ error: "receipt_confirmation_rate_limited" })
  });
  const depositDeclarationRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false,
    ...rateLimitStore("buyer-deposit-declaration"),
    handler: (_request, response) => response.status(429).json({ error: "deposit_declaration_rate_limited" })
  });
  const buyerPaymentInstructionsRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    ...rateLimitStore("buyer-payment-instructions"),
    handler: (_request, response) => response.status(429).json({ error: "buyer_payment_instructions_rate_limited" })
  });
  const platformDepositInstructionsRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false,
    ...rateLimitStore("platform-deposit-instructions"),
    handler: (_request, response) => response.status(429).json({ error: "platform_deposit_instructions_rate_limited" })
  });
  const orderIntentRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false,
    ...rateLimitStore("order-intent"),
    handler: (_request, response) => response.status(429).json({ error: "order_intent_rate_limited" })
  });
  const depositQuoteRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 40,
    standardHeaders: true,
    legacyHeaders: false,
    ...rateLimitStore("deposit-quote"),
    handler: (_request, response) => response.status(429).json({ error: "deposit_quote_rate_limited" })
  });
  const marketplaceCatalogueRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 60,
    standardHeaders: true,
    legacyHeaders: false,
    ...rateLimitStore("marketplace-catalogue"),
    handler: (_request, response) => response.status(429).json({ error: "marketplace_catalogue_rate_limited" })
  });

  const publicProductImageRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 120,
    standardHeaders: true,
    legacyHeaders: false,
    ...rateLimitStore("product-image"),
    handler: (_request, response) => response.status(429).json({ error: "product_image_rate_limited" })
  });

  const attributionProofRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false,
    ...rateLimitStore("attribution-proof"),
    handler: (_request, response) => response.status(429).json({ error: "attribution_proof_rate_limited" })
  });
  const receiptEvidenceRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false,
    ...rateLimitStore("receipt-evidence"),
    handler: (_request, response) => response.status(429).json({ error: "receipt_evidence_rate_limited" })
  });

  // V1 direct settlement: buyer-to-seller payment receipts are not submitted
  // to or verified by RINOVYX. Keep legacy routes registered below for source
  // compatibility, but fail closed before they can access storage or the DB.
  const rejectLegacyBuyerReceiptFlow = (_request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.status(404).json({ error: "buyer_receipt_evidence_not_in_v1" });
  };
  const rejectLegacyBuyerTokenFlow = (_request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.status(404).json({ error: "legacy_buyer_token_flow_not_in_v1" });
  };
  const rejectLegacyDeliveryDeadlineManagement = (_request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.status(404).json({ error: "delivery_deadline_management_retired" });
  };
  router.use("/api/public/storefront/orders/receipt-evidence", rejectLegacyBuyerReceiptFlow);
  router.use("/api/public/storefront/orders/confirm-receipt", rejectLegacyBuyerReceiptFlow);
  router.use("/api/public/storefront/orders/status", rejectLegacyBuyerTokenFlow);
  router.use("/api/public/storefront/orders/deadline-extension", rejectLegacyDeliveryDeadlineManagement);


  const escapeHtml = (value: unknown): string => String(value ?? "").replace(/[&<>"']/gu, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]!);

  const renderStorefront = (storefront: Record<string, unknown>, selectedProductId: string | undefined, storefrontSlug: string): string => {
    const configuredBaseDomain = process.env.RINOVYX_BASE_DOMAIN?.toLowerCase();
    const marketplaceUrl = isValidPublicBaseDomain(configuredBaseDomain)
      ? `https://${configuredBaseDomain}/marketplace`
      : "/marketplace";
    const allProducts = Array.isArray(storefront.products) ? storefront.products as Record<string, unknown>[] : [];
    const products = selectedProductId
      ? allProducts.filter(product => product.productId === selectedProductId)
      : allProducts;
    const categoryLabels: Record<string, string> = {
      apparel_bags_shoes: "پوشاک، کیف و کفش",
      jewelry_accessories: "زیورآلات و اکسسوری",
      home_kitchen_decor: "خانه، آشپزخانه و دکوراسیون",
      handicrafts_art: "صنایع‌دستی و محصولات هنری",
      beauty_personal_care: "زیبایی و مراقبت شخصی",
      food_grocery: "خوراکی و محصولات غذایی",
      toys_children: "کودک، اسباب‌بازی و سرگرمی",
      books_stationery: "کتاب، نوشت‌افزار و لوازم تحریر"
    };
    const cards = products.map(product => {
      const minor = typeof product.priceMinorUnits === "string" ? BigInt(product.priceMinorUnits) : 0n;
      const exponent = typeof product.currencyMinorUnitExponent === "number" ? product.currencyMinorUnitExponent : 0;
      const scale = 10n ** BigInt(exponent);
      const whole = (minor / scale).toString();
      const fraction = exponent ? "." + (minor % scale).toString().padStart(exponent, "0") : "";
      const price = escapeHtml(whole + fraction + " " + String(product.currencyCode ?? ""));
      const productId = typeof product.productId === "string" &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(product.productId)
        ? product.productId : null;
      const image = productImageStorage && productId
        ? `<img class="product-image" src="/api/public/storefront/products/${productId}/image" alt="${escapeHtml(product.name)}" loading="lazy" decoding="async">`
        : "";
      const productLink = productId && !selectedProductId ? `<a class="product-open" href="/products/${productId}">دیدن جزئیات محصول</a>` : "";
      const category = typeof product.categoryCode === "string" && Object.hasOwn(categoryLabels, product.categoryCode) ? categoryLabels[product.categoryCode] : null;
      return `<article class="product" id="product-${escapeHtml(product.productId)}" data-search="${escapeHtml(String(product.name ?? "") + " " + String(product.description ?? "") + " " + String(category ?? ""))}">${image}${category ? `<span class="product-category">${escapeHtml(category)}</span>` : ""}<h2>${escapeHtml(product.name)}</h2><p>${escapeHtml(product.description)}</p><strong>${price}</strong>${productLink}<div class="purchase-row"><button class="buy-product" type="button">خرید این محصول</button><aside class="deposit-note" role="note"><p>این کارمزد پس از تأیید دستی دریافت، درآمد رینوویکس محسوب می‌شود؛ فروشنده ۹۳٪ باقی‌مانده مبلغ کالا را مستقیم از خریدار دریافت می‌کند.</p><small>دوستدار شما، RINOVYX</small></aside></div><label class="pick"><input class="order-product" type="checkbox" value="${escapeHtml(product.productId)}"> انتخاب برای خرید</label><label>تعداد<input class="order-quantity" type="number" min="1" max="9999" value="1" inputmode="numeric"></label></article>`;
    }).join("");
    const description = escapeHtml(storefront.businessDescription);
    const storeName = escapeHtml(storefront.name);
    const businessCity = typeof storefront.businessCity === "string" ? escapeHtml(storefront.businessCity) : "";
    const selectedName = selectedProductId ? String(products[0]?.name ?? "محصول") : null;
    const pageTitle = selectedName ? escapeHtml(selectedName + " | " + String(storefront.name ?? "فروشگاه")) : storeName + " | فروشگاه RINOVYX";
    const detailNavigation = selectedProductId ? '<nav class="detail-nav"><a href="/">← برگشت به فروشگاه</a></nav>' : "";
    const deliveryResponsePanel = "<aside id=\"delivery-response-panel\" class=\"privacy\" role=\"region\" aria-label=\"پیگیری و تأیید تحویل\"><strong>پیگیری و تأیید تحویل سفارش</strong><p>کد امن پیگیری را محرمانه نگه دار. اگر صفحه را بسته‌ای، کدی را که هنگام ثبت سفارش دریافت کردی دوباره وارد کن. پس از اعلام تحویل فروشنده می‌توانی دریافت را تأیید یا اعتراض ثبت کنی. کد را برای دیگران ارسال نکن.</p><label for=\"delivery-token-recovery\">کد امن پیگیری سفارش<input id=\"delivery-token-recovery\" type=\"password\" dir=\"ltr\" autocomplete=\"off\" maxlength=\"256\" spellcheck=\"false\"></label><p><button id=\"delivery-token-load-action\" type=\"button\">بازیابی دسترسی با کد</button></p><code id=\"delivery-response-token\" dir=\"ltr\"></code><p id=\"order-status-message\" role=\"status\" aria-live=\"polite\"></p><div id=\"order-status-details\" hidden></div><div id=\"seller-contact-details\" hidden></div><div id=\"buyer-deposit-section\" hidden><strong>واریز کارمزد ۷٪ به رینوویکس</strong><p>اطلاعات رسمی و مبلغ دقیق کارمزد را دریافت کن. تا وقتی اطلاعات حساب در همین بخش نمایش داده نشده، هیچ وجهی واریز نکن.</p><p><button id=\"buyer-deposit-instructions-action\" type=\"button\" disabled>نمایش اطلاعات واریز کارمزد</button></p><p id=\"buyer-deposit-instructions-message\" role=\"status\" aria-live=\"polite\"></p><div id=\"buyer-deposit-instructions-details\" hidden></div><label for=\"buyer-deposit-transfer-reference\">شماره پیگیری انتقال<input id=\"buyer-deposit-transfer-reference\" dir=\"ltr\" maxlength=\"96\" autocomplete=\"off\" disabled></label><p><button id=\"buyer-deposit-submit-action\" type=\"button\" disabled>اعلام واریز کارمزد</button></p><p id=\"buyer-deposit-declaration-message\" role=\"status\" aria-live=\"polite\"></p></div><p><button id=\"seller-payment-instructions-action\" type=\"button\" disabled>نمایش روش پرداخت ۹۳٪ باقی‌مانده</button></p><p id=\"seller-payment-instructions-message\" role=\"status\" aria-live=\"polite\"></p><div id=\"seller-payment-instructions-details\" hidden></div><p><button id=\"delivery-confirm-action\" type=\"button\" disabled>تأیید دریافت سفارش</button><button id=\"delivery-object-action\" class=\"secondary\" type=\"button\" disabled>ثبت اعتراض به تحویل</button></p><p id=\"delivery-response-message\" role=\"status\" aria-live=\"polite\"></p></aside>";
    const buyerReviewPanel = "<div id=\"buyer-review-panel\" class=\"privacy\" hidden><strong>ثبت نظر درباره سفارش</strong><p>فقط پس از تأیید صریح دریافت کالا می‌توانی نظر ثبت کنی. تأیید خودکار مهلت، جای رضایت تو نیست.</p><form id=\"buyer-review-form\"><label>کیفیت کالا<select name=\"productQuality\"><option value=\"5\">۵ - عالی</option><option value=\"4\">۴ - خوب</option><option value=\"3\">۳ - متوسط</option><option value=\"2\">۲ - ضعیف</option><option value=\"1\">۱ - خیلی ضعیف</option></select></label><label>تطابق محصول با توضیحات<select name=\"descriptionAccuracy\"><option value=\"5\">۵ - کاملاً مطابق</option><option value=\"4\">۴ - خوب</option><option value=\"3\">۳ - متوسط</option><option value=\"2\">۲ - کم</option><option value=\"1\">۱ - اصلاً مطابق نبود</option></select></label><label>ارتباط فروشنده<select name=\"sellerCommunication\"><option value=\"5\">۵ - عالی</option><option value=\"4\">۴ - خوب</option><option value=\"3\">۳ - متوسط</option><option value=\"2\">۲ - ضعیف</option><option value=\"1\">۱ - خیلی ضعیف</option></select></label><label>تجربه تحویل<select name=\"deliveryExperience\"><option value=\"5\">۵ - عالی</option><option value=\"4\">۴ - خوب</option><option value=\"3\">۳ - متوسط</option><option value=\"2\">۲ - ضعیف</option><option value=\"1\">۱ - خیلی ضعیف</option></select></label><label>توضیح اختیاری<textarea name=\"reviewText\" maxlength=\"2000\" rows=\"3\"></textarea></label><button type=\"submit\">ثبت نظر</button><p id=\"buyer-review-message\" role=\"status\" aria-live=\"polite\"></p></form></div>";
    return `<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="index,follow"><title>${pageTitle}</title><style>*{box-sizing:border-box}body{margin:0;background:#f7f5fc;color:#17152b;font-family:Tahoma,Arial,sans-serif}.store-topbar{max-width:1180px;margin:auto;padding:14px 22px;display:flex;align-items:center;justify-content:space-between;gap:18px}.platform-brand{display:flex;align-items:center;gap:10px;color:#241044;text-decoration:none;font-weight:900;letter-spacing:1.5px}.platform-brand img{width:42px;height:42px;object-fit:contain}.platform-brand small{display:block;font-size:10px;font-weight:500;letter-spacing:0;color:#766b87;margin-top:3px}.store-topbar nav{display:flex;gap:20px;flex-wrap:wrap}.store-topbar nav a,.detail-nav a{color:#49316e;font-size:13px;font-weight:700;text-decoration:none}.hero{background:radial-gradient(circle at 15% 20%,#8d5bff55,transparent 35%),linear-gradient(120deg,#241044,#4a1c78 60%,#155a73);color:white;padding:42px 20px;text-align:center}.hero-inner{max-width:850px;margin:auto}.store-kicker{display:inline-block;padding:7px 13px;border:1px solid #ffffff55;border-radius:999px;background:#ffffff12;font-size:12px}.hero h1{margin:16px 0 10px;font-size:clamp(28px,5vw,42px)}.hero p{max-width:720px;margin:0 auto;line-height:2;color:#eee5ff}.hero-link{display:inline-flex;margin-top:20px;padding:11px 18px;border-radius:12px;background:#fff;color:#32105f;text-decoration:none;font-weight:800}.wrap{max-width:1180px;margin:28px auto;padding:0 18px}.detail-nav{margin:0 0 18px}.products-heading{display:flex;align-items:end;justify-content:space-between;gap:18px;margin:0 0 18px}.products-heading h2{margin:5px 0 0;font-size:24px;color:#241044}.products-heading small{color:#786b89}.store-search-label{display:block;min-width:min(100%,280px);font-size:12px;color:#625b70}.store-search-label input{margin-top:6px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(245px,1fr));gap:18px}.product,.checkout{background:white;border:1px solid #e7e0f2;border-radius:19px;padding:18px;box-shadow:0 10px 28px #24104410}.product-category{display:inline-flex;padding:5px 10px;border-radius:999px;background:#f0eaff;color:#5a348b;font-size:11px;font-weight:800}.product h2{font-size:18px;margin:10px 0}.product-image{display:block;width:100%;max-height:320px;aspect-ratio:4/3;object-fit:contain;border-radius:13px;margin-bottom:12px;background:#f7f5fc}.product-image[hidden]{display:none}.product p{min-height:42px;color:#625b70;line-height:1.9}.product strong{display:block;margin:14px 0;color:#32105f;font-size:18px}.product-open{display:inline-flex;margin:8px 0;padding:9px 13px;border:1px solid #d8cde7;border-radius:10px;color:#32105f;text-decoration:none;font-size:13px;font-weight:800}.product button,form button{border:0;border-radius:10px;padding:12px 16px;background:#32105f;color:white;font-weight:bold;cursor:pointer}.pick{display:flex;align-items:center;gap:8px;margin-top:12px}.pick input,input[type=checkbox]{width:auto}.checkout{margin-top:24px}.checkout h2{margin-top:0}label{display:block;margin:12px 0 6px}input,textarea{width:100%;padding:12px;border:1px solid #d8cde7;border-radius:9px;font:inherit}#message{margin-top:14px;line-height:1.8}.empty{color:#777}.privacy{max-width:1180px;margin:18px auto;padding:16px;border:1px solid #d8cde7;border-radius:14px;background:#fff;line-height:1.8}.privacy button{margin:8px 8px 0 0;padding:9px 14px;border:0;border-radius:8px;background:#32105f;color:#fff;cursor:pointer}.privacy button.secondary{background:#e9e3f2;color:#32105f}.privacy-settings{display:block;margin:14px auto;padding:8px 12px;border:1px solid #d8cde7;border-radius:8px;background:#fff;color:#32105f;cursor:pointer}@media(max-width:640px){.store-topbar{padding:10px 14px;align-items:flex-start}.store-topbar nav{gap:12px;font-size:12px}.platform-brand img{width:36px;height:36px}.hero{padding:34px 18px}.wrap{margin:22px auto;padding:0 13px}.products-heading{align-items:stretch;flex-direction:column}.grid{grid-template-columns:1fr}.product-image{max-height:360px}}.marketplace-invite{position:relative;isolation:isolate;overflow:hidden;display:grid;grid-template-columns:minmax(0,1.05fr) minmax(280px,.95fr);align-items:center;gap:22px;max-width:1180px;margin:26px auto 30px;padding:26px 30px;border:1px solid #d8c6f5;border-radius:24px;background:radial-gradient(circle at 8% 15%,#ffe4a8 0,transparent 35%),linear-gradient(115deg,#fff8e9 0%,#f5eaff 52%,#e5f8fa 100%);box-shadow:0 16px 38px #32105f18}.marketplace-invite-copy{position:relative;z-index:2}.marketplace-invite-kicker{display:inline-flex;align-items:center;padding:6px 11px;border-radius:999px;background:#7438d51a;color:#6030a8;font-size:11px;font-weight:800}.marketplace-invite h2{margin:12px 0 8px;color:#291044;font-size:clamp(22px,3vw,31px);line-height:1.55}.marketplace-invite p{max-width:570px;margin:0;color:#655570;font-size:13px;line-height:2.1}.marketplace-invite-link{display:inline-flex;align-items:center;justify-content:center;gap:10px;margin-top:17px;padding:13px 21px;border-radius:13px;background:linear-gradient(110deg,#7438d5,#b13fc5 55%,#287fd5);box-shadow:0 8px 20px #7438d544;color:#fff;text-decoration:none;font-size:14px;font-weight:900;transition:transform .18s ease,box-shadow .18s ease}.marketplace-invite-link:hover,.marketplace-invite-link:focus-visible{transform:translateY(-2px);box-shadow:0 12px 25px #7438d566;outline:3px solid #7438d533;outline-offset:3px}.marketplace-art{display:block;width:100%;height:auto;max-height:230px;filter:drop-shadow(0 12px 18px #32105f22)}@media(max-width:680px){.marketplace-invite{grid-template-columns:1fr;gap:12px;margin:18px 13px 24px;padding:20px 17px}.marketplace-invite h2{font-size:23px}.marketplace-invite p{font-size:12px}.marketplace-art{max-height:190px}.marketplace-invite-link{width:100%}}@media(prefers-reduced-motion:reduce){.marketplace-invite-link{transition:none}}</style><header class="store-topbar"><a class="platform-brand" href="${marketplaceUrl}"><img src="/assets/rinovyx-official-logo.webp" alt="لوگوی RINOVYX"><span>RINOVYX<small>بازارچه آنلاین</small></span></a><nav aria-label="ناوبری فروشگاه"><a href="${marketplaceUrl}">بازارچه</a><a href="#products">محصولات</a><a href="#checkout-section">خرید</a></nav></header><section class="hero"><div class="hero-inner"><span class="store-kicker">فروشگاه مستقل در RINOVYX</span><h1>${storeName}</h1>${businessCity ? `<p class="store-city">شهر فروشگاه: ${businessCity}</p>` : ""}<p>${description}</p><a class="hero-link" href="#products">دیدن محصولات فروشگاه</a></div></section><section class="marketplace-invite" aria-labelledby="marketplace-invite-title"><div class="marketplace-invite-copy"><span class="marketplace-invite-kicker">بازارچه RINOVYX؛ پر از کشف‌های تازه</span><h2 id="marketplace-invite-title">شاید چیزی که دنبالش بودی، توی یه فروشگاه دیگه منتظرته!</h2><p>از خوراکی‌های خونگی و دست‌سازه‌های خاص تا پوشاک و زیورآلات؛ توی بازارچه بچرخ، ویترین فروشگاه‌های مختلف رو ببین و انتخاب‌های تازه پیدا کن.</p><a class="marketplace-invite-link" href="${marketplaceUrl}" aria-label="کشف فروشگاه‌ها و محصولات در بازارچه RINOVYX">کشف فروشگاه‌های بازارچه <span aria-hidden="true">←</span></a></div><svg class="marketplace-art" viewBox="0 0 560 260" role="img" aria-labelledby="market-art-title market-art-desc" xmlns="http://www.w3.org/2000/svg"><title id="market-art-title">بازارچه‌ای پر از فروشگاه‌های رنگارنگ</title><desc id="market-art-desc">سه غرفه کوچک با محصولات خوراکی، دست‌ساز و زیورآلات برای کشف فروشگاه‌های تازه</desc><defs><linearGradient id="market-bg" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#32105f"/><stop offset=".58" stop-color="#7138b5"/><stop offset="1" stop-color="#168eaa"/></linearGradient><linearGradient id="awning-a" x1="0" y1="0" x2="1" y2="0"><stop stop-color="#ffc65c"/><stop offset="1" stop-color="#ff8d70"/></linearGradient><linearGradient id="awning-b" x1="0" y1="0" x2="1" y2="0"><stop stop-color="#ff8fc8"/><stop offset="1" stop-color="#b66cff"/></linearGradient><linearGradient id="awning-c" x1="0" y1="0" x2="1" y2="0"><stop stop-color="#5fe0d1"/><stop offset="1" stop-color="#48a9ed"/></linearGradient></defs><rect x="7" y="7" width="546" height="246" rx="26" fill="url(#market-bg)"/><circle cx="80" cy="48" r="25" fill="#ffffff" opacity=".08"/><circle cx="490" cy="65" r="38" fill="#ffffff" opacity=".08"/><path d="M25 208 Q280 155 535 208 V238 H25Z" fill="#ffffff" opacity=".10"/><g transform="translate(48 64)"><rect x="0" y="52" width="137" height="112" rx="9" fill="#fff9ee"/><path d="M-7 54 L8 9 H129 L144 54Z" fill="url(#awning-a)"/><path d="M8 9 L28 54 M48 9 L58 54 M88 9 L88 54 M129 9 L118 54" stroke="#fff" stroke-width="14" opacity=".8"/><rect x="16" y="78" width="43" height="51" rx="5" fill="#f7dfb4"/><rect x="75" y="78" width="45" height="51" rx="5" fill="#f7dfb4"/><path d="M22 106 Q37 89 53 106 V122 H22Z" fill="#e69a38"/><path d="M82 100 Q98 83 113 100 V122 H82Z" fill="#a8bd59"/><rect x="54" y="135" width="29" height="29" fill="#6d477f"/><circle cx="35" cy="73" r="5" fill="#e7a43c"/><circle cx="98" cy="73" r="5" fill="#a5b84b"/></g><g transform="translate(211 43)"><rect x="0" y="73" width="137" height="112" rx="9" fill="#fff5fb"/><path d="M-7 75 L8 30 H129 L144 75Z" fill="url(#awning-b)"/><path d="M8 30 L28 75 M48 30 L58 75 M88 30 L88 75 M129 30 L118 75" stroke="#fff" stroke-width="14" opacity=".8"/><rect x="16" y="99" width="43" height="51" rx="5" fill="#f0d7e9"/><rect x="75" y="99" width="45" height="51" rx="5" fill="#f0d7e9"/><path d="M28 117 Q38 102 48 117 L45 139 H31Z" fill="#b46c9b"/><path d="M87 116 Q97 100 108 116 L105 139 H90Z" fill="#6c8cc2"/><rect x="54" y="156" width="29" height="29" fill="#6d477f"/><circle cx="36" cy="93" r="5" fill="#e58cbd"/><circle cx="99" cy="93" r="5" fill="#8f6dd0"/></g><g transform="translate(374 64)"><rect x="0" y="52" width="137" height="112" rx="9" fill="#effdfa"/><path d="M-7 54 L8 9 H129 L144 54Z" fill="url(#awning-c)"/><path d="M8 9 L28 54 M48 9 L58 54 M88 9 L88 54 M129 9 L118 54" stroke="#fff" stroke-width="14" opacity=".8"/><rect x="16" y="78" width="43" height="51" rx="5" fill="#d1efeb"/><rect x="75" y="78" width="45" height="51" rx="5" fill="#d1efeb"/><path d="M28 104 C28 91 47 91 47 104 C47 116 38 122 38 122 C38 122 28 116 28 104Z" fill="#d49d36"/><circle cx="97" cy="103" r="12" fill="none" stroke="#c58d39" stroke-width="5"/><circle cx="97" cy="103" r="4" fill="#fff"/><rect x="54" y="135" width="29" height="29" fill="#286d82"/><circle cx="36" cy="73" r="5" fill="#45b9ad"/><circle cx="99" cy="73" r="5" fill="#45a4cf"/></g><g fill="#fff"><path d="M36 40 l5 11 11 5-11 5-5 11-5-11-11-5 11-5Z" opacity=".9"/><path d="M520 126 l4 9 9 4-9 4-4 9-4-9-9-4 9-4Z" opacity=".8"/></g><text x="280" y="231" text-anchor="middle" fill="#fff" font-size="15" font-weight="700" font-family="Tahoma,Arial,sans-serif">هر ویترین، یه کشف تازه</text></svg></section><aside class="privacy" id="privacy-consent" hidden role="dialog" aria-label="تنظیمات حریم خصوصی"><strong>تنظیمات حریم خصوصی</strong><p>برای اندازه‌گیری آمار بازدید و شناخت مسیر ورود مشتری، می‌توانیم یک شناسه مستعار روی همین مرورگر نگه داریم. بدون رضایت شما هیچ رویداد تحلیلی ثبت نمی‌شود.</p><button id="privacy-accept" type="button">موافقت با تحلیل بازدید</button><button id="privacy-reject" class="secondary" type="button">عدم موافقت</button></aside><main class="wrap">${detailNavigation}<section class="products-heading"><div><small>ویترین اختصاصی</small><h2 id="products">محصولات فروشگاه</h2></div><label class="store-search-label">دنبال چه محصولی می‌گردی؟<input id="store-product-search" type="search" placeholder="اسم محصول رو بنویس..." autocomplete="off"></label></section><section class="grid" id="store-product-grid">${cards || '<p class="empty">فعلاً محصول فعالی در این فروشگاه ثبت نشده است.</p>'}</section><aside class="privacy" id="order-attribution-note" role="status">اگر با لینک معرفی اختصاصی فروشگاه وارد شدی، اطلاعات معرفی در صورت معتبر بودن لینک ثبت می‌شود. بدون لینک هم می‌تونی سفارشت رو ثبت کنی.</aside><section class="checkout" id="checkout-section"><h2>ثبت سفارش و کارمزد خدمات رینوویکس</h2><p>کارمزد خدمات ثبت سفارش رینوویکس برابر ۷٪ مبلغ کالاهاست. پس از اینکه دریافت وجه توسط مدیر مجاز به‌صورت دستی تأیید و رویداد آن ثبت شد، کل کارمزد درآمد رینوویکس محسوب می‌شود؛ این مبلغ وجه امانی یا طلب فروشنده نیست. فروشنده ۹۳٪ باقیمانده مبلغ کالا را مستقیماً از خریدار دریافت می‌کند. استرداد احتمالی کارمزد فقط در صورت احراز مبنای معتبر و از مسیر برگشت حسابداری مجاز انجام می‌شود. هزینه ارسال جدا از مبلغ کالا و کارمزد است؛ مبلغ و روش ارسال و سایر شرایط تجاری فقط با توافق مستقیم فروشنده و خریدار مشخص می‌شود.</p><p class="privacy" role="note">زمان، روش، محل و هزینه تحویل فقط با توافق مستقیم خریدار و فروشنده تعیین می‌شود؛ رینوویکس برای فروشنده مهلت تحویل یا جریمه تأخیر تعیین نمی‌کند. پس از ثبت معتبر اعلام تحویل، خریدار دو ساعت فرصت دارد دریافت را تأیید کند یا اعتراض ثبت کند. تحویل بسته به شرکت پستی به‌تنهایی به معنی دریافت کالا توسط خریدار نیست. پایان این مهلت به‌تنهایی اثبات تحویل یا اسقاط حقوق قانونی خریدار نیست. پرداخت کارمزد فقط زمانی انجام می‌شود که دکمه نمایش اطلاعات واریز فعال باشد و اطلاعات رسمی حساب و مبلغ دقیق را در همین صفحه ببینی. اگر اطلاعات رسمی نمایش داده نمی‌شود، هیچ وجهی واریز نکن. اطلاعات تماس و نشانی دقیق فقط در چارچوب سفارش و برای طرفین همان سفارش نمایش داده می‌شود.</p><p>پرداخت کارمزد فقط پس از فعال‌شدن مسیر رسمی نمایش اطلاعات واریز انجام می‌شود؛ اگر اطلاعات حساب و مبلغ دقیق در همین صفحه نمایش داده نشده، هیچ وجهی واریز نکنید. در نسخه فعال، تا پیش از تأیید کارمزد شماره تماس و نشانی دقیق طرفین مخفی می‌ماند و پس از قطعی‌شدن سفارش فقط برای خریدار و فروشنده همان سفارش نمایش داده می‌شود.</p><p>نام، شماره تماس و نشانی تحویل شما فقط برای هماهنگی همین سفارش استفاده می‌شود. ایمیل و یادداشت‌های خصوصی اختیاری‌اند.</p><aside id="deposit-quote" class="privacy" role="status" aria-live="polite" hidden></aside><form id="order-intent-form"><label>نام و نام خانوادگی<input name="name" autocomplete="name" maxlength="160" required></label><label>شماره تماس<input name="phone" type="tel" autocomplete="tel" maxlength="32" required></label><label>ایمیل<input name="email" type="email" autocomplete="email" maxlength="254"></label><label>نشانی کامل تحویل<textarea name="address" autocomplete="street-address" maxlength="1000" rows="3" required></textarea></label><label>کد پستی (اختیاری)<input name="postalCode" inputmode="numeric" autocomplete="postal-code" maxlength="10" pattern="[0-9]{10}"></label><label>توضیحات اختیاری<textarea name="notes" maxlength="1000" rows="3"></textarea></label><label><input id="direct-terms" type="checkbox" required> شرایط ثبت سفارش، کارمزد ۷٪ رینوویکس و تسویه مستقیم ۹۳٪ با فروشنده را خوانده‌ام و می‌پذیرم.</label><label><input id="contact-share" type="checkbox" required> موافقم اطلاعات تماس و نشانی من فقط برای هماهنگی همین سفارش استفاده شود.</label><button type="submit">محاسبه کارمزد و ثبت درخواست سفارش</button><p id="message" role="status" aria-live="polite"></p></form><small>این مرحله فعلاً فقط کارمزد ۷٪ را محاسبه و درخواست سفارش را در وضعیت انتظار پرداخت ثبت می‌کند. پرداخت واقعی تا زمان تأیید حساب اختصاصی و فعال‌شدن مسیر امن بانکی انجام نمی‌شود.</small></section>${deliveryResponsePanel}${buyerReviewPanel}<button id="privacy-settings" class="privacy-settings" type="button">تنظیمات حریم خصوصی</button><section class="checkout" id="store-reviews" data-store-slug="${escapeHtml(storefrontSlug)}"><h2>نظر خریداران درباره این فروشگاه</h2><p id="store-reviews-summary" class="empty" role="status" aria-live="polite">در حال بارگذاری نظرها…</p><div id="store-reviews-list" class="grid"></div></section></main><script>
(function(){
  const root=document.getElementById("store-reviews");
  const summary=document.getElementById("store-reviews-summary");
  const list=document.getElementById("store-reviews-list");
  if(!root||!summary||!list)return;
  var reportToken=null;
  var reportButtons=[];
  window.setReviewReportToken=function(token){
    reportToken=typeof token==="string"&&/^[a-f0-9]{64}$/.test(token)?token:null;
    reportButtons.forEach(function(button){button.hidden=!reportToken;});
  };
  const node=(tag,text)=>{const el=document.createElement(tag);if(typeof text==="string")el.textContent=text;return el;};
  fetch("/api/public/storefront/reviews/"+encodeURIComponent(root.dataset.storeSlug),{method:"GET",credentials:"omit",cache:"no-store",headers:{"Accept":"application/json"}})
    .then(response=>{if(!response.ok)throw new Error("unavailable");return response.json();})
    .then(data=>{
      const aggregate=data.aggregate||{};
      summary.textContent=aggregate.status==="minimum_count_not_met"
        ?"هنوز تعداد نظرها برای نمایش میانگین امتیاز کافی نیست. نظرهای ثبت‌شده در ادامه قابل مشاهده‌اند."
        :("میانگین امتیاز فروشگاه بر اساس "+aggregate.reviewCount+" نظر تأییدشده: "+aggregate.averageOverall+" از ۵");
      for(const review of (Array.isArray(data.reviews)?data.reviews:[])){
        const card=node("article");card.className="product";
        card.append(node("strong",review.reviewerLabel||"خریدار تأییدشده"));
        if(review.submittedAt)card.append(node("small",new Date(review.submittedAt).toLocaleDateString("fa-IR")));
        if(review.ratings){
          const r=review.ratings;
          card.append(node("p","کیفیت کالا: "+r.productQuality+"/۵ · تطابق توضیحات: "+r.descriptionAccuracy+"/۵ · ارتباط فروشنده: "+r.sellerCommunication+"/۵ · تجربه تحویل: "+r.deliveryExperience+"/۵"));
        }
        if(review.reviewText)card.append(node("p",review.reviewText));
        if(review.sellerResponse){card.append(node("small","پاسخ فروشگاه"));card.append(node("p",review.sellerResponse));}
        const reportButton=node("button","گزارش نظر");
        reportButton.type="button";reportButton.hidden=!reportToken;
        reportButton.addEventListener("click",function(){
          if(!reportToken)return;
          const choice=window.prompt("علت گزارش را با شماره انتخاب کن:\\n۱) اطلاعات شخصی  ۲) آزار  ۳) هرزنامه  ۴) تعارض منافع  ۵) سایر");
          const reasons={"1":"personal_information","2":"harassment","3":"spam","4":"conflict_of_interest","5":"other","۱":"personal_information","۲":"harassment","۳":"spam","۴":"conflict_of_interest","۵":"other"};
          const reasonCode=reasons[String(choice||"").trim()];
          if(!reasonCode){summary.textContent="برای ثبت گزارش، یکی از علت‌های معتبر را انتخاب کن.";return;}
          const token=reportToken;reportButton.disabled=true;
          fetch("/api/public/storefront/orders/reviews/"+encodeURIComponent(String(review.reviewId))+"/report",{
            method:"POST",credentials:"omit",cache:"no-store",
            headers:{"Authorization":"Bearer "+token,"Content-Type":"application/json","Accept":"application/json"},
            body:JSON.stringify({reasonCode:reasonCode,idempotencyKey:"buyer-review-report:"+crypto.randomUUID()})
          }).then(function(response){return response.json().then(function(body){return {ok:response.ok,status:response.status,body:body};});})
            .then(function(result){
              summary.textContent=result.ok?"گزارش نظر ثبت شد و برای بازبینی پلتفرم ارسال شد."
                :result.status===404?"این نظر قابل گزارش نیست؛ برای گزارش باید سفارش دیگری را صریحاً تأیید کرده باشی."
                :"ثبت گزارش انجام نشد؛ کمی بعد دوباره تلاش کن.";
            }).catch(function(){summary.textContent="ارتباط برقرار نشد؛ گزارش ثبت نشد.";})
            .finally(function(){reportButton.disabled=false;});
        });
        reportButtons.push(reportButton);card.append(reportButton);
        list.append(card);
      }
      if(!list.children.length)list.append(node("p","هنوز نظری ثبت نشده است."));
    }).catch(()=>{summary.textContent="در حال حاضر نمایش نظرهای فروشگاه ممکن نیست.";});
})();
</script><script>
(function(){
  var banner=document.getElementById("privacy-consent");
  var settings=document.getElementById("privacy-settings");
  var accept=document.getElementById("privacy-accept");
  var reject=document.getElementById("privacy-reject");
  var consentKey="rinovyx.analytics.consent.v1";
  var visitorKeyName="rinovyx.growth.visitor.v1";
  function track(){
    try{
      var visitorKey=localStorage.getItem(visitorKeyName);
      if(!visitorKey){
        var bytes=new Uint8Array(32);
        crypto.getRandomValues(bytes);
        visitorKey=Array.from(bytes,function(value){return value.toString(16).padStart(2,"0");}).join("");
        localStorage.setItem(visitorKeyName,visitorKey);
      }
      var params=new URLSearchParams(location.search);
      var referral=params.get("rvx_ref");
      var storeSlug=params.get("rvx_store");
      var query=new URLSearchParams();
      if(referral)query.set("rvx_ref",referral);
      if(storeSlug)query.set("rvx_store",storeSlug);
      var endpoint="/api/public/growth/landing"+(query.toString()?"?"+query.toString():"");
      fetch(endpoint,{
        method:"POST",
        credentials:"omit",
        headers:{"content-type":"application/json"},
        keepalive:true,
        body:JSON.stringify({
          eventId:crypto.randomUUID(),
          visitorKey:visitorKey,
          analyticsConsent:true,
          landingPath:location.pathname
        })
      }).catch(function(){});
    }catch(_error){}
  }
  try{
    var state=localStorage.getItem(consentKey);
    if(state==="granted"){track();}
    else if(state!=="denied"){banner.hidden=false;}
  }catch(_error){banner.hidden=false;}
  settings.addEventListener("click",function(){banner.hidden=false;});
  accept.addEventListener("click",function(){
    try{localStorage.setItem(consentKey,"granted");}catch(_error){}
    banner.hidden=true;
    track();
  });
  reject.addEventListener("click",function(){
    try{localStorage.setItem(consentKey,"denied");localStorage.removeItem(visitorKeyName);}catch(_error){}
    banner.hidden=true;
  });

  // Functional referral attribution is independent of optional analytics consent.
  // The raw proof remains in page memory only and is never written to localStorage.
  var attributionProofPromise=Promise.resolve(null);
  try{
    var referralCode=new URLSearchParams(location.search).get("rvx_ref");
    if(referralCode && /^[A-F0-9]{16,24}$/.test(referralCode)){
      attributionProofPromise=fetch("/api/public/storefront/attribution-proof",{
        method:"POST",
        credentials:"same-origin",
        headers:{"content-type":"application/json"},
        body:JSON.stringify({referralCode:referralCode})
      }).then(function(response){
        return response.ok?response.json().then(function(data){return typeof data.proof==="string"?data.proof:null;}):null;
      }).catch(function(){return null;});
    }
  }catch(_error){attributionProofPromise=Promise.resolve(null);}
  var productSearch=document.getElementById("store-product-search");
  if(productSearch){productSearch.addEventListener("input",function(){var query=productSearch.value.trim().toLocaleLowerCase();Array.prototype.forEach.call(document.querySelectorAll("#store-product-grid .product"),function(card){var haystack=(card.getAttribute("data-search")||"").toLocaleLowerCase();card.hidden=!!query&&!haystack.includes(query);});});}

  Array.prototype.forEach.call(document.querySelectorAll(".product-image"),function(image){
    image.addEventListener("error",function(){image.hidden=true;},{once:true});
  });

  var quotePanel=document.getElementById("deposit-quote");
  var quoteRequestNumber=0;
  function selectedOrderItems(){
    return Array.from(document.querySelectorAll(".product")).map(function(card){
      var checkbox=card.querySelector(".order-product");
      var quantity=card.querySelector(".order-quantity");
      if(!checkbox || !checkbox.checked)return null;
      return {productId:checkbox.value,quantity:Number(quantity.value)};
    }).filter(Boolean);
  }
  function formatQuoteAmount(value,currencyCode){
    var label=currencyCode==="IRR"?"ریال":currencyCode;
    return Number(value).toLocaleString("fa-IR")+" "+label;
  }
  function refreshDepositQuote(){
    if(!quotePanel)return;
    var items=selectedOrderItems();
    var requestNumber=++quoteRequestNumber;
    if(items.length<1){quotePanel.hidden=true;quotePanel.textContent="";return;}
    quotePanel.hidden=false;
    quotePanel.textContent="در حال محاسبه کارمزد ۷٪ سفارش...";
    fetch("/api/public/storefront/deposit-quote",{
      method:"POST",
      credentials:"omit",
      headers:{"content-type":"application/json"},
      body:JSON.stringify({items:items})
    }).then(function(response){
      return response.json().then(function(data){return {ok:response.ok,data:data};});
    }).then(function(result){
      if(requestNumber!==quoteRequestNumber)return;
      if(!result.ok){
        quotePanel.textContent=result.data.error==="seller_deposit_terms_not_accepted"
          ?"این فروشگاه هنوز قرارداد مالی رینوویکس را نپذیرفته و فعلاً امکان محاسبه و ثبت سفارش ندارد."
          :"محاسبه کارمزد در حال حاضر در دسترس نیست. کمی بعد دوباره تلاش کن.";
        return;
      }
      var quote=result.data.quote;
      quotePanel.textContent="کارمزد خدمات ثبت سفارش رینوویکس برابر ۷٪ مبلغ کالاهاست. "+
        "کارمزد شما: "+formatQuoteAmount(quote.depositMinorUnits,quote.currencyCode)+
        "؛ باقی مبلغ برای تسویه مستقیم با فروشنده: "+formatQuoteAmount(quote.sellerRemainingMinorUnits,quote.currencyCode)+
        "؛ مبلغ کل کالا: "+formatQuoteAmount(quote.productTotalMinorUnits,quote.currencyCode)+".";
    }).catch(function(){
      if(requestNumber===quoteRequestNumber)quotePanel.textContent="ارتباط برای محاسبه کارمزد برقرار نشد. دوباره تلاش کن.";
    });
  }
  var productGrid=document.getElementById("store-product-grid");
  if(productGrid){
    productGrid.addEventListener("change",function(event){
      if(event.target && (event.target.matches(".order-product") || event.target.matches(".order-quantity")))refreshDepositQuote();
    });
    productGrid.addEventListener("click",function(event){
      var button=event.target && event.target.closest ? event.target.closest(".buy-product") : null;
      if(!button)return;
      var card=button.closest(".product");
      var checkbox=card && card.querySelector(".order-product");
      if(!checkbox)return;
      checkbox.checked=true;
      refreshDepositQuote();
      var checkout=document.getElementById("checkout-section");
      if(checkout && !checkout.hidden)checkout.scrollIntoView({behavior:"smooth",block:"start"});
      else {
        var required=document.getElementById("order-attribution-required");
        if(required)required.scrollIntoView({behavior:"smooth",block:"center"});
      }
    });
  }

  var deliveryResponsePanel=document.getElementById("delivery-response-panel");
  var deliveryResponseToken=document.getElementById("delivery-response-token");
  var deliveryResponseMessage=document.getElementById("delivery-response-message");
  var deliveryTokenRecovery=document.getElementById("delivery-token-recovery");
  var deliveryTokenLoadAction=document.getElementById("delivery-token-load-action");
  var orderStatusMessage=document.getElementById("order-status-message");
  var orderStatusDetails=document.getElementById("order-status-details");
  var sellerContactDetails=document.getElementById("seller-contact-details");
  var sellerPaymentInstructionsAction=document.getElementById("seller-payment-instructions-action");
  var sellerPaymentInstructionsMessage=document.getElementById("seller-payment-instructions-message");
  var sellerPaymentInstructionsDetails=document.getElementById("seller-payment-instructions-details");
  var buyerDepositSection=document.getElementById("buyer-deposit-section");
  var buyerDepositInstructionsAction=document.getElementById("buyer-deposit-instructions-action");
  var buyerDepositInstructionsMessage=document.getElementById("buyer-deposit-instructions-message");
  var buyerDepositInstructionsDetails=document.getElementById("buyer-deposit-instructions-details");
  var buyerDepositTransferReference=document.getElementById("buyer-deposit-transfer-reference");
  var buyerDepositSubmitAction=document.getElementById("buyer-deposit-submit-action");
  var buyerDepositDeclarationMessage=document.getElementById("buyer-deposit-declaration-message");
  var buyerDepositDeclarationKey=null;
  var buyerDepositBusy=false;
  var buyerDepositSubmitted=false;
  var deliveryResponseKeys={};
  var buyerReviewPanel=document.getElementById("buyer-review-panel");
  var buyerReviewForm=document.getElementById("buyer-review-form");
  var buyerReviewMessage=document.getElementById("buyer-review-message");
  var buyerReviewSubmitted=false;
  if(buyerReviewForm)buyerReviewForm.addEventListener("submit",function(event){
    event.preventDefault();
    if(!activeDeliveryToken||buyerReviewSubmitted){if(buyerReviewMessage)buyerReviewMessage.textContent="برای ثبت نظر، ابتدا دریافت سفارش را صریحاً تأیید کن.";return;}
    var data=new FormData(buyerReviewForm);
    var payload={
      productQuality:Number(data.get("productQuality")),
      descriptionAccuracy:Number(data.get("descriptionAccuracy")),
      sellerCommunication:Number(data.get("sellerCommunication")),
      deliveryExperience:Number(data.get("deliveryExperience")),
      reviewText:String(data.get("reviewText")||"").trim()||null,
      idempotencyKey:"buyer-review:"+crypto.randomUUID()
    };
    var submit=buyerReviewForm.querySelector('button[type="submit"]');
    if(submit)submit.disabled=true;
    if(buyerReviewMessage)buyerReviewMessage.textContent="در حال ثبت نظر…";
    fetch("/api/public/storefront/orders/reviews",{method:"POST",credentials:"omit",cache:"no-store",
      headers:{"Authorization":"Bearer "+activeDeliveryToken,"Content-Type":"application/json","Accept":"application/json"},
      body:JSON.stringify(payload)
    }).then(function(response){return response.json().then(function(body){return {ok:response.ok,status:response.status,body:body};});})
      .then(function(result){
        if(result.ok){buyerReviewSubmitted=true;buyerReviewForm.querySelectorAll("input,select,textarea,button").forEach(function(control){control.disabled=true;});if(buyerReviewMessage)buyerReviewMessage.textContent="نظر تو با موفقیت ثبت شد. ممنون از اینکه تجربه‌ات رو به اشتراک گذاشتی.";return;}
        if(buyerReviewMessage)buyerReviewMessage.textContent=result.body.error==="order_already_reviewed"
          ?"برای این سفارش قبلاً نظر ثبت شده است."
          :result.body.error==="order_review_not_eligible"
            ?"این سفارش هنوز شرایط ثبت نظر را ندارد؛ فقط تأیید صریح دریافت کالا معتبر است."
            :"ثبت نظر انجام نشد؛ کمی بعد دوباره تلاش کن.";
        if(submit)submit.disabled=false;
      }).catch(function(){if(buyerReviewMessage)buyerReviewMessage.textContent="ارتباط برقرار نشد؛ دوباره تلاش کن.";if(submit)submit.disabled=false;});
  });
  var activeDeliveryToken=null;
  function loadBuyerSellerContact(){
    if(!activeDeliveryToken||!sellerContactDetails)return;
    var requestedToken=activeDeliveryToken;
    sellerContactDetails.replaceChildren();
    sellerContactDetails.hidden=true;
    fetch("/api/public/storefront/orders/seller-contact",{
      method:"POST",credentials:"omit",headers:{"content-type":"application/json"},
      body:JSON.stringify({token:requestedToken})
    }).then(function(response){
      return response.json().then(function(data){return {ok:response.ok,status:response.status,data:data};});
    }).then(function(result){
      if(activeDeliveryToken!==requestedToken)return;
      if(!result.ok){
        if(result.status===409)return;
        throw new Error("seller_contact_unavailable");
      }
      var contact=result.data.contact;
      if(!contact||typeof contact!=="object")throw new Error("invalid_seller_contact");
      var labels=[
        ["شماره تماس فروشنده",contact.phone],
        ["ایمیل فروشنده",contact.email],
        ["وب‌سایت فروشگاه",contact.websiteUrl],
        ["نشانی تحویل یا دریافت",contact.deliveryAddress]
      ];
      labels.forEach(function(entry){
        if(typeof entry[1]!=="string"||!entry[1].trim())return;
        var row=document.createElement("p");
        var label=document.createElement("strong");
        label.textContent=entry[0]+"：";
        var value=document.createElement("span");
        value.textContent=entry[1];
        row.append(label,value);
        sellerContactDetails.append(row);
      });
      if(sellerContactDetails.childNodes.length){
        var heading=document.createElement("strong");
        heading.textContent="اطلاعات فروشنده برای همین سفارش";
        sellerContactDetails.prepend(heading);
        sellerContactDetails.hidden=false;
      }
    }).catch(function(){
      if(activeDeliveryToken!==requestedToken)return;
      if(orderStatusMessage)orderStatusMessage.textContent="وضعیت سفارش دریافت شد؛ اطلاعات تماس فروشنده فعلاً در دسترس نیست.";
    });
  }
  function loadPublicOrderStatus(){
    if(!activeDeliveryToken||!orderStatusMessage||!orderStatusDetails)return;
    var requestedToken=activeDeliveryToken;
    orderStatusMessage.textContent="در حال دریافت وضعیت سفارش…";
    orderStatusDetails.replaceChildren();
    orderStatusDetails.hidden=true;
    fetch("/api/public/storefront/orders/current-status",{
      method:"POST",credentials:"omit",headers:{"content-type":"application/json"},
      body:JSON.stringify({token:requestedToken})
    }).then(function(response){
      return response.json().then(function(data){return {ok:response.ok,data:data};});
    }).then(function(result){
      if(activeDeliveryToken!==requestedToken)return;
      if(!result.ok||!result.data.order)throw new Error("order_status_unavailable");
      var order=result.data.order;
      var statusLabels={draft:typeof order.depositVerifiedAt==="string"?"کارمزد تأیید شد؛ در انتظار پذیرش فروشنده":"در انتظار تأیید کارمزد",confirmed:"سفارش قطعی شده",fulfilled:"تحویل سفارش ثبت شده",cancelled:"سفارش لغو شده"};
      var status=document.createElement("p");
      status.textContent="وضعیت سفارش: "+(statusLabels[order.status]||"در حال بررسی");
      orderStatusDetails.append(status);
      orderStatusDetails.hidden=false;
      var reviewEligible=result.data.reviewEligible===true;
      if(buyerReviewPanel)buyerReviewPanel.hidden=!reviewEligible;
      if(window.setReviewReportToken)window.setReviewReportToken(reviewEligible?requestedToken:null);
      if(typeof order.depositVerifiedAt==="string"||order.status==="confirmed"||order.status==="fulfilled")loadBuyerSellerContact();
      orderStatusMessage.textContent="وضعیت سفارش با موفقیت دریافت شد.";
    }).catch(function(){
      if(activeDeliveryToken!==requestedToken)return;
      orderStatusMessage.textContent="دریافت وضعیت سفارش انجام نشد؛ دوباره تلاش کن.";
    });
  }
  function activateDeliveryToken(token){
    if(window.setReviewReportToken)window.setReviewReportToken(null);
    if(buyerReviewPanel)buyerReviewPanel.hidden=true;
    buyerReviewSubmitted=false;
    if(buyerReviewForm){
      buyerReviewForm.reset();
      buyerReviewForm.querySelectorAll("input,select,textarea,button").forEach(function(control){control.disabled=false;});
    }
    if(buyerReviewMessage)buyerReviewMessage.textContent="";
    activeDeliveryToken=typeof token==="string"?token.trim():"";
    var valid=/^[a-f0-9]{64}$/.test(activeDeliveryToken);
    if(!valid)activeDeliveryToken=null;
    if(sellerContactDetails){sellerContactDetails.replaceChildren();sellerContactDetails.hidden=true;}
    if(orderStatusDetails){orderStatusDetails.replaceChildren();orderStatusDetails.hidden=true;}
    if(orderStatusMessage)orderStatusMessage.textContent="";
    if(sellerPaymentInstructionsDetails){sellerPaymentInstructionsDetails.replaceChildren();sellerPaymentInstructionsDetails.hidden=true;}
    if(sellerPaymentInstructionsMessage)sellerPaymentInstructionsMessage.textContent="";
    if(buyerDepositInstructionsDetails){buyerDepositInstructionsDetails.replaceChildren();buyerDepositInstructionsDetails.hidden=true;}
    if(buyerDepositInstructionsMessage)buyerDepositInstructionsMessage.textContent="";
    if(buyerDepositDeclarationMessage)buyerDepositDeclarationMessage.textContent="";
    if(buyerDepositTransferReference)buyerDepositTransferReference.value="";
    buyerDepositSubmitted=false;
    buyerDepositDeclarationKey=null;
    document.getElementById("delivery-confirm-action").disabled=!valid;
    document.getElementById("delivery-object-action").disabled=!valid;
    if(sellerPaymentInstructionsAction)sellerPaymentInstructionsAction.disabled=!valid;
    if(buyerDepositSection)buyerDepositSection.hidden=!valid;
    if(buyerDepositInstructionsAction)buyerDepositInstructionsAction.disabled=!valid;
    if(buyerDepositSubmitAction)buyerDepositSubmitAction.disabled=!valid||buyerDepositSubmitted||!buyerDepositInstructionsDetails||buyerDepositInstructionsDetails.hidden;
    if(valid){
      loadPublicOrderStatus();
      if(deliveryResponseToken)deliveryResponseToken.textContent="کد پیگیری بارگذاری شد.";
      if(deliveryResponseMessage)deliveryResponseMessage.textContent="کد معتبر از نظر قالب دریافت شد؛ پاسخ پس از ثبت اعلام تحویل فروشنده بررسی می‌شود.";
    }else if(deliveryResponseMessage){
      deliveryResponseMessage.textContent="کد پیگیری معتبر نیست؛ کد را کامل و بدون فاصله وارد کن.";
    }
  }
  if(deliveryTokenLoadAction)deliveryTokenLoadAction.addEventListener("click",function(){
    activateDeliveryToken(deliveryTokenRecovery?deliveryTokenRecovery.value:"");
  });
  function loadSellerPaymentInstructions(){
    if(!activeDeliveryToken||!sellerPaymentInstructionsMessage)return;
    if(sellerPaymentInstructionsAction)sellerPaymentInstructionsAction.disabled=true;
    sellerPaymentInstructionsMessage.textContent="در حال دریافت امن اطلاعات پرداخت فروشنده…";
    if(sellerPaymentInstructionsDetails){
      sellerPaymentInstructionsDetails.replaceChildren();
      sellerPaymentInstructionsDetails.hidden=true;
    }
    fetch("/api/public/storefront/orders/payment-instructions",{
      method:"POST",credentials:"omit",headers:{"content-type":"application/json"},
      body:JSON.stringify({token:activeDeliveryToken})
    }).then(function(response){
      return response.json().then(function(data){return {ok:response.ok,status:response.status,data:data};});
    }).then(function(result){
      if(!result.ok){
        sellerPaymentInstructionsMessage.textContent=result.status===409
          ?"فروشنده هنوز سفارش را نپذیرفته است؛ پس از تأیید سفارش دوباره تلاش کن."
          :"اطلاعات پرداخت برای این سفارش در دسترس نیست؛ بعداً دوباره تلاش کن.";
        return;
      }
      var instructions=result.data.instructions;
      if(!instructions||!sellerPaymentInstructionsDetails)throw new Error("invalid_payment_instructions");
      var addRow=function(label,value){
        var row=document.createElement("p");
        var heading=document.createElement("strong");
        var content=document.createElement("span");
        heading.textContent=label+"：";
        content.textContent=String(value);
        content.dir="ltr";
        content.style.display="inline-block";
        content.style.marginInlineStart="8px";
        row.append(heading,content);
        sellerPaymentInstructionsDetails.append(row);
      };
      if(instructions.method==="cash_on_handoff"){
        addRow("روش دریافت","نقدی هنگام تحویل");
      }else if(instructions.method==="card_to_card"){
        addRow("نام صاحب حساب",instructions.accountHolderName);
        addRow("شماره کارت",instructions.cardNumber);
      }else if(instructions.method==="iban_transfer"){
        addRow("نام صاحب حساب",instructions.accountHolderName);
        addRow("شماره شبا",instructions.iban);
      }else{
        throw new Error("unsupported_payment_method");
      }
      sellerPaymentInstructionsDetails.hidden=false;
      sellerPaymentInstructionsMessage.textContent="این اطلاعات مربوط به همین سفارش است. ۹۳٪ باقی‌مانده را هنگام تحویل مستقیماً با فروشنده تسویه کن؛ این مبلغ از حساب رینوویکس عبور نمی‌کند.";
    }).catch(function(){
      sellerPaymentInstructionsMessage.textContent="نمایش اطلاعات پرداخت انجام نشد؛ بعداً دوباره تلاش کن.";
    }).finally(function(){
      if(sellerPaymentInstructionsAction)sellerPaymentInstructionsAction.disabled=!activeDeliveryToken;
    });
  }
  if(sellerPaymentInstructionsAction)sellerPaymentInstructionsAction.addEventListener("click",loadSellerPaymentInstructions);
  function loadBuyerDepositInstructions(){
    if(!activeDeliveryToken||!buyerDepositInstructionsMessage||buyerDepositSubmitted)return;
    if(buyerDepositInstructionsAction)buyerDepositInstructionsAction.disabled=true;
    buyerDepositInstructionsMessage.textContent="در حال دریافت امن اطلاعات حساب رینوویکس…";
    if(buyerDepositInstructionsDetails){buyerDepositInstructionsDetails.replaceChildren();buyerDepositInstructionsDetails.hidden=true;}
    if(buyerDepositTransferReference)buyerDepositTransferReference.disabled=true;
    if(buyerDepositSubmitAction)buyerDepositSubmitAction.disabled=true;
    fetch("/api/public/storefront/orders/platform-deposit-instructions",{
      method:"POST",credentials:"omit",headers:{"content-type":"application/json"},
      body:JSON.stringify({token:activeDeliveryToken})
    }).then(function(response){
      return response.json().then(function(data){return {ok:response.ok,status:response.status,data:data};});
    }).then(function(result){
      if(!result.ok){
        buyerDepositInstructionsMessage.textContent=result.data.error==="deposit_declaration_already_submitted"
          ?"اعلام واریز قبلاً ثبت شده و در انتظار بررسی دستی است. دوباره واریز نکن."
          :result.status===409
            ?"این سفارش تکمیل شده یا کارمزد آن قبلاً تأیید شده است."
            :"اطلاعات حساب رسمی رینوویکس فعلاً در دسترس نیست. تا نمایش اطلاعات معتبر، هیچ وجهی واریز نکن.";
        return;
      }
      var instructions=result.data.instructions;
      if(!instructions||typeof instructions.accountHolderName!=="string"||
         typeof instructions.amountMinorUnits!=="string"||!/^[1-9][0-9]{0,17}$/.test(instructions.amountMinorUnits)||
         typeof instructions.currencyCode!=="string"||!/^[A-Z]{3}$/.test(instructions.currencyCode)||
         instructions.verificationMode!=="manual_admin_review"||!buyerDepositInstructionsDetails){
        throw new Error("invalid_platform_deposit_instructions");
      }
      var addRow=function(label,value){
        var row=document.createElement("p");
        var heading=document.createElement("strong");
        var content=document.createElement("span");
        heading.textContent=label+"：";
        content.textContent=String(value);
        content.dir="ltr";
        content.style.display="inline-block";
        content.style.marginInlineStart="8px";
        row.append(heading,content);
        buyerDepositInstructionsDetails.append(row);
      };
      addRow("نام صاحب حساب",instructions.accountHolderName);
      if(typeof instructions.cardNumber==="string")addRow("شماره کارت",instructions.cardNumber);
      if(typeof instructions.iban==="string")addRow("شماره شبا",instructions.iban);
      var currencyLabel=instructions.currencyCode==="IRR"?"ریال":instructions.currencyCode;
      addRow("مبلغ دقیق کارمزد",BigInt(instructions.amountMinorUnits).toLocaleString("fa-IR")+" "+currencyLabel);
      buyerDepositInstructionsDetails.hidden=false;
      if(buyerDepositTransferReference)buyerDepositTransferReference.disabled=false;
      if(buyerDepositSubmitAction)buyerDepositSubmitAction.disabled=buyerDepositSubmitted;
      buyerDepositInstructionsMessage.textContent="پس از انتقال دقیق همین مبلغ، شماره پیگیری را وارد و اعلام واریز را ثبت کن. اعلام واریز تا بررسی دستی مدیر، تأیید پرداخت محسوب نمی‌شود.";
    }).catch(function(){
      buyerDepositInstructionsMessage.textContent="دریافت اطلاعات حساب انجام نشد. تا نمایش اطلاعات معتبر، هیچ وجهی واریز نکن.";
    }).finally(function(){
      if(buyerDepositInstructionsAction)buyerDepositInstructionsAction.disabled=!activeDeliveryToken;
    });
  }
  if(buyerDepositInstructionsAction)buyerDepositInstructionsAction.addEventListener("click",loadBuyerDepositInstructions);
  function submitBuyerDepositDeclaration(){
    if(buyerDepositBusy||buyerDepositSubmitted||!activeDeliveryToken||!buyerDepositTransferReference||!buyerDepositDeclarationMessage)return;
    var transferReference=buyerDepositTransferReference.value.trim()
      .replace(/[۰-۹]/gu,function(digit){return String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit));})
      .replace(/[٠-٩]/gu,function(digit){return String("٠١٢٣٤٥٦٧٨٩".indexOf(digit));});
    if(!/^[A-Za-z0-9._:-]{4,96}$/.test(transferReference)){
      buyerDepositDeclarationMessage.textContent="شماره پیگیری معتبر را وارد کن.";
      return;
    }
    buyerDepositDeclarationKey=buyerDepositDeclarationKey||("buyer-deposit-"+crypto.randomUUID());
    buyerDepositBusy=true;
    if(buyerDepositSubmitAction)buyerDepositSubmitAction.disabled=true;
    buyerDepositDeclarationMessage.textContent="در حال ثبت اعلام واریز…";
    fetch("/api/public/storefront/orders/deposit-payment-declaration",{
      method:"POST",credentials:"omit",headers:{"content-type":"application/json"},
      body:JSON.stringify({token:activeDeliveryToken,idempotencyKey:buyerDepositDeclarationKey,transferReference:transferReference})
    }).then(function(response){
      return response.json().then(function(data){return {ok:response.ok,status:response.status,data:data};});
    }).then(function(result){
      if(!result.ok){
        buyerDepositDeclarationMessage.textContent=result.data.error==="deposit_already_verified"
          ?"این کارمزد قبلاً تأیید شده است."
          :result.data.error==="deposit_payment_declaration_not_available"
            ?"برای این سفارش قبلاً اعلام واریز ثبت شده یا امکان ثبت دوباره وجود ندارد."
            :"اعلام واریز ثبت نشد. وضعیت سفارش را بررسی کن و دوباره تلاش کن.";
        return;
      }
      buyerDepositSubmitted=true;
      buyerDepositDeclarationMessage.textContent="اعلام واریز ثبت شد و در انتظار بررسی دستی رینوویکس است. این پیام به معنی تأیید پرداخت نیست؛ تا اعلام نتیجه، دوباره واریز نکن.";
      if(buyerDepositTransferReference)buyerDepositTransferReference.disabled=true;
      if(buyerDepositInstructionsDetails){buyerDepositInstructionsDetails.replaceChildren();buyerDepositInstructionsDetails.hidden=true;}
      if(buyerDepositInstructionsAction)buyerDepositInstructionsAction.disabled=true;
    }).catch(function(){
      buyerDepositDeclarationMessage.textContent="نتیجه ثبت مشخص نیست. برای جلوگیری از ثبت تکراری، دوباره با همان شماره پیگیری تلاش کن.";
    }).finally(function(){
      buyerDepositBusy=false;
      if(buyerDepositSubmitAction)buyerDepositSubmitAction.disabled=buyerDepositSubmitted||!activeDeliveryToken;
    });
  }
  if(buyerDepositSubmitAction)buyerDepositSubmitAction.addEventListener("click",submitBuyerDepositDeclaration);
  function submitDeliveryResponse(action){
    if(!activeDeliveryToken||!deliveryResponseMessage)return;
    if(action==="confirm_receipt"&&!window.confirm("دریافت سفارش را تأیید می‌کنی؟"))return;
    if(action==="object_delivery"&&!window.confirm("می‌خواهی اعتراض مربوط به تحویل ثبت شود؟"))return;
    var idempotencyKey=deliveryResponseKeys[action]||(deliveryResponseKeys[action]=crypto.randomUUID());
    deliveryResponseMessage.textContent="در حال ثبت پاسخ...";
    fetch("/api/public/storefront/orders/delivery-response",{
      method:"POST",credentials:"omit",
      headers:{"content-type":"application/json"},
      body:JSON.stringify({token:activeDeliveryToken,action:action,idempotencyKey:idempotencyKey})
    }).then(function(response){
      return response.json().then(function(data){return {ok:response.ok,data:data};});
    }).then(function(result){
      if(!result.ok){
        deliveryResponseMessage.textContent=result.data.error==="delivery_notice_not_recorded"
          ?"فروشنده هنوز اعلام تحویل را ثبت نکرده است. پس از ثبت اعلام تحویل دوباره تلاش کن."
          :result.data.error==="delivery_response_not_available"
            ?"در حال حاضر امکان ثبت این پاسخ وجود ندارد."
            :"ثبت پاسخ انجام نشد؛ کمی بعد دوباره تلاش کن.";
        return;
      }
      delete deliveryResponseKeys[action];
      var labels={buyer_confirmed:"دریافت سفارش با موفقیت تأیید شد.",objection_open:"اعتراض ثبت شد و بررسی سفارش در جریان است.",late_objection:"اعتراض دیرهنگام ثبت و برای بررسی نگهداری شد.",auto_confirmed:"مهلت دو ساعته پاسخ به اعلام تحویل پایان یافته است؛ این وضعیت فقط عملیاتی است و به‌تنهایی اثبات تحویل یا رضایت خریدار نیست. کارمزد پس از تأیید دستی دریافت، درآمد رینوویکس شده است. اگر اعتراضی داری، آن را ثبت کن."};
      deliveryResponseMessage.textContent=labels[result.data.status]||"پاسخ ثبت شد: "+result.data.status;
      if(result.data.status==="buyer_confirmed"||result.data.status==="already_confirmed"){
        // Re-read authoritative token-scoped eligibility, including any open case/refund.
        loadPublicOrderStatus();
      }
      if(result.data.status==="buyer_confirmed"||result.data.status==="objection_open"||result.data.status==="late_objection"){
        document.getElementById("delivery-confirm-action").disabled=true;
        document.getElementById("delivery-object-action").disabled=true;
      }else if(result.data.status==="auto_confirmed"){
        // Keep the late-objection path available after operational auto-confirmation.
        document.getElementById("delivery-confirm-action").disabled=true;
      }
    }).catch(function(){
      deliveryResponseMessage.textContent="ارتباط برقرار نشد؛ می‌توانی با همان کد دوباره تلاش کنی.";
    });
  }
  var confirmDeliveryAction=document.getElementById("delivery-confirm-action");
  var objectDeliveryAction=document.getElementById("delivery-object-action");
  if(confirmDeliveryAction)confirmDeliveryAction.addEventListener("click",function(){submitDeliveryResponse("confirm_receipt");});
  if(objectDeliveryAction)objectDeliveryAction.addEventListener("click",function(){submitDeliveryResponse("object_delivery");});

  var orderForm=document.getElementById("order-intent-form");
  var orderMessage=document.getElementById("message");
  var pendingIdempotencyKey=null;
  if(orderForm){
    orderForm.addEventListener("submit",async function(event){
      event.preventDefault();
      orderMessage.textContent="";
      var selected=selectedOrderItems();
      var formData=new FormData(orderForm);
      var email=String(formData.get("email")||"").trim();
      var phone=String(formData.get("phone")||"").trim();
      var address=String(formData.get("address")||"").trim();
      var postalCode=String(formData.get("postalCode")||"").trim();
      if(selected.length<1){orderMessage.textContent="حداقل یک محصول را انتخاب کنید.";return;}
      if(!phone){orderMessage.textContent="شماره تماس برای هماهنگی ارسال الزامی است.";return;}
      if(address.length<5){orderMessage.textContent="نشانی کامل تحویل را وارد کنید.";return;}
      if(postalCode && !/^[0-9]{10}$/.test(postalCode)){orderMessage.textContent="کد پستی باید ۱۰ رقم باشد.";return;}
      if(!document.getElementById("direct-terms").checked ||
         !document.getElementById("contact-share").checked){orderMessage.textContent="پذیرش هر دو شرط برای ثبت درخواست لازم است.";return;}
      var payload={
        name:String(formData.get("name")||"").trim(),
        email:email||null,
        phone:phone||null,
        address:address,
        postalCode:postalCode||null,
        notes:String(formData.get("notes")||"").trim()||null,
        items:selected,
        idempotencyKey:pendingIdempotencyKey||(pendingIdempotencyKey=crypto.randomUUID()),
        termsVersion:"storefront-deposit-v1",
        termsAccepted:true,
        shareContactWithSeller:true
      };
      var attributionProof=await attributionProofPromise;
      if(attributionProof)payload.attributionProof=attributionProof;
      fetch("/api/public/storefront/orders",{
        method:"POST",
        credentials:"same-origin",
        headers:{"content-type":"application/json"},
        body:JSON.stringify(payload)
      }).then(function(response){
        return response.json().then(function(data){return {ok:response.ok,status:response.status,data:data};});
      }).then(function(result){
        if(!result.ok){
          orderMessage.textContent=result.data.error==="order_intent_rate_limited"
            ?"تعداد درخواست‌ها بیش از حد مجاز است. کمی بعد دوباره تلاش کنید."
            :result.data.error==="seller_deposit_terms_not_accepted"
              ?"این فروشگاه هنوز قرارداد مالی رینوویکس را نپذیرفته است؛ فعلاً امکان ثبت سفارش وجود ندارد."
              :"درخواست ثبت نشد. اطلاعات را بررسی و دوباره تلاش کنید.";
          return;
        }
        pendingIdempotencyKey=null;
        var currencyLabel=result.data.currencyCode==="IRR"?"ریال":result.data.currencyCode; orderMessage.textContent="درخواست سفارش ثبت شد. کد پیگیری: "+result.data.orderId+". مبلغ کل کالا: "+Number(result.data.productTotalMinorUnits).toLocaleString("fa-IR")+" "+currencyLabel+"؛ کارمزد ۷٪: "+Number(result.data.depositMinorUnits).toLocaleString("fa-IR")+" "+currencyLabel+"؛ ۹۳٪ باقی‌مانده که مستقیم با فروشنده تسویه می‌شود: "+Number(result.data.sellerRemainingMinorUnits).toLocaleString("fa-IR")+" "+currencyLabel+". هزینه ارسال و مالیات جداگانه‌اند و در این مبلغ کالا، کارمزد یا مبنای کمیسیون محاسبه نشده‌اند؛ مبلغ و روش ارسال را پیش از قطعی‌شدن سفارش با فروشنده مشخص کن. برای واریز کارمزد، اطلاعات رسمی حساب رینوویکس را در بخش پیگیری سفارش دریافت کن؛ تا قبل از نمایش اطلاعات معتبر، هیچ وجهی واریز نکن.";
        if(typeof result.data.deliveryConfirmationToken==="string"){
          if(deliveryTokenRecovery)deliveryTokenRecovery.value=result.data.deliveryConfirmationToken;
          activateDeliveryToken(result.data.deliveryConfirmationToken);
          if(deliveryResponseToken)deliveryResponseToken.textContent=result.data.deliveryConfirmationToken;
          if(deliveryResponseMessage)deliveryResponseMessage.textContent="کد آماده است. آن را محرمانه نگه دار؛ در صورت بستن صفحه می‌توانی دوباره واردش کنی.";
        }
        orderForm.reset();
        Array.prototype.forEach.call(document.querySelectorAll(".order-product"),function(input){input.checked=false;});
        Array.prototype.forEach.call(document.querySelectorAll(".order-quantity"),function(input){input.value="1";});
        refreshDepositQuote();
      }).catch(function(){
        orderMessage.textContent="ارتباط برقرار نشد. دوباره تلاش کنید؛ ثبت تکراری با همان کلید جلوگیری می‌شود.";
      });
    });
  }
})();
</script></html>`;
  };

  router.get("/products/:productId", (request: Request, response: Response, next) => {
    const slug = resolveRinovyxStorefrontSlug(request.get("host"), process.env.RINOVYX_BASE_DOMAIN);
    if (!slug) { next(); return; }
    const productId = request.params.productId;
    if (typeof productId !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(productId)) {
      response.status(404).send("این محصول در دسترس نیست.");
      return;
    }
    response.setHeader("Cache-Control", "no-store");
    void pool.query<PublicStorefrontRow>(
      "SELECT public.rinovyx_get_public_storefront($1) AS storefront",
      [slug]
    ).then(result => {
      const storefront = result.rows[0]?.storefront ?? null;
      if (!storefront) { response.status(404).send("فروشگاه موردنظر در دسترس نیست."); return; }
      const products = Array.isArray(storefront.products) ? storefront.products as Record<string, unknown>[] : [];
      if (!products.some(product => product.productId === productId)) {
        response.status(404).send("این محصول در حال حاضر منتشر نشده است.");
        return;
      }
      response.type("html").send(renderStorefront(storefront, productId, slug));
    }).catch(() => response.status(503).send("در حال حاضر نمایش محصول ممکن نیست."));
  });

  router.get("/", (request: Request, response: Response, next) => {
    const slug = resolveRinovyxStorefrontSlug(request.get("host"), process.env.RINOVYX_BASE_DOMAIN);
    if (!slug) { next(); return; }
    response.setHeader("Cache-Control", "no-store");
    void pool.query<PublicStorefrontRow>(
      "SELECT public.rinovyx_get_public_storefront($1) AS storefront",
      [slug]
    ).then(result => {
      const storefront = result.rows[0]?.storefront ?? null;
      if (!storefront) { response.status(404).send("فروشگاه موردنظر در دسترس نیست."); return; }
      response.type("html").send(renderStorefront(storefront, undefined, slug));
    }).catch(() => response.status(503).send("در حال حاضر نمایش فروشگاه ممکن نیست."));
  });

  router.get("/api/public/storefront", (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Vary", "Host");
    const baseDomain = process.env.RINOVYX_BASE_DOMAIN;
    const slug = resolveRinovyxStorefrontSlug(request.get("host"), baseDomain);
    if (!slug) {
      response.status(404).json({ error: "storefront_not_found" });
      return;
    }

    void pool.query<PublicStorefrontRow>(
      "SELECT public.rinovyx_get_public_storefront($1) AS storefront",
      [slug]
    ).then(result => {
      const storefront = result.rows[0]?.storefront ?? null;
      if (!storefront) {
        response.status(404).json({ error: "storefront_not_found" });
        return;
      }
      const publicStorefront = { ...storefront };
      delete publicStorefront.publicBusinessEmail;
      delete publicStorefront.publicBusinessPhone;
      delete publicStorefront.websiteUrl;
      response.status(200).json({ storefront: publicStorefront });
    }).catch(() => {
      response.status(503).json({ error: "storefront_unavailable" });
    });
  });

  // Stream a seller image publicly only while its storefront and product remain published.
  // The storage bucket remains private and its signed URL is never returned to the client.
  const streamPublicProductImage = (request: Request, response: Response, slug: string): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Vary", "Host");
    const productId = request.params.productId;
    if (!PUBLIC_STORE_SLUG.test(slug) || typeof productId !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(productId)) {
      response.status(404).json({ error: "product_image_not_found" });
      return;
    }
    const storage = productImageStorage;
    if (!storage) { response.status(503).json({ error: "public_product_image_unavailable" }); return; }
    void pool.query<{ object_key: string; content_type: string; byte_size: number | string; sha256: Buffer }>(
      "SELECT object_key, content_type, byte_size, sha256 " +
        "FROM public.rinovyx_get_public_product_image($1, $2::uuid)",
      [slug, productId]
    ).then(async result => {
      const image = result.rows[0];
      if (!image) { response.status(404).json({ error: "product_image_not_found" }); return; }
      const expectedBytes = Number(image.byte_size);
      if (!Number.isSafeInteger(expectedBytes) || expectedBytes < 1 || expectedBytes > PUBLIC_PRODUCT_IMAGE_MAX_BYTES ||
          !["image/jpeg", "image/png", "image/webp"].includes(image.content_type) ||
          !Buffer.isBuffer(image.sha256) || image.sha256.length !== 32) {
        response.status(503).json({ error: "public_product_image_unavailable" }); return;
      }
      try {
        const signed = storage.createDownloadUrl(image.object_key, 60);
        const objectResponse = await fetcher(signed.url, { method: "GET", redirect: "error", signal: AbortSignal.timeout(10_000) });
        if (!objectResponse.ok) throw new Error("Private product image read failed.");
        const storedLength = Number(objectResponse.headers.get("content-length"));
        const storedType = (objectResponse.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
        if (storedLength !== expectedBytes || storedType !== image.content_type) throw new Error("Private product image metadata mismatch.");
        const bytes = await readBoundedPrivateProductImageResponse(objectResponse, expectedBytes);
        if (!createHash("sha256").update(bytes).digest().equals(image.sha256) ||
            detectReceiptContentType(bytes) !== image.content_type) throw new Error("Private product image integrity check failed.");
        response.status(200);
        response.setHeader("Content-Type", image.content_type);
        response.setHeader("Content-Length", String(bytes.length));
        response.setHeader("Content-Disposition", 'inline; filename="product-image"');
        response.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
        response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
        response.send(bytes);
      } catch {
        response.status(503).json({ error: "public_product_image_unavailable" });
      }
    }).catch(() => response.status(503).json({ error: "public_product_image_unavailable" }));
  };

  // Store subdomains and the marketplace base host share one guarded image
  // streaming implementation; object keys and signed storage URLs stay private.
  router.get("/api/public/storefront/products/:productId/image", publicProductImageRateLimit, (request: Request, response: Response): void => {
    const slug = resolveRinovyxStorefrontSlug(request.get("host"), process.env.RINOVYX_BASE_DOMAIN);
    if (!slug) { response.status(404).json({ error: "product_image_not_found" }); return; }
    streamPublicProductImage(request, response, slug);
  });

  router.get("/api/public/marketplace/stores/:storeSlug/products/:productId/image", publicProductImageRateLimit, (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    if (!isRinovyxBaseHost(request, process.env.RINOVYX_BASE_DOMAIN)) {
      response.status(404).json({ error: "product_image_not_found" });
      return;
    }
    const slug = request.params.storeSlug;
    if (typeof slug !== "string" || !PUBLIC_STORE_SLUG.test(slug)) {
      response.status(404).json({ error: "product_image_not_found" });
      return;
    }
    streamPublicProductImage(request, response, slug);
  });


  router.get("/seller/invite", (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("X-Content-Type-Options", "nosniff");
    const rawCode = request.query.rvx_ref;
    const rawSlug = request.query.rvx_store;
    if (!isRinovyxBaseHost(request, process.env.RINOVYX_BASE_DOMAIN) ||
        typeof rawCode !== "string" || !GROWTH_LINK_CODE.test(rawCode) ||
        typeof rawSlug !== "string" || !PUBLIC_STORE_SLUG.test(rawSlug)) {
      response.status(404).send("دعوت فروشنده معتبر نیست.");
      return;
    }
    response.sendFile("public/seller-invite.html", { root: process.cwd() });
  });

  router.post("/api/public/growth/landing", (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Referrer-Policy", "no-referrer");
    const baseHost = isRinovyxBaseHost(request, process.env.RINOVYX_BASE_DOMAIN);
    const hostSlug = resolveRinovyxStorefrontSlug(request.get("host"), process.env.RINOVYX_BASE_DOMAIN);
    const requestedSlug = request.query.rvx_store;
    let slug = hostSlug;
    if (baseHost) {
      if (typeof requestedSlug !== "string" || !PUBLIC_STORE_SLUG.test(requestedSlug)) {
        response.status(400).json({ error: "invalid_store_slug" }); return;
      }
      slug = requestedSlug;
    } else if (requestedSlug !== undefined &&
        (typeof requestedSlug !== "string" || requestedSlug !== hostSlug)) {
      response.status(400).json({ error: "invalid_store_slug" }); return;
    }
    if (!slug) { response.status(404).json({ error: "storefront_not_found" }); return; }
    const body: unknown = request.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      response.status(400).json({ error: "invalid_growth_event" }); return;
    }
    const value = body as Record<string, unknown>;
    if (Object.keys(value).some(key => !["eventId", "visitorKey", "analyticsConsent", "landingPath"].includes(key)) ||
        typeof value.eventId !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value.eventId) ||
        typeof value.visitorKey !== "string" || !/^[A-Za-z0-9_-]{32,128}$/u.test(value.visitorKey) ||
        value.analyticsConsent !== true || typeof value.landingPath !== "string" ||
        value.landingPath.length < 1 || value.landingPath.length > 2048 ||
        !value.landingPath.startsWith("/") || value.landingPath.startsWith("//") ||
        value.landingPath.includes("?") || value.landingPath.includes("#") ||
        /[\u0000-\u001f\u007f-\u009f]/u.test(value.landingPath)) {
      response.status(400).json({ error: "valid_analytics_consent_and_event_required" }); return;
    }
    const rawCode = request.query.rvx_ref;
    if ((baseHost && rawCode === undefined) || (rawCode !== undefined &&
        (typeof rawCode !== "string" || !GROWTH_LINK_CODE.test(rawCode)))) {
      response.status(400).json({ error: "invalid_growth_link" }); return;
    }
    const secret = process.env.RINOVYX_GROWTH_VISITOR_HMAC_KEY;
    if (typeof secret !== "string" || !/^[a-f0-9]{64}$/iu.test(secret)) {
      response.status(503).json({ error: "growth_tracking_not_configured" }); return;
    }
    const visitorHash = createHmac("sha256", Buffer.from(secret, "hex"))
      .update(value.visitorKey, "utf8").digest("hex");
    void pool.query<{ recorded: boolean }>(
      "SELECT public.rinovyx_record_public_growth_touch($1, $2, $3::uuid, $4, $5) AS recorded",
      [slug, rawCode ?? null, value.eventId, visitorHash, value.landingPath]
    ).then(result => {
      if (result.rows[0]?.recorded !== true) {
        response.status(404).json({ error: "growth_link_or_store_not_found" }); return;
      }
      response.status(202).json({ accepted: true });
    }).catch(() => response.status(503).json({ error: "growth_tracking_unavailable" }));
  });

  router.post("/api/public/storefront/attribution-proof", attributionProofRateLimit, (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("X-Content-Type-Options", "nosniff");
    const slug = resolveRinovyxStorefrontSlug(
      request.get("host"),
      process.env.RINOVYX_BASE_DOMAIN
    );
    const body: unknown = request.body;
    if (!slug || !body || typeof body !== "object" || Array.isArray(body)) {
      response.status(404).json({ error: "attribution_not_available" });
      return;
    }
    const value = body as Record<string, unknown>;
    if (Object.keys(value).length !== 1 ||
        typeof value.referralCode !== "string" ||
        !GROWTH_LINK_CODE.test(value.referralCode)) {
      response.status(404).json({ error: "attribution_not_available" });
      return;
    }
    const proof = randomBytes(32).toString("base64url");
    const proofDigest = createHash("sha256").update(proof, "utf8").digest("hex");
    const visitorKey = readAttributionVisitorKey(request) ?? randomBytes(32).toString("base64url");
    const visitorDigest = createHash("sha256").update(visitorKey, "utf8").digest("hex");
    void pool.query<{ issued: boolean }>(
      "SELECT public.rinovyx_issue_storefront_attribution_proof_with_continuity($1, $2, $3, $4) AS issued",
      [slug, value.referralCode, proofDigest, visitorDigest]
    ).then(result => {
      if (result.rows[0]?.issued !== true) {
        response.status(404).json({ error: "attribution_not_available" });
        return;
      }
      const secureAttribute = request.secure ? "; Secure" : "";
      response.append(
        "Set-Cookie",
        ATTRIBUTION_VISITOR_COOKIE + "=" + visitorKey +
          "; Path=/api/public/storefront; Max-Age=2592000; HttpOnly; SameSite=Lax" + secureAttribute
      );
      response.status(201).json({ proof });
    }).catch(() => response.status(503).json({ error: "attribution_unavailable" }));
  });

  router.post("/api/public/storefront/deposit-quote", depositQuoteRateLimit, (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("X-Content-Type-Options", "nosniff");
    const slug = resolveRinovyxStorefrontSlug(
      request.get("host"),
      process.env.RINOVYX_BASE_DOMAIN
    );
    if (!slug) {
      response.status(404).json({ error: "storefront_not_found" });
      return;
    }
    const body: unknown = request.body;
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).length !== 1 ||
        !Array.isArray((body as Record<string, unknown>).items) ||
        ((body as Record<string, unknown>).items as unknown[]).length < 1 ||
        ((body as Record<string, unknown>).items as unknown[]).length > 50) {
      response.status(400).json({ error: "invalid_deposit_quote" });
      return;
    }
    const items: Array<{ productId: string; quantity: number }> = [];
    const seen = new Set<string>();
    for (const candidate of (body as { items: unknown[] }).items) {
      if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
        response.status(400).json({ error: "invalid_deposit_quote_items" }); return;
      }
      const item = candidate as Record<string, unknown>;
      if (Object.keys(item).length !== 2 ||
          typeof item.productId !== "string" ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(item.productId) ||
          typeof item.quantity !== "number" || !Number.isSafeInteger(item.quantity) ||
          item.quantity < 1 || item.quantity > 9999) {
        response.status(400).json({ error: "invalid_deposit_quote_items" }); return;
      }
      const normalizedProductId = item.productId.toLowerCase();
      if (seen.has(normalizedProductId)) {
        response.status(400).json({ error: "invalid_deposit_quote_items" }); return;
      }
      seen.add(normalizedProductId);
      items.push({ productId: normalizedProductId, quantity: item.quantity });
    }
    void pool.query<{ quote: Record<string, unknown> }>(
      "SELECT public.rinovyx_quote_public_storefront_deposit($1, $2::jsonb) AS quote",
      [slug, JSON.stringify(items)]
    ).then(result => {
      const rawQuote: unknown = result.rows[0]?.quote;
      const quote = typeof rawQuote === "string" ? JSON.parse(rawQuote) as unknown : rawQuote;
      if (!quote || typeof quote !== "object") {
        response.status(503).json({ error: "deposit_quote_unavailable" }); return;
      }
      const quoteRecord = quote as Record<string, unknown>;
      const depositLines = sanitizePublicDepositLines(quoteRecord.depositLines);
      if (!Number.isSafeInteger(quoteRecord.productTotalMinorUnits) ||
          !Number.isSafeInteger(quoteRecord.depositMinorUnits) ||
          !Number.isSafeInteger(quoteRecord.sellerRemainingMinorUnits) ||
          typeof quoteRecord.currencyCode !== "string" || !/^[A-Z]{3}$/u.test(quoteRecord.currencyCode) ||
          !Number.isSafeInteger(quoteRecord.currencyMinorUnitExponent) ||
          (quoteRecord.currencyMinorUnitExponent as number) < 0 ||
          (quoteRecord.currencyMinorUnitExponent as number) > 3 ||
          typeof quoteRecord.ratePolicyVersion !== "string" || !depositLines) {
        response.status(503).json({ error: "deposit_quote_unavailable" }); return;
      }
      response.status(200).json({ quote: {
        productTotalMinorUnits: quoteRecord.productTotalMinorUnits,
        depositMinorUnits: quoteRecord.depositMinorUnits,
        sellerRemainingMinorUnits: quoteRecord.sellerRemainingMinorUnits,
        currencyCode: quoteRecord.currencyCode,
        currencyMinorUnitExponent: quoteRecord.currencyMinorUnitExponent,
        depositLines
      } });
    }).catch(error => {
      const code = error && typeof error === "object" && "code" in error
        ? String((error as { code: unknown }).code) : "";
      if (code === "22023") response.status(400).json({ error: "invalid_deposit_quote" });
      else if (code === "23514") response.status(409).json({ error: "seller_deposit_terms_not_accepted" });
      else if (code === "P0002") response.status(404).json({ error: "store_or_product_unavailable" });
      else if (code === "22003") response.status(422).json({ error: "deposit_quote_amount_out_of_range" });
      else response.status(503).json({ error: "deposit_quote_unavailable" });
    });
  });

  router.post("/api/public/storefront/orders", orderIntentRateLimit, (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("X-Content-Type-Options", "nosniff");
    const slug = resolveRinovyxStorefrontSlug(
      request.get("host"),
      process.env.RINOVYX_BASE_DOMAIN
    );
    if (!slug) {
      response.status(404).json({ error: "storefront_not_found" });
      return;
    }

    const body: unknown = request.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      response.status(400).json({ error: "invalid_order_intent" });
      return;
    }
    const value = body as Record<string, unknown>;
    const allowed = new Set([
      "name", "email", "phone", "address", "postalCode", "notes", "items", "idempotencyKey",
      "termsVersion", "termsAccepted", "shareContactWithSeller", "attributionProof"
    ]);
    if (Object.keys(value).some(key => !allowed.has(key)) ||
        typeof value.name !== "string" || value.name !== value.name.trim() ||
        value.name.length < 1 || value.name.length > 160 ||
        (value.email !== undefined && value.email !== null && typeof value.email !== "string") ||
        (value.phone !== undefined && value.phone !== null && typeof value.phone !== "string") ||
        (value.notes !== undefined && value.notes !== null && typeof value.notes !== "string") ||
        typeof value.address !== "string" || value.address !== value.address.trim() ||
        value.address.length < 5 || value.address.length > 1000 || /[\x00-\x1f\x7f-\x9f]/u.test(value.address) ||
        (value.postalCode !== undefined && value.postalCode !== null &&
          (typeof value.postalCode !== "string" || !/^[0-9]{10}$/u.test(value.postalCode))) ||
        typeof value.phone !== "string" ||
        (typeof value.email === "string" &&
          (value.email !== value.email.trim() || value.email.length < 3 || value.email.length > 254 ||
           !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(value.email))) ||
        (typeof value.phone === "string" &&
          (value.phone !== value.phone.trim() || value.phone.length < 7 || value.phone.length > 32 ||
           !/^[+0-9() .-]+$/u.test(value.phone))) ||
        (typeof value.notes === "string" &&
          (value.notes.length > 1000 || /[\u0000-\u001f\u007f-\u009f]/u.test(value.notes))) ||
        value.termsVersion !== "storefront-deposit-v1" ||
        value.termsAccepted !== true || value.shareContactWithSeller !== true ||
        typeof value.idempotencyKey !== "string" ||
        !/^[A-Za-z0-9._:-]{16,128}$/u.test(value.idempotencyKey) ||
        !Array.isArray(value.items) || value.items.length < 1 || value.items.length > 50) {
      response.status(400).json({ error: "invalid_order_intent_or_required_consent_missing" });
      return;
    }

    const idempotencyKey = value.idempotencyKey as string;
    const items: Array<{ productId: string; quantity: number }> = [];
    const seenProducts = new Set<string>();
    for (const candidate of value.items) {
      if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
        response.status(400).json({ error: "invalid_order_intent_items" }); return;
      }
      const item = candidate as Record<string, unknown>;
      if (Object.keys(item).length !== 2 ||
          typeof item.productId !== "string" ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(item.productId) ||
          typeof item.quantity !== "number" || !Number.isSafeInteger(item.quantity) ||
          item.quantity < 1 || item.quantity > 9999) {
        response.status(400).json({ error: "invalid_order_intent_items" }); return;
      }
      const normalizedProductId = item.productId.toLowerCase();
      if (seenProducts.has(normalizedProductId)) {
        response.status(400).json({ error: "invalid_order_intent_items" }); return;
      }
      seenProducts.add(normalizedProductId);
      items.push({ productId: normalizedProductId, quantity: item.quantity });
    }

    // Attribution is optional evidence, not an order authorization credential.
    // Missing or malformed proofs keep the order eligible with unknown provenance;
    // the database validates well-formed proof digests atomically at order creation.
    const attributionProof = typeof value.attributionProof === "string" &&
      /^[A-Za-z0-9_-]{43}$/u.test(value.attributionProof)
      ? value.attributionProof
      : null;

    const normalized = {
      name: value.name,
      email: typeof value.email === "string" ? value.email : null,
      phone: typeof value.phone === "string" ? value.phone : null,
      address: value.address,
      postalCode: typeof value.postalCode === "string" ? value.postalCode : null,
      notes: typeof value.notes === "string" ? value.notes : null,
      items,
      termsVersion: value.termsVersion,
      termsAccepted: value.termsAccepted,
      shareContactWithSeller: value.shareContactWithSeller
    };
    let encryptedContact;
    let requestDigest: string;
    try {
      requestDigest = createBuyerContactRequestDigest(normalized);
      encryptedContact = encryptBuyerContact({
        name: normalized.name,
        email: normalized.email,
        phone: normalized.phone,
        notes: normalized.notes,
        address: normalized.address,
        postalCode: normalized.postalCode
      });
    } catch {
      response.status(503).json({ error: "buyer_contact_encryption_unavailable" });
      return;
    }
    const attributionProofDigest = attributionProof
      ? createHash("sha256").update(attributionProof, "utf8").digest("hex")
      : "";
    const visitorKey = readAttributionVisitorKey(request);
    const attributionVisitorDigest = visitorKey
      ? createHash("sha256").update(visitorKey, "utf8").digest("hex")
      : "";
    void pool.query<{ result: { orderId: string; replayed: boolean } }>(
      `SELECT public.rinovyx_submit_storefront_order_intent_with_attribution(
        $1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12, $13, $14
      ) AS result`,
      [
        slug, encryptedContact.name, encryptedContact.email, encryptedContact.phone, encryptedContact.notes,
        encryptedContact.address, encryptedContact.postalCode, JSON.stringify(items),
        idempotencyKey, requestDigest, value.termsVersion,
        value.shareContactWithSeller, attributionProofDigest, attributionVisitorDigest
      ]
    ).then(async result => {
      const rawOutcome: unknown = result.rows[0]?.result;
      let outcome: unknown = rawOutcome;
      if (typeof rawOutcome === "string") {
        try { outcome = JSON.parse(rawOutcome) as unknown; } catch { outcome = null; }
      }
      if (!outcome || typeof outcome !== "object" ||
          typeof (outcome as Record<string, unknown>).orderId !== "string" ||
          typeof (outcome as Record<string, unknown>).replayed !== "boolean" ||
          !Number.isSafeInteger((outcome as Record<string, unknown>).productTotalMinorUnits) ||
          !Number.isSafeInteger((outcome as Record<string, unknown>).depositMinorUnits) ||
          !Number.isSafeInteger((outcome as Record<string, unknown>).sellerRemainingMinorUnits) ||
          typeof (outcome as Record<string, unknown>).currencyCode !== "string" ||
          !Number.isSafeInteger((outcome as Record<string, unknown>).currencyMinorUnitExponent) ||
          typeof (outcome as Record<string, unknown>).ratePolicyVersion !== "string" ||
          !Array.isArray((outcome as Record<string, unknown>).depositLines)) {
        if (process.env.NODE_ENV === "test") {
          console.error("RINOVYX order-intent returned an invalid database result", {
            rowCount: result.rowCount
          });
        }
        response.status(503).json({ error: "order_intent_unavailable" }); return;
      }
      const orderRecord = outcome as Record<string, unknown>;
      const depositLines = sanitizePublicDepositLines(orderRecord.depositLines);
      if (!depositLines || typeof orderRecord.orderId !== "string" ||
          typeof orderRecord.replayed !== "boolean" ||
          !Number.isSafeInteger(orderRecord.productTotalMinorUnits) ||
          !Number.isSafeInteger(orderRecord.depositMinorUnits) ||
          !Number.isSafeInteger(orderRecord.sellerRemainingMinorUnits) ||
          typeof orderRecord.currencyCode !== "string" || !/^[A-Z]{3}$/u.test(orderRecord.currencyCode) ||
          !Number.isSafeInteger(orderRecord.currencyMinorUnitExponent) ||
          (orderRecord.currencyMinorUnitExponent as number) < 0 ||
          (orderRecord.currencyMinorUnitExponent as number) > 3 ||
          typeof orderRecord.ratePolicyVersion !== "string") {
        response.status(503).json({ error: "order_intent_unavailable" }); return;
      }
      const deliveryConfirmationToken = createBuyerDeliveryConfirmationToken(
        orderRecord.orderId,
        idempotencyKey
      );
      const deliveryConfirmationTokenHash = createHash("sha256")
        .update(deliveryConfirmationToken, "utf8")
        .digest();
      const tokenIssueResult = await pool.query<{ readonly issued: boolean }>(
        `SELECT public.rinovyx_issue_buyer_delivery_confirmation(
          $1::uuid, $2::text, $3::bytea
        ) AS issued`,
        [orderRecord.orderId, idempotencyKey, deliveryConfirmationTokenHash]
      );
      if (tokenIssueResult.rows[0]?.issued !== true) {
        response.status(503).json({ error: "delivery_confirmation_credential_unavailable" });
        return;
      }
      response.status(orderRecord.replayed ? 200 : 201).json({
        orderId: orderRecord.orderId,
        status: "payment_not_enabled",
        depositPaymentRequiredThroughRinovyx: true,
        buyerPaysSellerDirectly: true,
        productTotalMinorUnits: orderRecord.productTotalMinorUnits,
        depositMinorUnits: orderRecord.depositMinorUnits,
        sellerRemainingMinorUnits: orderRecord.sellerRemainingMinorUnits,
        currencyCode: orderRecord.currencyCode,
        currencyMinorUnitExponent: orderRecord.currencyMinorUnitExponent,
        depositLines,
        deliveryConfirmationToken,
        replayed: orderRecord.replayed
      });
    }).catch(error => {
      const code = error && typeof error === "object" && "code" in error
        ? String((error as { code: unknown }).code) : "";
      if (process.env.NODE_ENV === "test") {
        const detail = error && typeof error === "object" ? error as Record<string, unknown> : {};
        const message = error instanceof Error ? error.message : String(error);
        console.error("RINOVYX order-intent database failure", {
          code, message, where: detail.where, schema: detail.schema,
          table: detail.table, routine: detail.routine
        });
      }
      if (code === "22023") response.status(400).json({ error: "invalid_order_intent" });
      else if (code === "23505") response.status(409).json({ error: "order_intent_idempotency_conflict" });
      else if (code === "23514") response.status(409).json({ error: "seller_deposit_terms_not_accepted" });
      else if (code === "42501") response.status(403).json({ error: "seller_social_referral_invalid_or_expired" });
      else if (code === "P0002") response.status(404).json({ error: "store_or_product_unavailable" });
      else if (code === "22003") response.status(422).json({ error: "order_intent_amount_out_of_range" });
      else response.status(503).json({ error: "order_intent_unavailable" });
    });
  });


  router.post(
    "/api/public/storefront/orders/receipt-evidence",
    receiptEvidenceRateLimit,
    raw({ type: ["image/jpeg", "image/png", "image/webp", "application/pdf"], limit: "5mb" }),
    (request: Request, response: Response): void => {
      response.setHeader("Cache-Control", "no-store");
      response.setHeader("Referrer-Policy", "no-referrer");
      response.setHeader("X-Content-Type-Options", "nosniff");
      const authorization = request.get("authorization") ?? "";
      const tokenMatch = /^Bearer ([a-f0-9]{64})$/u.exec(authorization);
      if (!tokenMatch) {
        response.status(400).json({ error: "invalid_buyer_receipt_token" });
        return;
      }
      const storage = receiptStorage;
      if (!storage) {
        response.status(503).json({ error: "private_receipt_storage_not_configured" });
        return;
      }
      const bytes = Buffer.isBuffer(request.body) ? request.body : null;
      const contentType = (request.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
      const detectedType = bytes ? detectReceiptContentType(bytes) : null;
      if (!bytes || bytes.length < 1 || bytes.length > 5 * 1024 * 1024 ||
          !contentType || detectedType !== contentType) {
        response.status(415).json({ error: "unsupported_or_invalid_receipt_file" });
        return;
      }

      const buyerToken = tokenMatch[1];
      if (!buyerToken) { response.status(400).json({ error: "invalid_buyer_receipt_token" }); return; }
      const tokenHash = createHash("sha256").update(buyerToken, "utf8").digest();
      void (async () => {
        const statusResult = await pool.query<{ order_status: Record<string, unknown> | null }>(
          "SELECT public.rinovyx_get_public_order_status($1::bytea) AS order_status",
          [tokenHash]
        );
        const order = statusResult.rows[0]?.order_status ?? null;
        if (!order) {
          response.status(404).json({ error: "public_order_not_found" });
          return;
        }
        if (order.status !== "confirmed" && order.status !== "fulfilled") {
          response.status(409).json({ error: "order_not_ready_for_receipt_evidence" });
          return;
        }
        const orderId = order.orderId;
        if (typeof orderId !== "string" ||
            !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(orderId)) {
          response.status(404).json({ error: "public_order_not_found" });
          return;
        }

        const objectKey = `buyer-receipts/${orderId}/${randomUUID()}`;
        const digest = createHash("sha256").update(bytes).digest();
        const digestHex = digest.toString("hex");
        const uploadBody = new ArrayBuffer(bytes.length);
        new Uint8Array(uploadBody).set(bytes);
        const cleanup = async (): Promise<void> => {
          try {
            const deletion = storage.createDeleteUrl(objectKey, 60);
            await fetcher(deletion.url, { method: "DELETE", signal: AbortSignal.timeout(15000) });
          } catch { /* Private orphan cleanup is best-effort; no evidence row is created. */ }
        };

        try {
          const upload = storage.createUploadUrl(objectKey, 300);
          const uploaded = await fetcher(upload.url, {
            method: "PUT",
            headers: { "content-type": contentType, "x-amz-meta-sha256": digestHex },
            body: uploadBody,
            signal: AbortSignal.timeout(15000)
          });
          if (!uploaded.ok) throw new Error("Private object upload failed.");

          const head = storage.createHeadUrl(objectKey, 60);
          const verified = await fetcher(head.url, {
            method: "HEAD",
            signal: AbortSignal.timeout(15000)
          });
          const storedLength = Number(verified.headers.get("content-length"));
          const storedType = (verified.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
          const storedDigest = verified.headers.get("x-amz-meta-sha256");
          if (!verified.ok || storedLength !== bytes.length || storedType !== contentType || storedDigest !== digestHex) {
            await cleanup();
            response.status(502).json({ error: "private_receipt_object_verification_failed" });
            return;
          }

          const recorded = await pool.query<{ evidence_id: string }>(
            "SELECT public.rinovyx_record_buyer_receipt_evidence($1::bytea, $2, $3, $4::bigint, $5::bytea)::text AS evidence_id",
            [tokenHash, objectKey, contentType, bytes.length, digest]
          );
          const evidenceId = recorded.rows[0]?.evidence_id;
          if (typeof evidenceId !== "string") throw new Error("Receipt evidence record was not created.");
          response.status(202).json({ evidenceId, status: "submitted_unverified" });
        } catch {
          await cleanup();
          response.status(503).json({ error: "private_receipt_submission_unavailable" });
        }
      })().catch(() => {
        response.status(503).json({ error: "private_receipt_submission_unavailable" });
      });
    }
  );

  const receiptEvidenceReadRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_request, response) => response.status(429).json({ error: "receipt_evidence_rate_limited" })
  });

  router.get(
    "/api/public/storefront/orders/receipt-evidence/:evidenceId",
    receiptEvidenceReadRateLimit,
    (request: Request, response: Response): void => {
      response.setHeader("Cache-Control", "no-store");
      response.setHeader("Referrer-Policy", "no-referrer");
      response.setHeader("X-Content-Type-Options", "nosniff");
      const authorization = request.get("authorization") ?? "";
      const tokenMatch = /^Bearer ([a-f0-9]{64})$/u.exec(authorization);
      const evidenceId = request.params.evidenceId;
      if (!tokenMatch || typeof evidenceId !== "string" ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(evidenceId)) {
        response.status(400).json({ error: "invalid_buyer_receipt_evidence_request" });
        return;
      }
      if (!receiptStorage) {
        response.status(503).json({ error: "private_receipt_storage_not_configured" });
        return;
      }
      const tokenHash = createHash("sha256").update(tokenMatch[1]!, "utf8").digest();
      void pool.query<{ evidence: Record<string, unknown> | null }>(
        "SELECT public.rinovyx_get_buyer_receipt_evidence($1::bytea, $2::uuid) AS evidence",
        [tokenHash, evidenceId]
      ).then(result => {
        const evidence = result.rows[0]?.evidence ?? null;
        if (!evidence || typeof evidence.objectKey !== "string" ||
            evidence.evidenceId !== evidenceId || typeof evidence.status !== "string" ||
            typeof evidence.contentType !== "string" || typeof evidence.byteSize !== "number" ||
            typeof evidence.submittedAt !== "string" || !Array.isArray(evidence.history)) {
          response.status(404).json({ error: "buyer_receipt_evidence_not_found" });
          return;
        }
        const download = receiptStorage.createDownloadUrl(evidence.objectKey, 60);
        const { objectKey: _privateObjectKey, ...publicEvidence } = evidence;
        response.status(200).json({
          evidence: publicEvidence,
          downloadUrl: download.url,
          downloadExpiresAt: download.expiresAt
        });
      }).catch(() => response.status(503).json({ error: "buyer_receipt_evidence_unavailable" }));
    }
  );

  router.post("/api/public/storefront/orders/platform-deposit-instructions", platformDepositInstructionsRateLimit, (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("X-Content-Type-Options", "nosniff");
    if (process.env.RINOVYX_REAL_MONEY_ENABLED !== "true") {
      response.status(503).json({ error: "platform_deposit_collection_disabled" });
      return;
    }
    const body: unknown = request.body;
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).length !== 1 ||
        typeof (body as Record<string, unknown>).token !== "string" ||
        !/^[a-f0-9]{64}$/u.test((body as Record<string, unknown>).token as string)) {
      response.status(400).json({ error: "invalid_platform_deposit_instructions_token" });
      return;
    }

    const token = (body as Record<string, unknown>).token as string;
    const tokenHash = createHash("sha256").update(token, "utf8").digest();
    void pool.query<{ instructions: Record<string, unknown> | string | null }>(
      "SELECT public.rinovyx_get_buyer_platform_deposit_instructions($1::bytea) AS instructions",
      [tokenHash]
    ).then(result => {
      const rawInstructions: unknown = result.rows[0]?.instructions ?? null;
      let instructions: unknown = rawInstructions;
      if (typeof rawInstructions === "string") {
        try { instructions = JSON.parse(rawInstructions) as unknown; } catch { instructions = null; }
      }
      if (!instructions || typeof instructions !== "object" || Array.isArray(instructions)) {
        response.status(503).json({ error: "platform_deposit_instructions_unavailable" });
        return;
      }
      const value = instructions as Record<string, unknown>;
      if (value.status === "credential_unavailable") {
        response.status(404).json({ error: "buyer_order_credential_unavailable" });
        return;
      }
      if (value.status === "order_already_completed") {
        response.status(409).json({ error: "buyer_order_already_completed" });
        return;
      }
      if (value.status === "deposit_declaration_already_submitted") {
        response.status(409).json({ error: "deposit_declaration_already_submitted" });
        return;
      }
      if (value.status === "deposit_already_verified") {
        response.status(409).json({ error: "deposit_already_verified" });
        return;
      }
      if (value.status !== "available" ||
          typeof value.amountMinorUnits !== "string" ||
          !/^[1-9][0-9]{0,17}$/u.test(value.amountMinorUnits) ||
          typeof value.currencyCode !== "string" ||
          !/^[A-Z]{3}$/u.test(value.currencyCode)) {
        response.status(503).json({ error: "platform_deposit_instructions_unavailable" });
        return;
      }

      const destinationAccountRef = process.env.RINOVYX_DEPOSIT_DESTINATION_ACCOUNT_REF?.trim();
      const accountHolderName = process.env.RINOVYX_DEPOSIT_ACCOUNT_HOLDER_NAME?.trim().normalize("NFC");
      const rawCardNumber = process.env.RINOVYX_DEPOSIT_CARD_NUMBER?.trim() ?? "";
      const rawIban = process.env.RINOVYX_DEPOSIT_IBAN?.trim() ?? "";
      if (!destinationAccountRef || !/^[A-Za-z0-9._:-]{3,64}$/u.test(destinationAccountRef) ||
          !accountHolderName || accountHolderName.length < 2 || accountHolderName.length > 160 ||
          /[\u0000-\u001f\u007f-\u009f]/u.test(accountHolderName) ||
          (!rawCardNumber && !rawIban)) {
        response.status(503).json({ error: "platform_deposit_destination_not_configured" });
        return;
      }

      let cardNumber: string | null = null;
      let iban: string | null = null;
      try {
        if (rawCardNumber) {
          cardNumber = normalizeIranianBankIdentifier(rawCardNumber);
          if (!isValidIranianCardNumber(cardNumber)) throw new TypeError("Invalid platform card configuration.");
        }
        if (rawIban) {
          iban = normalizeIranianBankIdentifier(rawIban);
          if (!isValidIranianIban(iban)) throw new TypeError("Invalid platform IBAN configuration.");
        }
      } catch {
        response.status(503).json({ error: "platform_deposit_destination_not_configured" });
        return;
      }

      response.status(200).json({
        instructions: {
          accountHolderName,
          ...(cardNumber ? { cardNumber } : {}),
          ...(iban ? { iban } : {}),
          amountMinorUnits: value.amountMinorUnits,
          currencyCode: value.currencyCode,
          verificationMode: "manual_admin_review"
        }
      });
    }).catch(error => {
      const code = error && typeof error === "object" && "code" in error
        ? String((error as { code: unknown }).code) : "";
      if (code === "22023") response.status(400).json({ error: "invalid_platform_deposit_instructions_token" });
      else response.status(503).json({ error: "platform_deposit_instructions_unavailable" });
    });
  });

  router.post("/api/public/storefront/orders/deposit-payment-declaration", depositDeclarationRateLimit, (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("X-Content-Type-Options", "nosniff");
    if (process.env.RINOVYX_REAL_MONEY_ENABLED !== "true") {
      response.status(503).json({ error: "platform_deposit_collection_disabled" });
      return;
    }
    const body: unknown = request.body;
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).some(key => !["token", "idempotencyKey", "transferReference"].includes(key))) {
      response.status(400).json({ error: "invalid_deposit_payment_declaration" }); return;
    }
    const value = body as Record<string, unknown>;
    if (typeof value.token !== "string" || !/^[a-f0-9]{64}$/u.test(value.token) ||
        typeof value.idempotencyKey !== "string" ||
        !/^[A-Za-z0-9._:-]{16,96}$/u.test(value.idempotencyKey) ||
        typeof value.transferReference !== "string" ||
        !/^[A-Za-z0-9._:-]{4,96}$/u.test(value.transferReference)) {
      response.status(400).json({ error: "invalid_deposit_payment_declaration" }); return;
    }

    const destinationAccountRef = process.env.RINOVYX_DEPOSIT_DESTINATION_ACCOUNT_REF;
    if (typeof destinationAccountRef !== "string" ||
        !/^[A-Za-z0-9._:-]{3,64}$/u.test(destinationAccountRef)) {
      response.status(503).json({ error: "deposit_destination_not_configured" }); return;
    }

    const tokenHash = createHash("sha256").update(value.token, "utf8").digest();
    void pool.query<{ result: Record<string, unknown> | string | null }>(
      `SELECT public.rinovyx_submit_buyer_deposit_payment_declaration(
        $1::bytea, $2::text, $3::text, $4::text
      ) AS result`,
      [tokenHash, value.idempotencyKey, destinationAccountRef, value.transferReference]
    ).then(result => {
      const rawOutcome: unknown = result.rows[0]?.result;
      let outcome: unknown = rawOutcome;
      if (typeof rawOutcome === "string") {
        try { outcome = JSON.parse(rawOutcome) as unknown; } catch { outcome = null; }
      }
      if (!outcome || typeof outcome !== "object" ||
          typeof (outcome as Record<string, unknown>).status !== "string") {
        response.status(503).json({ error: "deposit_payment_declaration_unavailable" }); return;
      }
      const declaration = outcome as Record<string, unknown>;
      if (declaration.status === "credential_unavailable") {
        response.status(404).json({ error: "buyer_order_credential_unavailable" }); return;
      }
      if (declaration.status === "order_already_completed") {
        response.status(409).json({ error: "buyer_order_already_completed" }); return;
      }
      if (declaration.status === "deposit_already_verified") {
        response.status(409).json({ error: "deposit_already_verified" }); return;
      }
      if (declaration.status === "payment_declaration_not_available") {
        response.status(409).json({ error: "deposit_payment_declaration_not_available" }); return;
      }
      if ((declaration.status !== "submitted" && declaration.status !== "replayed") ||
          typeof declaration.declarationId !== "string" ||
          !Number.isSafeInteger(declaration.amountMinorUnits)) {
        response.status(503).json({ error: "deposit_payment_declaration_unavailable" }); return;
      }
      response.status(declaration.status === "replayed" ? 200 : 202).json({
        status: declaration.status,
        declarationId: declaration.declarationId,
        amountMinorUnits: declaration.amountMinorUnits,
        bankVerificationStatus: "pending"
      });
    }).catch(error => {
      const code = error && typeof error === "object" && "code" in error
        ? String((error as { code: unknown }).code) : "";
      if (code === "22023") response.status(400).json({ error: "invalid_deposit_payment_declaration" });
      else if (code === "23505") response.status(409).json({ error: "deposit_payment_declaration_conflict" });
      else if (code === "42501") response.status(403).json({ error: "buyer_order_credential_denied" });
      else response.status(503).json({ error: "deposit_payment_declaration_unavailable" });
    });
  });

  router.post("/api/public/storefront/orders/payment-instructions", buyerPaymentInstructionsRateLimit, (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("X-Content-Type-Options", "nosniff");
    const body: unknown = request.body;
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).length !== 1 ||
        typeof (body as Record<string, unknown>).token !== "string" ||
        !/^[a-f0-9]{64}$/u.test((body as Record<string, unknown>).token as string)) {
      response.status(400).json({ error: "invalid_buyer_payment_instructions_token" });
      return;
    }
    const tokenHash = createHash("sha256")
      .update((body as Record<string, unknown>).token as string, "utf8")
      .digest();
    void pool.query<{ instructions: Record<string, unknown> | string | null }>(
      "SELECT public.rinovyx_get_buyer_seller_receiving_instructions($1::bytea) AS instructions",
      [tokenHash]
    ).then(result => {
      const rawInstructions: unknown = result.rows[0]?.instructions ?? null;
      let instructions: unknown = rawInstructions;
      if (typeof rawInstructions === "string") {
        try { instructions = JSON.parse(rawInstructions) as unknown; } catch { instructions = null; }
      }
      if (!instructions || typeof instructions !== "object" || Array.isArray(instructions)) {
        response.status(404).json({ error: "buyer_payment_instructions_unavailable" });
        return;
      }
      const value = instructions as Record<string, unknown>;
      if (value.status === "not_available") {
        response.status(409).json({ error: "seller_payment_instructions_not_available" });
        return;
      }
      if (value.status !== "available" ||
          !["cash_on_handoff", "card_to_card", "iban_transfer"].includes(String(value.method))) {
        response.status(503).json({ error: "buyer_payment_instructions_unavailable" });
        return;
      }
      if (value.method === "cash_on_handoff") {
        response.status(200).json({ instructions: { method: "cash_on_handoff" } });
        return;
      }
      if (typeof value.accountHolderNameCiphertext !== "string") {
        response.status(503).json({ error: "buyer_payment_instructions_unavailable" });
        return;
      }
      const accountHolderName = decryptSellerBankField(value.accountHolderNameCiphertext, "accountHolderName");
      if (accountHolderName.length < 2 || accountHolderName.length > 160 ||
          /[\u0000-\u001f\u007f-\u009f]/u.test(accountHolderName)) {
        response.status(503).json({ error: "buyer_payment_instructions_unavailable" });
        return;
      }
      if (value.method === "card_to_card") {
        if (typeof value.cardNumberCiphertext !== "string" ||
            typeof value.cardLastFour !== "string" || !/^[0-9]{4}$/u.test(value.cardLastFour)) {
          response.status(503).json({ error: "buyer_payment_instructions_unavailable" });
          return;
        }
        const cardNumber = decryptSellerBankField(value.cardNumberCiphertext, "cardNumber");
        if (!isValidIranianCardNumber(cardNumber) || !cardNumber.endsWith(value.cardLastFour)) {
          response.status(503).json({ error: "buyer_payment_instructions_unavailable" });
          return;
        }
        response.status(200).json({
          instructions: { method: "card_to_card", accountHolderName, cardNumber, cardLastFour: value.cardLastFour }
        });
        return;
      }
      if (typeof value.ibanCiphertext !== "string" ||
          typeof value.ibanLastFour !== "string" || !/^[0-9]{4}$/u.test(value.ibanLastFour)) {
        response.status(503).json({ error: "buyer_payment_instructions_unavailable" });
        return;
      }
      const iban = decryptSellerBankField(value.ibanCiphertext, "iban");
      if (!isValidIranianIban(iban) || !iban.endsWith(value.ibanLastFour)) {
        response.status(503).json({ error: "buyer_payment_instructions_unavailable" });
        return;
      }
      response.status(200).json({
        instructions: { method: "iban_transfer", accountHolderName, iban, ibanLastFour: value.ibanLastFour }
      });
    }).catch(error => {
      if (error instanceof SellerBankDetailsEncryptionConfigurationError) {
        response.status(503).json({ error: "buyer_payment_instructions_encryption_unavailable" });
      } else {
        response.status(503).json({ error: "buyer_payment_instructions_unavailable" });
      }
    });
  });

  // V1 buyer status is a narrow order-bound view; the legacy status route stays retired.
  router.post("/api/public/storefront/orders/current-status", orderStatusRateLimit, (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Referrer-Policy", "no-referrer");
    const body: unknown = request.body;
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).length !== 1 ||
        typeof (body as Record<string, unknown>).token !== "string" ||
        !/^[a-f0-9]{64}$/u.test((body as Record<string, unknown>).token as string)) {
      response.status(400).json({ error: "invalid_order_status_token" });
      return;
    }
    const tokenHash = createHash("sha256")
      .update((body as Record<string, unknown>).token as string, "utf8")
      .digest();
    void pool.query<{ order_status: Record<string, unknown> | null }>(
      "SELECT public.rinovyx_get_public_order_status($1::bytea) AS order_status",
      [tokenHash]
    ).then(async result => {
      const orderStatus = result.rows[0]?.order_status ?? null;
      if (!orderStatus) {
        response.status(404).json({ error: "public_order_not_found" });
        return;
      }
      const publicOrderStatus = Object.fromEntries(Object.entries(orderStatus).filter(([key]) => key !== "sellerDeliveryDueAt" && key !== "deadlineExtension"));
      const reviewEligibility = await pool.query<{ eligible: boolean }>(
        "SELECT public.rinovyx_get_public_order_review_eligibility($1::bytea) AS eligible",
        [tokenHash]
      );
      response.status(200).json({
        order: publicOrderStatus,
        reviewEligible: reviewEligibility.rows[0]?.eligible === true
      });
    }).catch(() => response.status(503).json({ error: "public_order_status_unavailable" }));
  });

  router.post("/api/public/storefront/orders/seller-contact", orderStatusRateLimit, (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Referrer-Policy", "no-referrer");
    const body: unknown = request.body;
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).length !== 1 ||
        typeof (body as Record<string, unknown>).token !== "string" ||
        !/^[a-f0-9]{64}$/u.test((body as Record<string, unknown>).token as string)) {
      response.status(400).json({ error: "invalid_seller_contact_token" });
      return;
    }
    const tokenHash = createHash("sha256")
      .update((body as Record<string, unknown>).token as string, "utf8")
      .digest();
    void pool.query<{ contact: Record<string, unknown> | null }>(
      "SELECT public.rinovyx_get_buyer_seller_contact($1::bytea) AS contact",
      [tokenHash]
    ).then(result => {
      const value = result.rows[0]?.contact ?? null;
      if (!value) {
        response.status(409).json({ error: "seller_contact_not_available_until_deposit_verified" });
        return;
      }
      let deliveryAddress: string | null;
      try {
        const ciphertext = typeof value.deliveryAddressCiphertext === "string"
          ? value.deliveryAddressCiphertext : null;
        deliveryAddress = decryptBuyerContactField(ciphertext, "sellerDeliveryAddress");
      } catch {
        response.status(503).json({ error: "seller_contact_decryption_unavailable" });
        return;
      }
      response.status(200).json({
        contact: {
          city: typeof value.city === "string" ? value.city : null,
          phone: typeof value.phone === "string" ? value.phone : null,
          email: typeof value.email === "string" ? value.email : null,
          websiteUrl: typeof value.websiteUrl === "string" ? value.websiteUrl : null,
          deliveryAddress
        }
      });
    }).catch(() => response.status(503).json({ error: "seller_contact_unavailable" }));
  });

  router.post("/api/public/storefront/orders/delivery-response", receiptConfirmationRateLimit, (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    const body: unknown = request.body;
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).some(key => !["token", "action", "idempotencyKey"].includes(key))) {
      response.status(400).json({ error: "invalid_delivery_response" }); return;
    }
    const value = body as Record<string, unknown>;
    if (typeof value.token !== "string" || !/^[a-f0-9]{64}$/u.test(value.token) ||
        (value.action !== "confirm_receipt" && value.action !== "object_delivery") ||
        typeof value.idempotencyKey !== "string" ||
        !/^[A-Za-z0-9._:-]{16,96}$/u.test(value.idempotencyKey)) {
      response.status(400).json({ error: "invalid_delivery_response" }); return;
    }
    const tokenHash = createHash("sha256").update(value.token, "utf8").digest();
    void pool.query<{ result: { status?: string; replayed?: boolean } }>(
      "SELECT public.rinovyx_submit_buyer_delivery_response($1::bytea, $2::text, $3::text) AS result",
      [tokenHash, value.action, value.idempotencyKey]
    ).then(result => {
      const outcome = result.rows[0]?.result;
      if (!outcome) { response.status(503).json({ error: "delivery_response_unavailable" }); return; }
      if (outcome.status === "credential_unavailable") response.status(404).json({ error: "delivery_credential_unavailable" });
      else if (outcome.status === "delivery_notice_not_recorded") response.status(409).json({ error: "delivery_notice_not_recorded" });
      else if (outcome.status === "response_not_available") response.status(409).json({ error: "delivery_response_not_available" });
      else response.status(200).json(outcome);
    }).catch(() => response.status(503).json({ error: "delivery_response_unavailable" }));
  });

  router.post("/api/public/storefront/orders/confirm-receipt", receiptConfirmationRateLimit, (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    const body: unknown = request.body;
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        typeof (body as Record<string, unknown>).token !== "string" ||
        !/^[a-f0-9]{64}$/u.test((body as Record<string, unknown>).token as string)) {
      response.status(400).json({ error: "invalid_receipt_confirmation_token" });
      return;
    }
    const tokenHash = createHash("sha256")
      .update((body as Record<string, unknown>).token as string, "utf8")
      .digest();
    void pool.query<{ order_id: string | null }>(
      "SELECT public.rinovyx_confirm_public_order_receipt($1::bytea)::text AS order_id",
      [tokenHash]
    ).then(result => {
      const orderId = result.rows[0]?.order_id;
      if (!orderId) {
        response.status(404).json({ error: "receipt_confirmation_unavailable" });
        return;
      }
      response.status(200).json({ orderId, status: "buyer_receipt_confirmed" });
    }).catch(() => response.status(409).json({ error: "receipt_confirmation_not_ready" }));
  });

  // Public storefront host configuration is deliberately limited to the configured
  // base domain; clients never guess production domains or trust forwarded hosts.
  router.get("/api/public/marketplace/config", (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    const baseDomain = process.env.RINOVYX_BASE_DOMAIN?.toLowerCase();
    if (!isValidPublicBaseDomain(baseDomain) || !isRinovyxBaseHost(request, baseDomain)) {
      response.status(404).json({ error: "marketplace_config_not_found" });
      return;
    }
    response.status(200).json({ baseDomain });
  });

  // Cross-store public catalogue. This endpoint exposes only fields returned by the
  // narrowly-scoped database function; it never accepts a tenant identifier.
  router.get("/api/public/marketplace/catalogue", (request: Request, response: Response, next): void => {
    // Do not let untrusted Host requests consume the public catalogue budget.
    if (!isRinovyxBaseHost(request, process.env.RINOVYX_BASE_DOMAIN)) {
      response.setHeader("Cache-Control", "no-store");
      response.setHeader("X-Content-Type-Options", "nosniff");
      response.status(404).json({ error: "marketplace_catalogue_not_found" });
      return;
    }
    marketplaceCatalogueRateLimit(request, response, next);
  }, (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    if (!isRinovyxBaseHost(request, process.env.RINOVYX_BASE_DOMAIN)) {
      response.status(404).json({ error: "marketplace_catalogue_not_found" });
      return;
    }
    const rawSearch = request.query.q;
    const rawCategory = request.query.category;
    const rawLimit = request.query.limit;
    const rawOffset = request.query.offset;
    const validScalarQuery = (value: unknown): value is string | undefined =>
      value === undefined || typeof value === "string";
    if (!validScalarQuery(rawSearch) || !validScalarQuery(rawCategory) ||
        !validScalarQuery(rawLimit) || !validScalarQuery(rawOffset)) {
      response.status(400).json({ error: "invalid_marketplace_catalogue_query" });
      return;
    }
    const search = rawSearch?.trim() ?? "";
    const category = rawCategory?.trim() ?? "";
    const limit = rawLimit === undefined ? 24 :
      (/^[0-9]{1,3}$/u.test(rawLimit) ? Number(rawLimit) : Number.NaN);
    const offset = rawOffset === undefined ? 0 :
      (/^[0-9]{1,7}$/u.test(rawOffset) ? Number(rawOffset) : Number.NaN);
    if (search.length > 100 || category.length > 64 ||
        !Number.isInteger(limit) || limit < 1 || limit > 48 ||
        !Number.isSafeInteger(offset) || offset < 0 || offset > 1000000) {
      response.status(400).json({ error: "invalid_marketplace_catalogue_query" });
      return;
    }
    void pool.query<{ catalogue: Record<string, unknown> | null }>(
      "SELECT public.rinovyx_get_public_marketplace_catalogue($1, $2, $3, $4) AS catalogue",
      [search || null, category || null, limit, offset]
    ).then(result => {
      response.status(200).json(result.rows[0]?.catalogue ?? { items: [], total: 0, limit, offset });
    }).catch(() => response.status(503).json({ error: "marketplace_catalogue_unavailable" }));
  });

  return router;
}
