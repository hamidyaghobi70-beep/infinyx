import { Router, type Request, type Response } from "express";
import { createHash, randomBytes } from "node:crypto";
import type { Pool } from "pg";
import { resolveRinovyxStorefrontSlug } from "../core/rinovyx-storefront-host.js";

interface PublicStorefrontRow {
  readonly storefront: Record<string, unknown> | null;
}

/**
 * Public read-only storefront lookup. The database function returns only
 * published, explicitly public profile fields and active product snapshots.
 * Host headers are parsed directly; forwarded-host headers are never trusted.
 */
export function createRinovyxPublicStorefrontRouter(pool: Pool): Router {
  if (!pool || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();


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
      return `<article class="product"><h2>${escapeHtml(product.name)}</h2><p>${escapeHtml(product.description)}</p><strong>${price}</strong><button type="button" data-product-id="${escapeHtml(product.productId)}">افزودن به سفارش</button></article>`;
    }).join("");
    const description = escapeHtml(storefront.businessDescription);
    const storeName = escapeHtml(storefront.name);
    return `<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="index,follow"><title>${storeName} | فروشگاه RINOVYX</title><style>*{box-sizing:border-box}body{margin:0;background:#f7f5fc;color:#17152b;font-family:Tahoma,Arial,sans-serif}.hero{background:#32105f;color:white;padding:38px 20px;text-align:center}.hero h1{margin:0 0 12px;font-size:30px}.hero p{margin:0;line-height:1.9;color:#eee5ff}.wrap{max-width:980px;margin:28px auto;padding:0 16px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px}.product,.checkout{background:white;border:1px solid #e7e0f2;border-radius:16px;padding:18px;box-shadow:0 8px 26px #2410440d}.product h2{font-size:18px}.product p{min-height:42px;color:#625b70;line-height:1.7}.product strong{display:block;margin:14px 0;color:#32105f}.product button,form button{border:0;border-radius:10px;padding:12px 16px;background:#32105f;color:white;font-weight:bold;cursor:pointer}.checkout{margin-top:24px}.checkout h2{margin-top:0}label{display:block;margin:12px 0 6px}input,textarea{width:100%;padding:12px;border:1px solid #d8cde7;border-radius:9px;font:inherit}#message{margin-top:14px;line-height:1.8}.empty{color:#777}</style><header class="hero"><h1>${storeName}</h1><p>${description}</p></header><main class="wrap"><section class="grid">${cards || '<p class="empty">فعلاً محصول فعالی در این فروشگاه ثبت نشده است.</p>'}</section><section class="checkout"><h2>ثبت درخواست سفارش</h2><p id="cart-count">هنوز محصولی انتخاب نشده است.</p><form id="order-form"><label>نام و نام خانوادگی</label><input name="name" maxlength="160" required><label>شماره تماس</label><input name="phone" maxlength="32" autocomplete="tel"><label>ایمیل</label><input name="email" type="email" maxlength="254" autocomplete="email"><label>توضیحات (اختیاری)</label><textarea name="notes" maxlength="1000" rows="3"></textarea><label style="display:flex;gap:10px;align-items:flex-start;margin-top:16px"><input type="checkbox" name="seller-terms" required style="width:auto;margin-top:4px"><span>می‌دانم این فقط درخواست سفارش است. پیش از پرداخت باید قیمت نهایی، هزینه و زمان ارسال، شرایط لغو و مرجوعی، ضمانت و رسیدگی به شکایت را مستقیماً با فروشنده نهایی کنم.</span></label><button type="submit">ارسال درخواست سفارش</button></form><p id="message" role="status"></p><small>ثبت درخواست به معنی تأیید سفارش یا دریافت وجه نیست. فروشنده مسئول کالا، قیمت نهایی، دریافت وجه، ارسال، مرجوعی و خدمات پس از فروش است؛ RINOVYX وجه خریدار را دریافت نمی‌کند.</small></section></main><script>
const cart=new Map();
document.querySelectorAll("[data-product-id]").forEach(button=>button.addEventListener("click",()=>{const id=button.dataset.productId;const name=button.closest(".product").querySelector("h2").textContent;const item=cart.get(id)||{quantity:0,name};item.quantity+=1;cart.set(id,item);document.getElementById("cart-count").textContent=[...cart.values()].map(entry=>entry.name+" × "+entry.quantity).join("، ")}));
document.getElementById("order-form").addEventListener("submit",async event=>{event.preventDefault();const form=event.currentTarget;const data=new FormData(form);if(!form.querySelector("[name=\u0022seller-terms\u0022]").checked){document.getElementById("message").textContent="برای ادامه، تأیید شرایط سفارش را علامت بزنید.";return}const items=[...cart].map(([productId,entry])=>({productId,quantity:entry.quantity}));const message=document.getElementById("message");if(!items.length){message.textContent="ابتدا حداقل یک محصول انتخاب کنید.";return}if(!String(data.get("phone")||"").trim()&&!String(data.get("email")||"").trim()){message.textContent="شماره تماس یا ایمیل را وارد کنید.";return}message.textContent="در حال ثبت درخواست...";try{const response=await fetch("/api/public/storefront/orders",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:data.get("name"),phone:data.get("phone"),email:data.get("email"),notes:data.get("notes"),items,termsAccepted:true,termsVersion:"storefront-buyer-terms-v1"})});const result=await response.json();if(!response.ok)throw new Error(result.error||"ثبت درخواست ناموفق بود");message.textContent=result.message+" کد پیگیری: "+result.orderId+" ";const receiptButton=document.createElement("button");receiptButton.type="button";receiptButton.textContent="تأیید دریافت کالا پس از تحویل";receiptButton.addEventListener("click",async()=>{receiptButton.disabled=true;try{const confirmation=await fetch("/api/public/storefront/orders/confirm-receipt",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({token:result.receiptConfirmationToken})});const confirmationResult=await confirmation.json();if(!confirmation.ok)throw new Error(confirmationResult.error||"تأیید دریافت هنوز ممکن نیست");receiptButton.textContent="دریافت کالا تأیید شد";message.append(document.createTextNode(" تأیید دریافت ثبت شد."));}catch(error){receiptButton.disabled=false;message.append(document.createTextNode(error instanceof Error?" "+error.message:" خطا در تأیید دریافت"));}});message.append(receiptButton);cart.clear();document.getElementById("cart-count").textContent="درخواست ثبت شد."}catch(error){message.textContent=error instanceof Error?error.message:"خطا در ثبت درخواست"}});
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
    const body: unknown = request.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      response.status(400).json({ error: "invalid_order_request" });
      return;
    }
    const value = body as Record<string, unknown>;
    const allowed = new Set(["name", "email", "phone", "notes", "items", "termsAccepted", "termsVersion"]);
    const items = value.items;
    const buyerEmail = typeof value.email === "string" ? value.email.trim() || null : value.email ?? null;
    const buyerPhone = typeof value.phone === "string" ? value.phone.trim() || null : value.phone ?? null;
    if (Object.keys(value).some(key => !allowed.has(key)) || value.termsAccepted !== true || value.termsVersion !== "storefront-buyer-terms-v1" ||
        typeof value.name !== "string" || value.name.trim().length < 1 ||
        value.name.trim().length > 160 ||
        (buyerEmail !== null && (typeof buyerEmail !== "string" || buyerEmail.length < 3 || buyerEmail.length > 254)) ||
        (buyerPhone !== null && (typeof buyerPhone !== "string" || buyerPhone.length < 1 || buyerPhone.length > 32)) ||
        (buyerEmail === null && buyerPhone === null) ||
        (value.notes !== undefined && value.notes !== null &&
          (typeof value.notes !== "string" || value.notes.length > 1000)) ||
        !Array.isArray(items) || items.length < 1 || items.length > 50) {
      response.status(400).json({ error: "invalid_order_request" });
      return;
    }
    const seen = new Set<string>();
    for (const item of items) {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        response.status(400).json({ error: "invalid_order_items" });
        return;
      }
      const entry = item as Record<string, unknown>;
      if (Object.keys(entry).length !== 2 ||
          typeof entry.productId !== "string" ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(entry.productId) ||
          !Number.isSafeInteger(entry.quantity) || (entry.quantity as number) < 1 ||
          (entry.quantity as number) > 999999999 || seen.has(entry.productId)) {
        response.status(400).json({ error: "invalid_order_items" });
        return;
      }
      seen.add(entry.productId);
    }

    const receiptToken = randomBytes(32).toString("hex");
    const receiptTokenHash = createHash("sha256").update(receiptToken, "utf8").digest("hex");
    void pool.query<{ order_id: string }>(
      "SELECT public.rinovyx_submit_public_storefront_order($1, $2, $3, $4, $5, $6::jsonb, $7, $8)::text AS order_id",
      [
        slug,
        value.name.trim(),
        buyerEmail,
        buyerPhone,
        typeof value.notes === "string" ? value.notes.trim() || null : null,
        JSON.stringify(items),
        receiptTokenHash,
        "storefront-buyer-terms-v1"
      ]
    ).then(result => {
      const orderId = result.rows[0]?.order_id;
      if (!orderId) {
        response.status(503).json({ error: "order_submission_unavailable" });
        return;
      }
      response.status(201).json({
        orderId,
        status: "submitted_for_seller_review",
        receiptConfirmationToken: receiptToken,
        message: "درخواست سفارش ثبت شد؛ پس از تحویل کالا، برای تأیید دریافت از پیوند امن استفاده کنید."
      });
    }).catch(error => {
      const code = error && typeof error === "object" && "code" in error ? error.code : null;
      if (code === "P0002") {
        response.status(409).json({ error: "storefront_or_product_unavailable" });
        return;
      }
      if (code === "22023" || code === "22003" || code === "23514") {
        response.status(400).json({ error: "order_request_not_accepted" });
        return;
      }
      response.status(503).json({ error: "order_submission_unavailable" });
    });
  });

  router.post("/api/public/storefront/orders/confirm-receipt", (request: Request, response: Response): void => {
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
