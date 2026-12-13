import { raw, Router, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { createPrivateObjectStorage, readPrivateObjectStorageConfig } from "../storage/private-object-storage.js";
import type { Pool } from "pg";
import { resolveRinovyxStorefrontSlug } from "../core/rinovyx-storefront-host.js";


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
  readonly fetcher?: typeof fetch;
}

function detectReceiptContentType(bytes: Buffer): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (bytes.length >= 5 && bytes.toString("ascii", 0, 5) === "%PDF-") return "application/pdf";
  return null;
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
  router.use("/api/public/storefront/orders/receipt-evidence", rejectLegacyBuyerReceiptFlow);
  router.use("/api/public/storefront/orders/confirm-receipt", rejectLegacyBuyerReceiptFlow);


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
      return `<article class="product" id="product-${escapeHtml(product.productId)}"><h2>${escapeHtml(product.name)}</h2><p>${escapeHtml(product.description)}</p><strong>${price}</strong></article>`;
    }).join("");
    const description = escapeHtml(storefront.businessDescription);
    const storeName = escapeHtml(storefront.name);
    return `<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="index,follow"><title>${storeName} | فروشگاه RINOVYX</title><style>*{box-sizing:border-box}body{margin:0;background:#f7f5fc;color:#17152b;font-family:Tahoma,Arial,sans-serif}.hero{background:#32105f;color:white;padding:38px 20px;text-align:center}.hero h1{margin:0 0 12px;font-size:30px}.hero p{margin:0;line-height:1.9;color:#eee5ff}.wrap{max-width:980px;margin:28px auto;padding:0 16px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px}.product,.checkout{background:white;border:1px solid #e7e0f2;border-radius:16px;padding:18px;box-shadow:0 8px 26px #2410440d}.product h2{font-size:18px}.product p{min-height:42px;color:#625b70;line-height:1.7}.product strong{display:block;margin:14px 0;color:#32105f}.product button,form button{border:0;border-radius:10px;padding:12px 16px;background:#32105f;color:white;font-weight:bold;cursor:pointer}.checkout{margin-top:24px}.checkout h2{margin-top:0}label{display:block;margin:12px 0 6px}input,textarea{width:100%;padding:12px;border:1px solid #d8cde7;border-radius:9px;font:inherit}#message{margin-top:14px;line-height:1.8}.empty{color:#777}.privacy{max-width:980px;margin:18px auto;padding:16px;border:1px solid #d8cde7;border-radius:14px;background:#fff;line-height:1.8}.privacy button{margin:8px 8px 0 0;padding:9px 14px;border:0;border-radius:8px;background:#32105f;color:#fff;cursor:pointer}.privacy button.secondary{background:#e9e3f2;color:#32105f}.privacy-settings{display:block;margin:14px auto;padding:8px 12px;border:1px solid #d8cde7;border-radius:8px;background:#fff;color:#32105f;cursor:pointer}</style><header class="hero"><h1>${storeName}</h1><p>${description}</p></header><aside class="privacy" id="privacy-consent" hidden role="dialog" aria-label="تنظیمات حریم خصوصی"><strong>تنظیمات حریم خصوصی</strong><p>برای اندازه‌گیری آمار بازدید و شناخت مسیر ورود مشتری، می‌توانیم یک شناسه مستعار روی همین مرورگر نگه داریم. بدون رضایت شما هیچ رویداد تحلیلی ثبت نمی‌شود.</p><button id="privacy-accept" type="button">موافقت با تحلیل بازدید</button><button id="privacy-reject" class="secondary" type="button">عدم موافقت</button></aside><main class="wrap"><section class="grid">${cards || '<p class="empty">فعلاً محصول فعالی در این فروشگاه ثبت نشده است.</p>'}</section><section class="checkout"><h2>خرید مستقیم از فروشنده</h2><p>RINOVYX پرداخت خرید را دریافت یا پردازش نمی‌کند. درباره خرید، مبلغ نهایی و روش پرداخت مستقیماً با فروشنده هماهنگ کنید و مبلغ کالا را مستقیم به فروشنده بپردازید.</p><p>فروشنده مسئول دریافت وجه، تأیید پرداخت، ارسال کالا، مرجوعی و پاسخ‌گویی درباره محصول است. RINOVYX اطلاعات فروش و کمیسیون خود را در پنل فروشنده ثبت و محاسبه می‌کند.</p><small>این صفحه برای معرفی محصولات است و هیچ وجه خریدی به RINOVYX پرداخت نمی‌شود.</small></section><button id="privacy-settings" class="privacy-settings" type="button">تنظیمات حریم خصوصی</button></main><script>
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

  router.post("/api/public/storefront/orders", (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    const slug = resolveRinovyxStorefrontSlug(
      request.get("host"),
      process.env.RINOVYX_BASE_DOMAIN
    );
    if (!slug) {
      response.status(404).json({ error: "storefront_not_found" });
      return;
    }

    // V1 direct settlement: this endpoint is reserved for a non-payment
    // enquiry/order-intent workflow. Keep it closed until buyer consent,
    // acquisition-source privacy and idempotent seller-side capture are tested.
    response.status(503).json({ error: "storefront_order_intent_not_ready" });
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
