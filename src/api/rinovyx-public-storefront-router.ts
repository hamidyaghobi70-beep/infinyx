import { raw, Router, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { createPrivateObjectStorage, readPrivateObjectStorageConfig } from "../storage/private-object-storage.js";
import type { Pool } from "pg";
import { resolveRinovyxStorefrontSlug } from "../core/rinovyx-storefront-host.js";
import { createBuyerContactRequestDigest, createBuyerDeliveryConfirmationToken, encryptBuyerContact } from "../security/rinovyx-buyer-contact-encryption.js";


const PUBLIC_STORE_SLUG = /^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$/u;
const GROWTH_LINK_CODE = /^[A-F0-9]{16,24}$/u;

function isRinovyxBaseHost(request: Request, configuredDomain: string | undefined): boolean {
  if (typeof configuredDomain !== "string" || configuredDomain.length < 1) return false;
  const host = request.get("host");
  if (typeof host !== "string") return false;
  return host.toLowerCase().split(":")[0] === configuredDomain.toLowerCase();
}

interface PublicStorefrontRow {
  readonly storefront: Record<string, unknown> | null;
}

type PrivateReceiptStorage = ReturnType<typeof createPrivateObjectStorage>;
interface PublicStorefrontRouterOptions {
  readonly receiptStorage?: PrivateReceiptStorage | null;
  readonly productImageStorage?: PrivateReceiptStorage | null;
  readonly fetcher?: typeof fetch;
}

function detectReceiptContentType(bytes: Buffer): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (bytes.length >= 5 && bytes.toString("ascii", 0, 5) === "%PDF-") return "application/pdf";
  return null;
}
async function readBoundedPrivateProductImageResponse(objectResponse: Awaited<ReturnType<typeof fetch>>, expectedBytes: number): Promise<Buffer> {
  if (!Number.isSafeInteger(expectedBytes) || expectedBytes < 1 || expectedBytes > 5 * 1024 * 1024) throw new Error("Private product image size is outside the permitted range.");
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
      if (totalBytes > expectedBytes || totalBytes > 5 * 1024 * 1024) {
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
  // Token-protected public endpoints get tighter per-IP budgets than the
  // general API ceiling. A shared store is required when running multiple
  // application instances; the in-memory limiter is for the single-instance
  // private pilot and fails closed at the route boundary.
  const orderStatusRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_request, response) => response.status(429).json({ error: "order_status_rate_limited" })
  });
  const receiptConfirmationRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_request, response) => response.status(429).json({ error: "receipt_confirmation_rate_limited" })
  });
  const orderIntentRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_request, response) => response.status(429).json({ error: "order_intent_rate_limited" })
  });
  const publicProductImageRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 120,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_request, response) => response.status(429).json({ error: "product_image_rate_limited" })
  });

  const attributionProofRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_request, response) => response.status(429).json({ error: "attribution_proof_rate_limited" })
  });
  const receiptEvidenceRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false,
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
  router.use("/api/public/storefront/orders/receipt-evidence", rejectLegacyBuyerReceiptFlow);
  router.use("/api/public/storefront/orders/confirm-receipt", rejectLegacyBuyerReceiptFlow);
  router.use("/api/public/storefront/orders/status", rejectLegacyBuyerTokenFlow);


  const escapeHtml = (value: unknown): string => String(value ?? "").replace(/[&<>"']/gu, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]!);

  const renderStorefront = (storefront: Record<string, unknown>): string => {
    const products = Array.isArray(storefront.products) ? storefront.products as Record<string, unknown>[] : [];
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
      const image = productId
        ? `<img class="product-image" src="/api/public/storefront/products/${productId}/image" alt="${escapeHtml(product.name)}" loading="lazy" decoding="async">`
        : "";
      return `<article class="product" id="product-${escapeHtml(product.productId)}">${image}<h2>${escapeHtml(product.name)}</h2><p>${escapeHtml(product.description)}</p><strong>${price}</strong><label class="pick"><input class="order-product" type="checkbox" value="${escapeHtml(product.productId)}"> انتخاب برای درخواست</label><label>تعداد<input class="order-quantity" type="number" min="1" max="9999" value="1" inputmode="numeric"></label></article>`;
    }).join("");
    const description = escapeHtml(storefront.businessDescription);
    const storeName = escapeHtml(storefront.name);
    return `<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="index,follow"><title>${storeName} | فروشگاه RINOVYX</title><style>*{box-sizing:border-box}body{margin:0;background:#f7f5fc;color:#17152b;font-family:Tahoma,Arial,sans-serif}.hero{background:#32105f;color:white;padding:38px 20px;text-align:center}.hero h1{margin:0 0 12px;font-size:30px}.hero p{margin:0;line-height:1.9;color:#eee5ff}.wrap{max-width:980px;margin:28px auto;padding:0 16px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px}.product,.checkout{background:white;border:1px solid #e7e0f2;border-radius:16px;padding:18px;box-shadow:0 8px 26px #2410440d}.product h2{font-size:18px}.product-image{display:block;width:100%;max-height:300px;aspect-ratio:4/3;object-fit:contain;border-radius:12px;margin-bottom:12px;background:#f7f5fc}.product-image[hidden]{display:none}.product p{min-height:42px;color:#625b70;line-height:1.7}.product strong{display:block;margin:14px 0;color:#32105f}.product button,form button{border:0;border-radius:10px;padding:12px 16px;background:#32105f;color:white;font-weight:bold;cursor:pointer}.pick{display:flex;align-items:center;gap:8px;margin-top:12px}.pick input,input[type=checkbox]{width:auto}.reviews,.review-submit{margin-top:24px;background:white;border:1px solid #e7e0f2;border-radius:16px;padding:18px}.review-card{padding:14px 0;border-bottom:1px solid #eee8f5}.review-card:last-child{border-bottom:0}.review-meta{color:#625b70;font-size:13px}.review-score{line-height:1.9;color:#32105f}.review-response{margin:10px 0 0;padding:10px;border-right:3px solid #8a63b8;background:#f7f3fc}.checkout{margin-top:24px}.checkout h2{margin-top:0}label{display:block;margin:12px 0 6px}input,textarea{width:100%;padding:12px;border:1px solid #d8cde7;border-radius:9px;font:inherit}#message{margin-top:14px;line-height:1.8}.empty{color:#777}.privacy{max-width:980px;margin:18px auto;padding:16px;border:1px solid #d8cde7;border-radius:14px;background:#fff;line-height:1.8}.privacy button{margin:8px 8px 0 0;padding:9px 14px;border:0;border-radius:8px;background:#32105f;color:#fff;cursor:pointer}.privacy button.secondary{background:#e9e3f2;color:#32105f}.privacy-settings{display:block;margin:14px auto;padding:8px 12px;border:1px solid #d8cde7;border-radius:8px;background:#fff;color:#32105f;cursor:pointer}</style><header class="hero"><h1>${storeName}</h1><p>${description}</p></header><aside class="privacy" id="privacy-consent" hidden role="dialog" aria-label="تنظیمات حریم خصوصی"><strong>تنظیمات حریم خصوصی</strong><p>برای اندازه‌گیری آمار بازدید و شناخت مسیر ورود مشتری، می‌توانیم یک شناسه مستعار روی همین مرورگر نگه داریم. بدون رضایت شما هیچ رویداد تحلیلی ثبت نمی‌شود.</p><button id="privacy-accept" type="button">موافقت با تحلیل بازدید</button><button id="privacy-reject" class="secondary" type="button">عدم موافقت</button></aside><main class="wrap"><section class="grid">${cards || '<p class="empty">فعلاً محصول فعالی در این فروشگاه ثبت نشده است.</p>'}</section><section class="checkout" id="review-submit"><h2>تأیید تحویل و ثبت نظر</h2><p>پس از دریافت فیزیکی کالا و پرداخت مستقیم به فروشنده، کد محرمانه را وارد کنید و تأیید کنید که هر دو کار انجام شده‌اند. این تأیید، تأیید بانکی نیست؛ فقط اعلام خریدار درباره تحویل و پرداخت در زمان تحویل است. کد را پیش از تحویل در اختیار فروشنده قرار ندهید.</p><form id="verified-review-form"><label>کد محرمانه تأیید تحویل<input name="deliveryToken" type="password" inputmode="text" autocomplete="off" minlength="64" maxlength="64" pattern="[a-f0-9]{64}" required></label><label>کیفیت محصول<select name="productQuality" required><option value="">انتخاب امتیاز</option><option value="5">۵ - عالی</option><option value="4">۴ - خوب</option><option value="3">۳ - متوسط</option><option value="2">۲ - ضعیف</option><option value="1">۱ - بسیار ضعیف</option></select></label><label>تطابق با توضیحات و تصاویر<select name="listingAccuracy" required><option value="">انتخاب امتیاز</option><option value="5">۵ - کاملاً مطابق</option><option value="4">۴ - عمدتاً مطابق</option><option value="3">۳ - تاحدی مطابق</option><option value="2">۲ - کم‌تطابق</option><option value="1">۱ - نامطابق</option></select></label><label>خوش‌قولی و زمان تحویل<select name="deliveryPunctuality" required><option value="">انتخاب امتیاز</option><option value="5">۵ - به‌موقع</option><option value="4">۴ - کمی تأخیر</option><option value="3">۳ - تأخیر قابل‌توجه</option><option value="2">۲ - تأخیر زیاد</option><option value="1">۱ - بسیار بدقول</option></select></label><label>پاسخ‌گویی و رفتار فروشنده<select name="sellerCommunication" required><option value="">انتخاب امتیاز</option><option value="5">۵ - عالی</option><option value="4">۴ - خوب</option><option value="3">۳ - متوسط</option><option value="2">۲ - ضعیف</option><option value="1">۱ - بسیار ضعیف</option></select></label><label>توضیح تجربه خرید (اختیاری)<textarea name="comment" maxlength="2000" rows="4"></textarea></label><label class="payment-attestation"><input type="checkbox" name="buyerConfirmsPaymentToSeller" required> تأیید می‌کنم کالا را دریافت کرده‌ام و مبلغ را هنگام تحویل، مستقیم به فروشنده پرداخت کرده‌ام.</label><button type="submit">تأیید دریافت و ارسال نظر</button><p id="review-submit-message" role="status" aria-live="polite"></p></form></section><section class="reviews" id="store-reviews" aria-labelledby="reviews-title"><h2 id="reviews-title">نظر خریداران</h2><p id="reviews-summary" aria-live="polite">در حال دریافت نظرات...</p><div id="reviews-list"></div><button id="reviews-more" type="button" hidden>نمایش نظرات بیشتر</button></section><section class="checkout"><h2>ثبت درخواست خرید مستقیم از فروشنده</h2><p>این فرم فقط درخواست شما را برای فروشنده ثبت می‌کند؛ پرداختی انجام نمی‌شود و RINOVYX هیچ وجهی دریافت یا پردازش نمی‌کند. پس از بررسی درخواست، فروشنده برای هماهنگی خرید با شما ارتباط می‌گیرد. مبلغ کالا را فقط هنگام تحویل فیزیکی، مستقیماً به فروشنده می‌پردازید.</p><p>با انتخاب گزینه مربوط، اجازه می‌دهید نام، شماره تماس و نشانی تحویل فقط برای ارسال همین سفارش در اختیار فروشنده قرار گیرد. ایمیل و یادداشت‌های خصوصی برای ارسال لازم نیستند و جداگانه محافظت می‌شوند. فروشنده مسئول قیمت نهایی، دریافت وجه، تأیید پرداخت، ارسال، مرجوعی و پاسخ‌گویی درباره محصول است.</p><form id="order-intent-form"><label>نام و نام خانوادگی<input name="name" autocomplete="name" maxlength="160" required></label><label>شماره تماس<input name="phone" type="tel" autocomplete="tel" maxlength="32" required></label><label>ایمیل<input name="email" type="email" autocomplete="email" maxlength="254"></label><label>نشانی کامل تحویل<textarea name="address" autocomplete="street-address" maxlength="1000" rows="3" required></textarea></label><label>کد پستی (اختیاری)<input name="postalCode" inputmode="numeric" autocomplete="postal-code" maxlength="10" pattern="[0-9]{10}"></label><label>توضیحات اختیاری<textarea name="notes" maxlength="1000" rows="3"></textarea></label><label><input id="direct-terms" type="checkbox" required> می‌پذیرم که این فرم فقط درخواست خرید است و پرداخت مستقیماً به فروشنده انجام می‌شود.</label><label><input id="contact-share" type="checkbox" required> با اشتراک‌گذاری نام، شماره تماس و نشانی تحویل من فقط برای ارسال همین سفارش موافقم.</label><button type="submit">ارسال درخواست به فروشنده</button><p id="message" role="status" aria-live="polite"></p></form><small>برای هماهنگی ارسال، واردکردن شماره تماس و نشانی تحویل الزامی است. هیچ اطلاعات کارت، رمز یا رسید پرداختی وارد نکنید.</small></section><button id="privacy-settings" class="privacy-settings" type="button">تنظیمات حریم خصوصی</button></main><script>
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
        credentials:"omit",
        headers:{"content-type":"application/json"},
        body:JSON.stringify({referralCode:referralCode})
      }).then(function(response){
        return response.ok?response.json().then(function(data){return typeof data.proof==="string"?data.proof:null;}):null;
      }).catch(function(){return null;});
    }
  }catch(_error){attributionProofPromise=Promise.resolve(null);}

  Array.prototype.forEach.call(document.querySelectorAll(".product-image"),function(image){
    image.addEventListener("error",function(){image.hidden=true;},{once:true});
  });

  // Buyer confirms physical receipt only after handoff; the bearer token is sent in headers and never persisted.
  var verifiedReviewForm=document.getElementById("verified-review-form");
  var verifiedReviewMessage=document.getElementById("review-submit-message");
  if(verifiedReviewForm){
    verifiedReviewForm.addEventListener("submit",function(event){
      event.preventDefault();
      verifiedReviewMessage.textContent="در حال بررسی کد و ثبت نظر...";
      var values=new FormData(verifiedReviewForm);
      var token=String(values.get("deliveryToken")||"").trim();
      var reviewBody={
        productQuality:Number(values.get("productQuality")),
        listingAccuracy:Number(values.get("listingAccuracy")),
        deliveryPunctuality:Number(values.get("deliveryPunctuality")),
        sellerCommunication:Number(values.get("sellerCommunication")),
        comment:String(values.get("comment")||"").trim()||null
      };
      fetch("/api/public/storefront/orders/confirm-delivery",{
        method:"POST",credentials:"omit",headers:{"authorization":"Bearer "+token,"content-type":"application/json"},body:JSON.stringify({buyerConfirmsPaymentToSeller:values.get("buyerConfirmsPaymentToSeller")==="on"})
      }).then(function(confirmResponse){
        if(!confirmResponse.ok)throw new Error("delivery_confirmation_failed");
        return fetch("/api/public/storefront/orders/reviews",{
          method:"POST",credentials:"omit",
          headers:{"authorization":"Bearer "+token,"content-type":"application/json"},
          body:JSON.stringify(reviewBody)
        });
      }).then(function(reviewResponse){
        return reviewResponse.json().then(function(data){return {ok:reviewResponse.ok,data:data};});
      }).then(function(result){
        if(!result.ok){
          verifiedReviewMessage.textContent=result.data.error==="review_already_submitted"
            ?"برای این سفارش قبلاً نظر ثبت شده است."
            :result.data.error==="order_case_open"
              ?"برای این سفارش پروندهٔ باز وجود دارد؛ ابتدا نتیجهٔ رسیدگی مشخص شود."
              :"ثبت نظر ممکن نشد. وضعیت سفارش و کد را بررسی کنید.";
          return;
        }
        verifiedReviewMessage.textContent="دریافت کالا تأیید شد. نظر شما برای بررسی و انتشار ثبت شد.";
        verifiedReviewForm.reset();
      }).catch(function(){
        verifiedReviewMessage.textContent="تأیید تحویل انجام نشد. کد را فقط پس از دریافت کالا وارد کنید.";
      });
    });
  }

  // Public reviews are rendered with textContent only; review text is never interpreted as HTML.
  var reviewOffset=0;
  var reviewLimit=5;
  var reviewSummary=document.getElementById("reviews-summary");
  var reviewList=document.getElementById("reviews-list");
  var reviewMore=document.getElementById("reviews-more");
  function appendReviewText(parent,tag,value,className){
    var node=document.createElement(tag);
    if(className)node.className=className;
    node.textContent=String(value||"");
    parent.appendChild(node);
    return node;
  }
  function loadStoreReviews(reset){
    if(reset){reviewOffset=0;reviewList.textContent="";}
    fetch("/api/public/storefront/reviews?limit="+reviewLimit+"&offset="+reviewOffset,{credentials:"omit",headers:{"accept":"application/json"}})
      .then(function(response){if(!response.ok)throw new Error("reviews_unavailable");return response.json();})
      .then(function(data){
        var aggregate=data.aggregate||{};
        var count=Number(aggregate.count||0);
        reviewSummary.textContent=count===0?"هنوز نظری برای این فروشگاه ثبت نشده است."
          :(count<3?"تعداد نظرها: "+count+" — برای نمایش امتیاز کلی هنوز نظر کافی وجود ندارد."
          :"امتیاز کلی: "+aggregate.overall+" از ۵ — بر اساس "+count+" نظر تأییدشده");
        if(count>0 && aggregate.enoughReviews){
          appendReviewText(reviewSummary,"span"," | کیفیت محصول: "+aggregate.productQuality+"، تطابق توضیحات: "+aggregate.listingAccuracy+"، خوش‌قولی: "+aggregate.deliveryPunctuality+"، پاسخ‌گویی: "+aggregate.sellerCommunication);
        }
        (Array.isArray(data.reviews)?data.reviews:[]).forEach(function(review){
          var card=document.createElement("article");
          card.className="review-card";
          appendReviewText(card,"strong","سفارش واقعی با تحویل تأییدشده");
          appendReviewText(card,"p","کیفیت "+review.product_quality+"/۵ · تطابق "+review.listing_accuracy+"/۵ · تحویل به‌موقع "+review.delivery_punctuality+"/۵ · پاسخ‌گویی "+review.seller_communication+"/۵","review-score");
          if(review.comment)appendReviewText(card,"p",review.comment);
          if(review.response_text){
            var responseBox=document.createElement("div");
            responseBox.className="review-response";
            appendReviewText(responseBox,"strong","پاسخ فروشنده");
            appendReviewText(responseBox,"p",review.response_text);
            card.appendChild(responseBox);
          }
          if(review.published_at)appendReviewText(card,"small",new Date(review.published_at).toLocaleDateString("fa-IR"),"review-meta");
          var reportArea=document.createElement("div");
          reportArea.className="review-report";
          var reportReason=document.createElement("select");
          reportReason.setAttribute("aria-label","دلیل گزارش نظر");
          var reportPlaceholder=document.createElement("option");
          reportPlaceholder.value="";reportPlaceholder.textContent="انتخاب دلیل گزارش";
          reportPlaceholder.disabled=true;reportPlaceholder.selected=true;
          reportReason.appendChild(reportPlaceholder);
          [
            ["abuse","توهین یا محتوای نامناسب"],
            ["personal_information","انتشار اطلاعات شخصی"],
            ["irrelevant","نامرتبط با تجربه خرید"],
            ["suspected_fake","احتمال نظر غیرواقعی"],
            ["other","سایر موارد"]
          ].forEach(function(reason){
            var option=document.createElement("option");
            option.value=reason[0];option.textContent=reason[1];reportReason.appendChild(option);
          });
          var reportButton=document.createElement("button");
          reportButton.type="button";reportButton.textContent="گزارش این نظر";
          var reportStatus=document.createElement("small");
          reportStatus.setAttribute("role","status");reportStatus.setAttribute("aria-live","polite");
          reportButton.addEventListener("click",function(){
            if(!reportReason.value){reportStatus.textContent="ابتدا دلیل گزارش را انتخاب کنید.";return;}
            reportButton.disabled=true;reportStatus.textContent="در حال ثبت گزارش...";
            fetch("/api/public/storefront/reviews/"+encodeURIComponent(String(review.review_id))+"/reports",{
              method:"POST",credentials:"omit",headers:{"content-type":"application/json"},
              body:JSON.stringify({reasonCode:reportReason.value})
            }).then(function(reportResponse){
              if(!reportResponse.ok)throw new Error("review_report_failed");
              reportStatus.textContent="گزارش شما ثبت شد و برای بررسی ارسال می‌شود.";
            }).catch(function(){
              reportButton.disabled=false;
              reportStatus.textContent="ثبت گزارش ممکن نشد؛ کمی بعد دوباره تلاش کنید.";
            });
          });
          reportArea.appendChild(reportReason);reportArea.appendChild(reportButton);reportArea.appendChild(reportStatus);
          card.appendChild(reportArea);
          reviewList.appendChild(card);
        });
        reviewOffset+=Array.isArray(data.reviews)?data.reviews.length:0;
        reviewMore.hidden=reviewOffset>=count || !data.reviews || data.reviews.length<reviewLimit;
      }).catch(function(){
        reviewSummary.textContent="نمایش نظرات در حال حاضر ممکن نیست.";
        reviewMore.hidden=true;
      });
  }
  if(reviewList && reviewSummary && reviewMore){
    loadStoreReviews(true);
    reviewMore.addEventListener("click",function(){loadStoreReviews(false);});
  }

  var orderForm=document.getElementById("order-intent-form");
  var orderMessage=document.getElementById("message");
  var pendingIdempotencyKey=null;
  if(orderForm){
    orderForm.addEventListener("submit",function(event){
      event.preventDefault();
      orderMessage.textContent="";
      var selected=Array.from(document.querySelectorAll(".product")).map(function(card){
        var checkbox=card.querySelector(".order-product");
        var quantity=card.querySelector(".order-quantity");
        if(!checkbox || !checkbox.checked)return null;
        return {productId:checkbox.value,quantity:Number(quantity.value)};
      }).filter(Boolean);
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
        termsVersion:"storefront-direct-settlement-v1",
        termsAccepted:true,
        shareContactWithSeller:true
      };
      Promise.resolve(attributionProofPromise).then(function(proof){
        if(proof)payload.attributionProof=proof;
        return fetch("/api/public/storefront/orders",{
          method:"POST",
          credentials:"omit",
          headers:{"content-type":"application/json"},
          body:JSON.stringify(payload)
        });
      }).then(function(response){
        return response.json().then(function(data){return {ok:response.ok,status:response.status,data:data};});
      }).then(function(result){
        if(!result.ok){
          orderMessage.textContent=result.data.error==="order_intent_rate_limited"
            ?"تعداد درخواست‌ها بیش از حد مجاز است. کمی بعد دوباره تلاش کنید."
            :"درخواست ثبت نشد. اطلاعات را بررسی و دوباره تلاش کنید.";
          return;
        }
        pendingIdempotencyKey=null;
        orderMessage.textContent="درخواست شما ثبت شد. کد پیگیری: "+result.data.orderId+". پرداختی از طریق RINOVYX انجام نشده است. کد محرمانه تأیید تحویل: "+result.data.deliveryConfirmationToken+" — آن را نگه دارید و فقط پس از تحویل فیزیکی و پرداخت به فروشنده، در بخش تأیید تحویل وارد کنید.";
        orderForm.reset();
      }).catch(function(){
        orderMessage.textContent="ارتباط برقرار نشد. دوباره تلاش کنید؛ ثبت تکراری با همان کلید جلوگیری می‌شود.";
      });
    });
  }
})();
</script></html>`;
  };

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
      response.type("html").send(renderStorefront(storefront));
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
      response.status(200).json({ storefront });
    }).catch(() => {
      response.status(503).json({ error: "storefront_unavailable" });
    });
  });

  // Stream a seller image publicly only while its storefront and product remain published.
  // The storage bucket remains private and its signed URL is never returned to the client.
  router.get("/api/public/storefront/products/:productId/image", publicProductImageRateLimit, (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Vary", "Host");
    const slug = resolveRinovyxStorefrontSlug(request.get("host"), process.env.RINOVYX_BASE_DOMAIN);
    const productId = request.params.productId;
    if (!slug || typeof productId !== "string" ||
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
      if (!Number.isSafeInteger(expectedBytes) || expectedBytes < 1 || expectedBytes > 5 * 1024 * 1024 ||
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
    void pool.query<{ issued: boolean }>(
      "SELECT public.rinovyx_issue_storefront_attribution_proof($1, $2, $3) AS issued",
      [slug, value.referralCode, proofDigest]
    ).then(result => {
      if (result.rows[0]?.issued !== true) {
        response.status(404).json({ error: "attribution_not_available" });
        return;
      }
      response.status(201).json({ proof });
    }).catch(() => response.status(503).json({ error: "attribution_unavailable" }));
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
        value.termsVersion !== "storefront-direct-settlement-v1" ||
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
          item.quantity < 1 || item.quantity > 9999 || seenProducts.has(item.productId)) {
        response.status(400).json({ error: "invalid_order_intent_items" }); return;
      }
      seenProducts.add(item.productId);
      items.push({ productId: item.productId, quantity: item.quantity });
    }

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
    const attributionProofDigest = typeof value.attributionProof === "string" &&
      /^[A-Za-z0-9_-]{43}$/u.test(value.attributionProof)
      ? createHash("sha256").update(value.attributionProof, "utf8").digest("hex")
      : null;
    void pool.query<{ result: { orderId: string; replayed: boolean } }>(
      `SELECT public.rinovyx_submit_encrypted_direct_settlement_order_intent(
        $1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12, $13
      ) AS result`,
      [
        slug, encryptedContact.name, encryptedContact.email, encryptedContact.phone, encryptedContact.notes,
        encryptedContact.address, encryptedContact.postalCode, JSON.stringify(items),
        idempotencyKey, requestDigest, value.termsVersion,
        value.shareContactWithSeller, attributionProofDigest
      ]
    ).then(async result => {
      const rawOutcome: unknown = result.rows[0]?.result;
      let outcome: unknown = rawOutcome;
      if (typeof rawOutcome === "string") {
        try { outcome = JSON.parse(rawOutcome) as unknown; } catch { outcome = null; }
      }
      if (!outcome || typeof outcome !== "object" ||
          typeof (outcome as Record<string, unknown>).orderId !== "string" ||
          typeof (outcome as Record<string, unknown>).replayed !== "boolean") {
        if (process.env.NODE_ENV === "test") {
          console.error("RINOVYX order-intent returned an invalid database result", {
            rowCount: result.rowCount, rawOutcome
          });
        }
        response.status(503).json({ error: "order_intent_unavailable" }); return;
      }
      const orderOutcome = outcome as { orderId: string; replayed: boolean };
      const deliveryConfirmationToken = createBuyerDeliveryConfirmationToken(orderOutcome.orderId, idempotencyKey);
      const deliveryConfirmationTokenHash = createHash("sha256").update(deliveryConfirmationToken, "utf8").digest();
      const credential = await pool.query<{ issued: boolean }>(
        "SELECT public.rinovyx_issue_buyer_delivery_confirmation($1::uuid,$2::text,$3::bytea) AS issued",
        [orderOutcome.orderId, value.idempotencyKey, deliveryConfirmationTokenHash]
      );
      if (credential.rows[0]?.issued !== true) {
        response.status(409).json({ error: "delivery_confirmation_credential_unavailable" });
        return;
      }
      response.status(orderOutcome.replayed ? 200 : 201).json({
        orderId: orderOutcome.orderId,
        status: "submitted_to_seller",
        paymentRequiredThroughRinovyx: false,
        buyerPaysSellerDirectly: true,
        deliveryConfirmationToken,
        deliveryConfirmationInstruction: "این کد را محرمانه نگه دارید و فقط پس از دریافت فیزیکی کالا برای تأیید تحویل استفاده کنید.",
        replayed: orderOutcome.replayed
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
      else if (code === "23514") response.status(409).json({ error: "seller_direct_settlement_terms_not_accepted" });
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

  router.post("/api/public/storefront/orders/status", orderStatusRateLimit, (request: Request, response: Response): void => {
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
    ).then(result => {
      const orderStatus = result.rows[0]?.order_status ?? null;
      if (!orderStatus) {
        response.status(404).json({ error: "public_order_not_found" });
        return;
      }
      response.status(200).json({ order: orderStatus });
    }).catch(() => response.status(503).json({ error: "public_order_status_unavailable" }));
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

  return router;
}
