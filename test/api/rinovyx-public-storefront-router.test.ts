import { createHash } from "node:crypto";
import { Script } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Pool } from "pg";
import { createRinovyxPublicStorefrontRouter } from "../../src/api/rinovyx-public-storefront-router.js";
import { createApiApp } from "../../src/api/app.js";
import { encryptSellerReceivingDetails } from "../../src/security/rinovyx-seller-bank-details-encryption.js";
import { encryptBuyerContactField } from "../../src/security/rinovyx-buyer-contact-encryption.js";

describe("RINOVYX public storefront host routing", () => {
  beforeEach(() => {
    process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY = Buffer.alloc(32, 0x5a).toString("base64");
    process.env.RINOVYX_SELLER_BANK_DETAILS_ENCRYPTION_KEY = Buffer.alloc(32, 0x33).toString("base64");
  });

  afterEach(() => {
    delete process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY;
    delete process.env.RINOVYX_SELLER_BANK_DETAILS_ENCRYPTION_KEY;
    delete process.env.RINOVYX_BASE_DOMAIN;
    delete process.env.RINOVYX_GROWTH_VISITOR_HMAC_KEY;
    vi.restoreAllMocks();
  });

  it("renders storefront marketplace navigation from the configured base domain", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "staging.rinovyx.example";
    const storefront = {
      slug: "atelier",
      name: "Atelier",
      businessDescription: "Handmade products",
      businessCity: "تهران",
      currencyCode: "IRR",
      currencyMinorUnitExponent: 0,
      products: [{
        productId: "00000000-0000-4000-8000-000000000002",
        name: "Handmade item",
        description: "Local craft",
        categoryCode: "home_kitchen_decor",
        priceMinorUnits: "1200000",
        currencyCode: "IRR",
        currencyMinorUnitExponent: 0
      }]
    };
    const query = vi.fn().mockResolvedValue({ rows: [{ storefront }] });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const response = await request(app)
      .get("/")
      .set("Host", "atelier.staging.rinovyx.example");

    expect(response.status).toBe(200);
    expect(response.text.match(/https:\/\/staging\.rinovyx\.example\/marketplace/gu)).toHaveLength(3);
    expect(response.text).toContain('class="marketplace-invite"');
    expect(response.text).toContain('id="store-reviews"');
    expect(response.text).toContain('id="buyer-review-panel"');
    expect(response.text).toContain('id="buyer-review-form"');
    expect(response.text).toContain("buyer-review-report:");
    expect(response.text).toContain("/api/public/storefront/orders/reviews/");
    expect(response.text).toContain("setReviewReportToken");
    expect(response.text).toContain('result.data.status==="buyer_confirmed"||result.data.status==="already_confirmed"');
    expect(response.text).toContain("Re-read authoritative token-scoped eligibility, including any open case/refund.");
    expect(response.text).toContain("loadPublicOrderStatus();");
    expect(response.text).toContain("result.data.reviewEligible===true");
    expect(response.text).toContain("buyerReviewPanel.hidden=!reviewEligible");
    expect(response.text).toContain("window.setReviewReportToken(reviewEligible?requestedToken:null)");
    expect(response.text).toContain("buyerReviewForm.reset()");
    expect(response.text).toContain("شاید چیزی که دنبالش بودی، توی یه فروشگاه دیگه منتظرته!");
    expect(response.text).toContain('aria-label="کشف فروشگاه‌ها و محصولات در بازارچه RINOVYX"');
    expect(response.text).not.toContain("https://rinovyx.ir/marketplace");
  });

  it("discloses encrypted seller receiving details only through the accepted buyer order token", async () => {
    const token = "a".repeat(64);
    const encrypted = encryptSellerReceivingDetails({
      method: "card_to_card",
      accountHolderName: "Seller Example",
      cardNumber: "6037999309248265",
      iban: null
    });
    const query = vi.fn().mockResolvedValue({
      rows: [{
        instructions: {
          status: "available",
          method: "card_to_card",
          accountHolderNameCiphertext: encrypted.accountHolderNameCiphertext,
          cardNumberCiphertext: encrypted.cardNumberCiphertext,
          ibanCiphertext: null,
          cardLastFour: encrypted.cardLastFour,
          ibanLastFour: null,
          sourceSettingsVersion: "1"
        }
      }]
    });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const response = await request(app)
      .post("/api/public/storefront/orders/payment-instructions")
      .send({ token });

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["referrer-policy"]).toBe("no-referrer");
    expect(response.body).toEqual({
      instructions: {
        method: "card_to_card",
        accountHolderName: "Seller Example",
        cardNumber: "6037999309248265",
        cardLastFour: "8265"
      }
    });
    expect(query).toHaveBeenCalledWith(
      "SELECT public.rinovyx_get_buyer_seller_receiving_instructions($1::bytea) AS instructions",
      [createHash("sha256").update(token, "utf8").digest()]
    );
  });

  it("rejects malformed buyer payment-instruction tokens before database access", async () => {
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const response = await request(app)
      .post("/api/public/storefront/orders/payment-instructions")
      .send({ token: "not-a-token" });

    expect(response.status).toBe(400);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(query).not.toHaveBeenCalled();
  });

  it("renders a canonical product detail page only for a product in a published storefront", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const productId = "00000000-0000-4000-8000-000000000002";
    const storefront = {
      slug: "atelier",
      name: "Atelier",
      businessDescription: "Handmade products",
      businessCity: "تهران",
      publicBusinessEmail: "hello@example.com",
      publicBusinessPhone: "+989121234567",
      websiteUrl: "https://atelier.example.com",
      currencyCode: "IRR",
      currencyMinorUnitExponent: 0,
      products: [
        { productId, name: "Handmade item", description: "Local craft", categoryCode: "home_kitchen_decor", priceMinorUnits: "1200000", currencyCode: "IRR", currencyMinorUnitExponent: 0 },
        { productId: "00000000-0000-4000-8000-000000000003", name: "Second item", description: "Another craft", priceMinorUnits: "900000", currencyCode: "IRR", currencyMinorUnitExponent: 0 }
      ]
    };
    const query = vi.fn().mockResolvedValue({ rows: [{ storefront }] });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const response = await request(app)
      .get("/products/" + productId)
      .set("Host", "atelier.rinovyx.ir");

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.text).toContain("<title>Handmade item | Atelier</title>");
    expect(response.text).toContain("شهر فروشگاه: تهران");
    expect(response.text).toContain('class="store-topbar"');
    expect(response.text).toContain('src="/assets/rinovyx-official-logo.webp"');
    expect(response.text).toContain('id="store-product-search"');
    expect(response.text).toContain('id="store-product-grid"');
    expect(response.text).not.toContain('href="tel:+989121234567"');
    expect(response.text).not.toContain('href="mailto:hello@example.com"');
    expect(response.text).not.toContain('href="https://atelier.example.com"');
    expect(response.text).toContain("Handmade item");
    expect(response.text).toContain("Local craft");
    expect(response.text).toContain("خانه، آشپزخانه و دکوراسیون");
    expect(response.text).toContain('class="detail-nav"');
    expect(response.text).not.toContain("Second item");
    expect(query).toHaveBeenCalledWith(
      "SELECT public.rinovyx_get_public_storefront($1) AS storefront",
      ["atelier"]
    );

    const missing = await request(app)
      .get("/products/00000000-0000-4000-8000-000000000004")
      .set("Host", "atelier.rinovyx.ir");
    expect(missing.status).toBe(404);
    expect(missing.text).toContain("در حال حاضر منتشر نشده");
  });

  it("renders products with immediate RINOVYX deposit revenue and direct seller settlement", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const storefront = {
      slug: "atelier",
      name: "Atelier",
      businessDescription: "Handmade products",
      currencyCode: "IRR",
      currencyMinorUnitExponent: 0,
      products: [{
        productId: "00000000-0000-4000-8000-000000000002",
        name: "Handmade item",
        description: "Local craft",
        priceMinorUnits: "1200000",
        currencyCode: "IRR",
        currencyMinorUnitExponent: 0
      }]
    };
    const query = vi.fn().mockResolvedValue({ rows: [{ storefront }] });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const response = await request(app).get("/").set("Host", "atelier.rinovyx.ir");

    expect(response.status).toBe(200);
    expect(response.text).toContain("Atelier");
    expect(response.text).toContain("Handmade item");
    expect(response.text).toContain("شاید چیزی که دنبالش بودی، توی یه فروشگاه دیگه منتظرته!");
    expect(response.text).toContain("کشف فروشگاه‌های بازارچه");
    expect(response.text).toContain('class="marketplace-art"');
    expect(response.text).toContain('href="https://rinovyx.ir/marketplace"');
    expect(response.text).toContain("هر ویترین، یه کشف تازه");
    // Do not emit a broken <img> URL while private object storage is unavailable.
    expect(response.text).not.toContain("/api/public/storefront/products/00000000-0000-4000-8000-000000000002/image");
    expect(response.text).toContain("product-image");
    expect(response.text).toContain("انتخاب برای خرید");
    expect(response.text).toContain("ثبت سفارش و کارمزد خدمات رینوویکس");
    expect(response.text).toContain("کارمزد خدمات ثبت سفارش رینوویکس برابر ۷٪ مبلغ کالاهاست.");
    expect(response.text).not.toContain("بیعانه");
    expect(response.text).toContain("هزینه ارسال جدا از مبلغ کالا و کارمزد است");
    expect(response.text).toContain("مبلغ و روش ارسال و سایر شرایط تجاری فقط با توافق مستقیم فروشنده و خریدار مشخص می‌شود");
    expect(response.text).toContain("هزینه ارسال و مالیات جداگانه‌اند");
    expect(response.text).toContain("/api/public/storefront/deposit-quote");
    expect(response.text).toContain('id="deposit-quote"');
    expect(response.text).toContain('id="delivery-response-panel"');
    expect(response.text).not.toContain('id="deadline-extension-panel"');
    expect(response.text).not.toContain('id="deadline-extension-accept-action"');
    const inlineScripts = [...response.text.matchAll(/<script>([\s\S]*?)<\/script>/gu)];
    expect(inlineScripts.length).toBeGreaterThan(0);
    for (const script of inlineScripts) expect(() => new Script(script[1] ?? "")).not.toThrow();
    expect(response.text).not.toContain('/api/public/storefront/orders/deadline-extension/accept');
    const checkoutStart = response.text.indexOf('id="checkout-section"');
    const checkoutEnd = response.text.indexOf("</section>", checkoutStart);
    const deliveryPanelStart = response.text.indexOf('id="delivery-response-panel"');
    expect(deliveryPanelStart).toBeGreaterThan(checkoutEnd);
    expect(response.text).toContain("پس از ثبت معتبر اعلام تحویل، خریدار دو ساعت فرصت دارد دریافت را تأیید کند یا اعتراض ثبت کند");
    expect(response.text).toContain("تحویل بسته به شرکت پستی به‌تنهایی به معنی دریافت کالا توسط خریدار نیست");
    expect(response.text).not.toContain("API پاسخ و کارگر پایان مهلت");
    expect(response.text).not.toContain("رابط مستقل پاسخ خریدار هنوز متصل نشده‌اند");
    expect(response.text).not.toContain("مهلت تحویل حداکثر ۷۲ ساعت");
    expect(response.text).not.toContain("هزینه ارسال با خریدار است");
    expect(response.text).toContain('id="delivery-response-token"');
    expect(response.text).toContain('id="seller-payment-instructions-action"');
    expect(response.text).toContain('id="seller-payment-instructions-message"');
    expect(response.text).toContain('id="seller-payment-instructions-details"');
    expect(response.text).toContain("/api/public/storefront/orders/payment-instructions");
    expect(response.text).toContain('/api/public/storefront/orders/delivery-response');
    expect(response.text).toContain('submitDeliveryResponse("confirm_receipt")');
    expect(response.text).toContain('submitDeliveryResponse("object_delivery")');
    expect(response.text).toContain('else if(result.data.status==="auto_confirmed")');
    expect(response.text).toContain('auto_confirmed:"مهلت دو ساعته پاسخ به اعلام تحویل پایان یافته است؛ این وضعیت فقط عملیاتی است و به‌تنهایی اثبات تحویل یا رضایت خریدار نیست. کارمزد پس از تأیید دستی دریافت، درآمد رینوویکس شده است. اگر اعتراضی داری، آن را ثبت کن."');
    expect(response.text).toContain('Keep the late-objection path available after operational auto-confirmation.');
    expect(response.text).toContain('id="delivery-token-recovery"');
    expect(response.text).toContain('type="password" dir="ltr" autocomplete="off"');
    expect(response.text).toContain('id="delivery-token-load-action"');
    expect(response.text).toContain('function activateDeliveryToken(token)');
    expect(response.text).toContain('id="buyer-deposit-section"');
    expect(response.text).toContain('id="buyer-deposit-instructions-action"');
    expect(response.text).toContain('id="buyer-deposit-transfer-reference"');
    expect(response.text).toContain('/api/public/storefront/orders/platform-deposit-instructions');
    expect(response.text).toContain('/api/public/storefront/orders/deposit-payment-declaration');
    expect(response.text).toContain('verificationMode!=="manual_admin_review"');
    expect(response.text).toContain("تا نمایش اطلاعات معتبر، هیچ وجهی واریز نکن");
    expect(response.text).toContain('var valid=/^[a-f0-9]{64}$/.test(activeDeliveryToken);');
    expect(response.text).not.toContain('localStorage.setItem("deliveryConfirmationToken"');
    expect(response.text).not.toContain('sessionStorage.setItem("deliveryConfirmationToken"');
    expect(response.text).toContain('id="delivery-token-load-action"');
    expect(response.text).toContain('function activateDeliveryToken(token)');
    expect(response.text).toContain('activateDeliveryToken(result.data.deliveryConfirmationToken)');
    expect(response.text).toContain('کدی را که هنگام ثبت سفارش دریافت کردی دوباره وارد کن');
    expect(response.text).toContain("کارمزد خدمات ثبت سفارش رینوویکس برابر ۷٪ مبلغ کالاهاست.");
    expect(response.text).toContain("فروشنده ۹۳٪ باقیمانده مبلغ کالا را مستقیماً از خریدار دریافت می‌کند.");
    expect(response.text).toContain("پس از ثبت معتبر اعلام تحویل، خریدار دو ساعت فرصت دارد دریافت را تأیید کند یا اعتراض ثبت کند.");
    expect(response.text).toContain("پایان این مهلت به‌تنهایی اثبات تحویل یا اسقاط حقوق قانونی خریدار نیست.");
    expect(response.text).toContain("استرداد احتمالی کارمزد فقط در صورت احراز مبنای معتبر و از مسیر برگشت حسابداری مجاز انجام می‌شود.");

    expect(response.text).toContain("کل کارمزد درآمد رینوویکس محسوب می‌شود؛ این مبلغ وجه امانی یا طلب فروشنده نیست.");
    expect(response.text).not.toContain("کمیسیون فروشنده");
    expect(response.text).not.toContain("کارمزد قابل‌استرداد");
    expect(response.text).toContain("این وضعیت فقط عملیاتی است و به‌تنهایی اثبات تحویل یا رضایت خریدار نیست.");
    expect(response.text).not.toContain("این وضعیت جایگزین رضایت صریح خریدار نیست");
    expect(response.text).not.toContain("اگر فروشنده تا پایان مهلت ۷۲ ساعته کالا رو به دستت نرسونه، تخلفش ثبت می‌شه");
    expect(response.text).toContain("اطلاعات تماس و نشانی دقیق فقط در چارچوب سفارش و برای طرفین همان سفارش نمایش داده می‌شود.");
    expect(response.text).not.toContain("تمدید مهلت فقط پس از ثبت سفارش و با توافق ثبت‌شده هر دو طرف امکان‌پذیر است");
    expect(response.text).toContain("تا پیش از تأیید کارمزد شماره تماس و نشانی دقیق طرفین مخفی می‌ماند");
    expect(response.text).not.toContain("نرخ ثابت رینوویکس: ۷٪.");
    expect(response.text).toContain("خرید این محصول");
    expect(response.text).toContain("این کارمزد پس از تأیید دستی دریافت، درآمد رینوویکس محسوب می‌شود");
    expect(response.text).toContain("دوستدار شما، RINOVYX");
    expect(response.text).toContain('class="purchase-row"');
    expect(response.text).toContain('class="deposit-note"');
    expect(response.text).toContain("تنظیمات حریم خصوصی");
    expect(response.text).toContain("موافقت با تحلیل بازدید");
    expect(response.text).toContain("عدم موافقت");
    expect(response.text).toContain("تنظیمات حریم خصوصی");
    expect(response.text).toContain("removeItem(visitorKeyName)");
    expect(response.text).not.toContain("order-form");
    expect(response.text).toContain('name="phone"');
    expect(response.text).toContain('name="address"');
    expect(response.text).toContain('name="postalCode"');
    expect(response.text).toContain("اطلاعات تماس و نشانی من فقط برای هماهنگی همین سفارش استفاده شود");
    expect(response.text).toContain("ثبت سفارش و کارمزد خدمات رینوویکس");
    expect(response.text).toContain("shareContactWithSeller");
    expect(response.text).toContain("فقط برای هماهنگی همین سفارش");
    expect(response.text).toContain("ایمیل و یادداشت‌های خصوصی اختیاری‌اند");
    expect(response.text).toContain("/api/public/storefront/attribution-proof");
    expect(response.text).toContain('id="checkout-section"');
    expect(response.text).toContain('id="order-attribution-note"');
    expect(response.text).toContain("اطلاعات معرفی در صورت معتبر بودن لینک ثبت می‌شود");
    expect(response.text).toContain("بدون لینک هم می‌تونی سفارشت رو ثبت کنی.");
    expect(response.text).not.toContain("checkout.hidden=!proof");
    expect(response.text).not.toContain("required.hidden=!!proof");
    expect(response.text).toContain("Functional referral attribution is independent of optional analytics consent");
    expect(response.text).toContain("await attributionProofPromise");
    expect(response.text).toContain('credentials:"same-origin"');
    expect(response.text).not.toContain("Promise.resolve(attributionProofPromise).then");
    expect(response.text).toContain("storefront-deposit-v1");
    expect(response.text).toContain("ثبت سفارش و کارمزد خدمات رینوویکس");
    expect(response.text).toContain("کارمزد خدمات ثبت سفارش رینوویکس برابر ۷٪ مبلغ کالاهاست.");


    expect(response.text).toContain("فروشنده ۹۳٪ باقیمانده مبلغ کالا را مستقیماً از خریدار دریافت می‌کند.");

    expect(response.text).not.toContain("پرداخت فقط هنگام تحویل");
  });

  it("HTML-escapes seller-controlled storefront and product content before rendering", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const storefront = {
      slug: "atelier",
      name: '<img src=x onerror="alert(1)">',
      businessDescription: '<script>window.pwned=true</script>',
      products: [{
        productId: "00000000-0000-4000-8000-000000000002",
        name: '<svg onload="alert(2)">',
        description: '<iframe src="javascript:alert(3)"></iframe>',
        priceMinorUnits: "1200000",
        currencyCode: "IRR",
        currencyMinorUnitExponent: 0
      }]
    };
    const query = vi.fn().mockResolvedValue({ rows: [{ storefront }] });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const response = await request(app).get("/").set("Host", "atelier.rinovyx.ir");

    expect(response.status).toBe(200);
    expect(response.text).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(response.text).toContain("&lt;script&gt;window.pwned=true&lt;/script&gt;");
    expect(response.text).toContain("&lt;svg onload=&quot;alert(2)&quot;&gt;");
    expect(response.text).toContain("&lt;iframe src=&quot;javascript:alert(3)&quot;&gt;&lt;/iframe&gt;");
    expect(response.text).not.toContain('<script>window.pwned=true</script>');
    expect(response.text).not.toContain('<svg onload="alert(2)">');
  });

  it("serves only published storefront data resolved from the direct Host header", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const storefront = {
      slug: "atelier",
      name: "Atelier",
      businessCity: "تهران",
      publicBusinessEmail: "hello@example.com",
      publicBusinessPhone: "+989121234567",
      websiteUrl: "https://atelier.example.com",
      currencyCode: "IRR",
      currencyMinorUnitExponent: 0,
      products: [{ productId: "product-1", name: "Handmade item", priceMinorUnits: "1200000" }]
    };
    const query = vi.fn().mockResolvedValue({ rows: [{ storefront }] });
    const router = createRinovyxPublicStorefrontRouter({ query } as unknown as Pool);
    const app = createApiApp({ publicRouter: router });

    const response = await request(app)
      .get("/api/public/storefront")
      .set("Host", "atelier.rinovyx.ir")
      .set("X-Forwarded-Host", "attacker.rinovyx.ir");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ storefront: {
      slug: "atelier", name: "Atelier", businessCity: "تهران", currencyCode: "IRR", currencyMinorUnitExponent: 0,
      products: [{ productId: "product-1", name: "Handmade item", priceMinorUnits: "1200000" }]
    } });
    expect(response.body.storefront).not.toHaveProperty("publicBusinessEmail");
    expect(response.body.storefront).not.toHaveProperty("publicBusinessPhone");
    expect(response.body.storefront).not.toHaveProperty("websiteUrl");
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(query).toHaveBeenCalledWith(
      "SELECT public.rinovyx_get_public_storefront($1) AS storefront",
      ["atelier"]
    );
  });

  it("does not trust forwarded host values or resolve reserved platform labels", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const [forwarded, reserved] = await Promise.all([
      request(app).get("/api/public/storefront")
        .set("Host", "attacker.example")
        .set("X-Forwarded-Host", "atelier.rinovyx.ir"),
      request(app).get("/api/public/storefront").set("Host", "api.rinovyx.ir")
    ]);

    expect(forwarded.status).toBe(404);
    expect(reserved.status).toBe(404);
    expect(query).not.toHaveBeenCalled();
  });

  it("issues an opaque, hashed, tenant-resolved referral proof without analytics consent", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const query = vi.fn().mockResolvedValue({ rows: [{ issued: true }] });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const response = await request(app)
      .post("/api/public/storefront/attribution-proof")
      .set("Host", "atelier.rinovyx.ir")
      .set("X-Forwarded-Proto", "https")
      .send({ referralCode: "ABCDEF0123456789" });

    expect(response.status).toBe(201);
    expect(response.body.proof).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["referrer-policy"]).toBe("no-referrer");
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0]?.[0]).toContain("rinovyx_issue_storefront_attribution_proof_with_continuity");
    expect(query.mock.calls[0]?.[1]?.[0]).toBe("atelier");
    expect(query.mock.calls[0]?.[1]?.[1]).toBe("ABCDEF0123456789");
    expect(query.mock.calls[0]?.[1]?.[2]).toMatch(/^[a-f0-9]{64}$/u);
    expect(query.mock.calls[0]?.[1]?.[2]).not.toBe(response.body.proof);
    const setCookie = response.headers["set-cookie"]?.[0] ?? "";
    const visitorMatch = /^rvx_attribution_visitor=([A-Za-z0-9_-]{43});/u.exec(setCookie);
    expect(visitorMatch?.[1]).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(JSON.stringify(response.body)).not.toContain(visitorMatch![1]!);
    const nonCookieHeaders = Object.fromEntries(
      Object.entries(response.headers).filter(([name]) => name.toLowerCase() !== "set-cookie")
    );
    expect(JSON.stringify(nonCookieHeaders)).not.toContain(visitorMatch![1]!);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Secure");
    expect(setCookie).toContain("Path=/api/public/storefront");
    expect(setCookie).not.toContain("Domain=");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).toContain("Max-Age=2592000");
    expect(query.mock.calls[0]?.[1]?.[3]).toBe(
      createHash("sha256").update(visitorMatch![1]!, "utf8").digest("hex")
    );
  });

  it("reuses and refreshes the same opaque host-only visitor cookie on repeat referral visits", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const query = vi.fn().mockResolvedValue({ rows: [{ issued: true }] });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const first = await request(app)
      .post("/api/public/storefront/attribution-proof")
      .set("Host", "atelier.rinovyx.ir")
      .send({ referralCode: "ABCDEF0123456789" });
    const firstCookie = first.headers["set-cookie"]?.[0] ?? "";
    const visitorMatch = /^rvx_attribution_visitor=([A-Za-z0-9_-]{43});/u.exec(firstCookie);
    expect(visitorMatch?.[1]).toBeTruthy();

    const second = await request(app)
      .post("/api/public/storefront/attribution-proof")
      .set("Host", "atelier.rinovyx.ir")
      .set("Cookie", "rvx_attribution_visitor=" + visitorMatch![1])
      .send({ referralCode: "ABCDEF0123456789" });

    expect(second.status).toBe(201);
    expect(second.headers["set-cookie"]?.[0]).toContain("rvx_attribution_visitor=" + visitorMatch![1]);
    expect(query).toHaveBeenCalledTimes(2);
    const expectedDigest = createHash("sha256").update(visitorMatch![1]!, "utf8").digest("hex");
    expect(query.mock.calls[0]?.[1]?.[3]).toBe(expectedDigest);
    expect(query.mock.calls[1]?.[1]?.[3]).toBe(expectedDigest);
    expect(second.body.proof).not.toBe(first.body.proof);
  });

  it("does not issue attribution proofs for invalid referrals or unknown stores", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const [badCode, badHost] = await Promise.all([
      request(app).post("/api/public/storefront/attribution-proof")
        .set("Host", "atelier.rinovyx.ir").send({ referralCode: "../../admin" }),
      request(app).post("/api/public/storefront/attribution-proof")
        .set("Host", "attacker.example").send({ referralCode: "ABCDEF0123456789" })
    ]);
    expect(badCode.status).toBe(404);
    expect(badHost.status).toBe(404);
    expect(query).not.toHaveBeenCalled();
  });

  it("records a consented deposit order intent with server-calculated immutable deposit amounts", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const orderId = "00000000-0000-4000-8000-000000000099";
    const attributionProof = "A".repeat(43);
    const query = vi.fn()
      .mockResolvedValueOnce({
        rows: [{ result: { orderId, replayed: false, productTotalMinorUnits: 1000000, depositMinorUnits: 70000, sellerRemainingMinorUnits: 930000, currencyCode: "IRR", currencyMinorUnitExponent: 0, ratePolicyVersion: "rinovyx-flat-7-percent-eight-categories-v1", depositLines: [{ productId: "00000000-0000-4000-8000-000000000002", productName: "Product", quantity: 1, lineTotalMinorUnits: 1000000, rateBps: 700, depositMinorUnits: 70000, sellerRemainingMinorUnits: 930000 }] } }]
      })
      .mockResolvedValueOnce({ rows: [{ issued: true }] });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const visitorKey = "B".repeat(43);

    const response = await request(app)
      .post("/api/public/storefront/orders")
      .set("Host", "atelier.rinovyx.ir")
      .set("Cookie", "rvx_attribution_visitor=" + visitorKey)
      .send({
        name: "Buyer",
        phone: "+44123456789",
        address: "خیابان نمونه، پلاک ۱۲",
        postalCode: "1234567890",
        email: "buyer@example.com",
        notes: "Please contact me",
        items: [{ productId: "00000000-0000-4000-8000-000000000002", quantity: 1 }],
        idempotencyKey: "order-intent-key-000001",
        termsVersion: "storefront-deposit-v1",
        termsAccepted: true,
        shareContactWithSeller: true,
        attributionProof
      });

    expect(response.status).toBe(201);
    expect(response.body).toEqual({
      orderId,
      status: "payment_not_enabled",
      depositPaymentRequiredThroughRinovyx: true,
      buyerPaysSellerDirectly: true,
      productTotalMinorUnits: 1000000,
      depositMinorUnits: 70000,
      sellerRemainingMinorUnits: 930000,
      currencyCode: "IRR",
      currencyMinorUnitExponent: 0,
      depositLines: [{
        productId: "00000000-0000-4000-8000-000000000002",
        productName: "Product",
        quantity: 1,
        lineTotalMinorUnits: 1000000,
        depositMinorUnits: 70000,
        sellerRemainingMinorUnits: 930000
      }],
      deliveryConfirmationToken: expect.stringMatching(/^[a-f0-9]{64}$/u),
      replayed: false
    });
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[1]?.[0]).toContain("rinovyx_issue_buyer_delivery_confirmation");
    expect(query.mock.calls[1]?.[1]?.[0]).toBe(orderId);
    expect(query.mock.calls[1]?.[1]?.[1]).toBe("order-intent-key-000001");
    expect(query.mock.calls[1]?.[1]?.[2]).toEqual(
      createHash("sha256").update(response.body.deliveryConfirmationToken, "utf8").digest()
    );
    expect(query.mock.calls[1]?.[1]).not.toContain(response.body.deliveryConfirmationToken);
    expect(query.mock.calls[0]?.[0]).toContain("rinovyx_submit_storefront_order_intent_with_attribution");
    expect(query.mock.calls[0]?.[1]?.[0]).toBe("atelier");
    expect(query.mock.calls[0]?.[1]?.[1]).toMatch(/^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]+$/u);
    expect(query.mock.calls[0]?.[1]?.[1]).not.toBe("Buyer");
    expect(query.mock.calls[0]?.[1]?.[2]).toMatch(/^v1\./u);
    expect(query.mock.calls[0]?.[1]?.[3]).toMatch(/^v1\./u);
    expect(query.mock.calls[0]?.[1]?.[4]).toMatch(/^v1\./u);
    expect(query.mock.calls[0]?.[1]?.[5]).toMatch(/^v1\./u);
    expect(query.mock.calls[0]?.[1]?.[6]).toMatch(/^v1\./u);
    expect(query.mock.calls[0]?.[1]?.[7]).toContain("productId");
    expect(query.mock.calls[0]?.[1]?.[10]).toBe("storefront-deposit-v1");
    expect(query.mock.calls[0]?.[1]?.[11]).toBe(true);
    expect(query.mock.calls[0]?.[1]?.[12]).toBe(
      createHash("sha256").update(attributionProof, "utf8").digest("hex")
    );
    expect(query.mock.calls[0]?.[1]?.[13]).toBe(
      createHash("sha256").update(visitorKey, "utf8").digest("hex")
    );
  });

  it("never logs the raw visitor cookie when an order-intent database result is malformed", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const visitorKey = "L".repeat(43);
    const query = vi.fn().mockResolvedValue({
      rows: [{ result: { visitorKey } }]
    });
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const response = await request(app)
      .post("/api/public/storefront/orders")
      .set("Host", "atelier.rinovyx.ir")
      .set("Cookie", "rvx_attribution_visitor=" + visitorKey)
      .send({
        name: "Buyer",
        phone: "+44123456789",
        address: "Sample address",
        postalCode: "1234567890",
        email: "buyer@example.com",
        notes: "Please contact me",
        items: [{ productId: "00000000-0000-4000-8000-000000000002", quantity: 1 }],
        idempotencyKey: "order-intent-log-redaction-0001",
        termsVersion: "storefront-deposit-v1",
        termsAccepted: true,
        shareContactWithSeller: true
      });

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "order_intent_unavailable" });
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain(visitorKey);
  });

  it("returns a server-calculated deposit quote without creating an order", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const rawQuote = {
      productTotalMinorUnits: 1000000,
      depositMinorUnits: 70000,
      sellerRemainingMinorUnits: 930000,
      currencyCode: "IRR",
      currencyMinorUnitExponent: 0,
      ratePolicyVersion: "rinovyx-flat-7-percent-eight-categories-v1",
      depositLines: [{
        productId: "00000000-0000-4000-8000-000000000002",
        productName: "Product",
        quantity: 1,
        lineTotalMinorUnits: 1000000,
        rateBps: 700,
        depositMinorUnits: 70000,
        sellerRemainingMinorUnits: 930000
      }]
    };
    const quote = {
      productTotalMinorUnits: 1000000,
      depositMinorUnits: 70000,
      sellerRemainingMinorUnits: 930000,
      currencyCode: "IRR",
      currencyMinorUnitExponent: 0,
      depositLines: [{
        productId: "00000000-0000-4000-8000-000000000002",
        productName: "Product",
        quantity: 1,
        lineTotalMinorUnits: 1000000,
        depositMinorUnits: 70000,
        sellerRemainingMinorUnits: 930000
      }]
    };
    const query = vi.fn().mockResolvedValue({ rows: [{ quote: rawQuote }] });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const response = await request(app)
      .post("/api/public/storefront/deposit-quote")
      .set("Host", "atelier.rinovyx.ir")
      .send({ items: [{ productId: "00000000-0000-4000-8000-000000000002", quantity: 1 }] });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ quote });
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0]?.[0]).toContain("rinovyx_quote_public_storefront_deposit");
    expect(query.mock.calls[0]?.[1]).toEqual([
      "atelier",
      JSON.stringify([{ productId: "00000000-0000-4000-8000-000000000002", quantity: 1 }])
    ]);
  });

  it("blocks deposit quotes until the seller accepts the currently published contract and rate policy", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const databaseError = Object.assign(
      new Error("Store has not accepted the currently published V1 deposit seller terms"),
      { code: "23514" }
    );
    const query = vi.fn().mockRejectedValue(databaseError);
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const response = await request(app)
      .post("/api/public/storefront/deposit-quote")
      .set("Host", "atelier.rinovyx.ir")
      .send({ items: [{ productId: "00000000-0000-4000-8000-000000000002", quantity: 1 }] });

    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: "seller_deposit_terms_not_accepted" });
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("rejects duplicate product UUIDs regardless of hexadecimal case before querying the database", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const response = await request(app)
      .post("/api/public/storefront/deposit-quote")
      .set("Host", "atelier.rinovyx.ir")
      .send({ items: [
        { productId: "00000000-0000-4000-8000-000000000002", quantity: 1 },
        { productId: "00000000-0000-4000-8000-000000000002".toUpperCase(), quantity: 2 }
      ] });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_deposit_quote_items" });
    expect(query).not.toHaveBeenCalled();
  });

  it("maps an invalid, expired or already-consumed seller referral proof to a safe denial", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const databaseError = Object.assign(new Error("seller referral proof rejected"), { code: "42501" });
    const query = vi.fn().mockRejectedValue(databaseError);
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const response = await request(app)
      .post("/api/public/storefront/orders")
      .set("Host", "atelier.rinovyx.ir")
      .send({
        name: "Buyer",
        phone: "+44123456789",
        address: "خیابان نمونه، پلاک ۱۲",
        items: [{ productId: "00000000-0000-4000-8000-000000000002", quantity: 1 }],
        idempotencyKey: "order-intent-key-000011",
        termsVersion: "storefront-deposit-v1",
        termsAccepted: true,
        shareContactWithSeller: true,
        attributionProof: "A".repeat(43)
      });
    expect(response.status).toBe(403);
    expect(response.body).toEqual({ error: "seller_social_referral_invalid_or_expired" });
  });

  it("fails closed when buyer contact encryption is not configured", async () => {
    delete process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY;
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const response = await request(app)
      .post("/api/public/storefront/orders")
      .set("Host", "atelier.rinovyx.ir")
      .send({
        name: "Buyer",
        phone: "+44123456789",
        address: "خیابان نمونه، پلاک ۱۲",
        items: [{ productId: "00000000-0000-4000-8000-000000000002", quantity: 1 }],
        idempotencyKey: "order-intent-key-000004",
        termsVersion: "storefront-deposit-v1",
        termsAccepted: true,
        shareContactWithSeller: true,
      attributionProof: "A".repeat(43)
      });
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "buyer_contact_encryption_unavailable" });
    expect(query).not.toHaveBeenCalled();
  });

  it("records valid order intents with unknown provenance when attribution proof is missing or malformed", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const orderOutcome = {
      orderId: "00000000-0000-4000-8000-000000000099",
      replayed: false,
      productTotalMinorUnits: 1000000,
      depositMinorUnits: 70000,
      sellerRemainingMinorUnits: 930000,
      currencyCode: "IRR",
      currencyMinorUnitExponent: 0,
      ratePolicyVersion: "rinovyx-flat-7-percent-eight-categories-v1",
      depositLines: [{
        productId: "00000000-0000-4000-8000-000000000002",
        productName: "Product",
        quantity: 1,
        lineTotalMinorUnits: 1000000,
        rateBps: 700,
        depositMinorUnits: 70000,
        sellerRemainingMinorUnits: 930000
      }]
    };
    const query = vi.fn().mockImplementation((sql: string) =>
      Promise.resolve(String(sql).includes("rinovyx_issue_buyer_delivery_confirmation")
        ? { rows: [{ issued: true }] }
        : { rows: [{ result: orderOutcome }] })
    );
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const common = {
      name: "Buyer",
      phone: "+44123456789",
      address: "خیابان نمونه، پلاک ۱۲",
      items: [{ productId: "00000000-0000-4000-8000-000000000002", quantity: 1 }],
      termsVersion: "storefront-deposit-v1",
      termsAccepted: true,
      shareContactWithSeller: true
    };

    const missing = await request(app).post("/api/public/storefront/orders")
      .set("Host", "atelier.rinovyx.ir")
      .send({ ...common, idempotencyKey: "order-intent-key-000010" });
    const malformed = await request(app).post("/api/public/storefront/orders")
      .set("Host", "atelier.rinovyx.ir")
      .send({ ...common, idempotencyKey: "order-intent-key-000011", attributionProof: "not-a-proof" });
    const expiredOrReplayed = await request(app).post("/api/public/storefront/orders")
      .set("Host", "atelier.rinovyx.ir")
      .send({
        ...common,
        idempotencyKey: "order-intent-key-000012",
        attributionProof: "A".repeat(43)
      });
    const visitorKey = "C".repeat(43);
    const continuity = await request(app).post("/api/public/storefront/orders")
      .set("Host", "atelier.rinovyx.ir")
      .set("Cookie", "rvx_attribution_visitor=" + visitorKey)
      .send({ ...common, idempotencyKey: "order-intent-key-000013" });

    expect(missing.status).toBe(201);
    expect(malformed.status).toBe(201);
    expect(expiredOrReplayed.status).toBe(201);
    expect(continuity.status).toBe(201);
    expect(missing.body.orderId).toBe(orderOutcome.orderId);
    expect(malformed.body.orderId).toBe(orderOutcome.orderId);
    expect(expiredOrReplayed.body.orderId).toBe(orderOutcome.orderId);
    expect(query).toHaveBeenCalledTimes(8);
    expect(query.mock.calls[0]?.[1]?.[12]).toBe("");
    expect(query.mock.calls[2]?.[1]?.[12]).toBe("");
    expect(query.mock.calls[4]?.[1]?.[12]).toBe(
      createHash("sha256").update("A".repeat(43), "utf8").digest("hex")
    );
    expect(query.mock.calls[0]?.[1]?.[13]).toBe("");
    expect(query.mock.calls[2]?.[1]?.[13]).toBe("");
    expect(query.mock.calls[4]?.[1]?.[13]).toBe("");
    expect(query.mock.calls[6]?.[1]?.[12]).toBe("");
    expect(query.mock.calls[6]?.[1]?.[13]).toBe(
      createHash("sha256").update(visitorKey, "utf8").digest("hex")
    );
    expect(query.mock.calls[1]?.[0]).toContain("rinovyx_issue_buyer_delivery_confirmation");
    expect(query.mock.calls[3]?.[0]).toContain("rinovyx_issue_buyer_delivery_confirmation");
    expect(query.mock.calls[5]?.[0]).toContain("rinovyx_issue_buyer_delivery_confirmation");
    expect(query.mock.calls[7]?.[0]).toContain("rinovyx_issue_buyer_delivery_confirmation");
  });


  it("does not log a raw visitor cookie when the order database result is malformed", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const visitorKey = "D".repeat(43);
    const query = vi.fn().mockResolvedValue({
      rows: [{ result: { orderId: "invalid-order-result", rawVisitorKey: visitorKey } }],
      rowCount: 1
    });
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const response = await request(app)
      .post("/api/public/storefront/orders")
      .set("Host", "atelier.rinovyx.ir")
      .set("Cookie", "rvx_attribution_visitor=" + visitorKey)
      .send({
        name: "Buyer",
        phone: "+44123456789",
        address: "خیابان نمونه، پلاک ۱۲",
        items: [{ productId: "00000000-0000-4000-8000-000000000002", quantity: 1 }],
        idempotencyKey: "order-intent-key-000014",
        termsVersion: "storefront-deposit-v1",
        termsAccepted: true,
        shareContactWithSeller: true
      });

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "order_intent_unavailable" });
    expect(query).toHaveBeenCalledOnce();
    expect(query.mock.calls[0]?.[1]?.[13]).toBe(
      createHash("sha256").update(visitorKey, "utf8").digest("hex")
    );
    expect(query.mock.calls[0]?.[1]).not.toContain(visitorKey);
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain(visitorKey);
    expect(JSON.stringify(response.body)).not.toContain(visitorKey);
  });

  it("rejects an empty order intent before database access", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const response = await request(app)
      .post("/api/public/storefront/orders")
      .set("Host", "atelier.rinovyx.ir")
      .send({});

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_order_intent_or_required_consent_missing" });
    expect(query).not.toHaveBeenCalled();
  });

  it("requires a delivery phone and address before writing a storefront order", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const common = {
      name: "Buyer",
      items: [{ productId: "00000000-0000-4000-8000-000000000002", quantity: 1 }],
      idempotencyKey: "order-intent-key-000007",
      termsVersion: "storefront-deposit-v1",
      termsAccepted: true,
      shareContactWithSeller: true,
      attributionProof: "A".repeat(43)
    };
    const missingAddress = await request(app).post("/api/public/storefront/orders")
      .set("Host", "atelier.rinovyx.ir").send({ ...common, phone: "+44123456789" });
    const missingPhone = await request(app).post("/api/public/storefront/orders")
      .set("Host", "atelier.rinovyx.ir").send({ ...common, address: "خیابان نمونه، پلاک ۱۲" });

    expect(missingAddress.status).toBe(400);
    expect(missingPhone.status).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });

  it("returns the original order id for an idempotent replay", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const orderId = "00000000-0000-4000-8000-000000000099";
    const query = vi.fn()
      .mockResolvedValueOnce({
        rows: [{ result: { orderId, replayed: true, productTotalMinorUnits: 1000000, depositMinorUnits: 70000, sellerRemainingMinorUnits: 930000, currencyCode: "IRR", currencyMinorUnitExponent: 0, ratePolicyVersion: "rinovyx-flat-7-percent-eight-categories-v1", depositLines: [{ productId: "00000000-0000-4000-8000-000000000002", productName: "Product", quantity: 1, lineTotalMinorUnits: 1000000, rateBps: 700, depositMinorUnits: 70000, sellerRemainingMinorUnits: 930000 }] } }]
      })
      .mockResolvedValueOnce({ rows: [{ issued: true }] });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const response = await request(app)
      .post("/api/public/storefront/orders")
      .set("Host", "atelier.rinovyx.ir")
      .send({
        name: "Buyer",
        phone: "+44123456789",
        address: "خیابان نمونه، پلاک ۱۲",
        items: [{ productId: "00000000-0000-4000-8000-000000000002", quantity: 1 }],
        idempotencyKey: "order-intent-key-000003",
        termsVersion: "storefront-deposit-v1",
        termsAccepted: true,
        shareContactWithSeller: true,
      attributionProof: "A".repeat(43)
      });
    expect(response.status, JSON.stringify({ body: response.body, queryCalls: query.mock.calls.length })).toBe(200);
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[1]?.[0]).toContain("rinovyx_issue_buyer_delivery_confirmation");
    expect(query.mock.calls[1]?.[1]?.[0]).toBe(orderId);
    expect(response.body.deliveryConfirmationToken).toMatch(/^[a-f0-9]{64}$/u);
    expect(response.body.replayed).toBe(true);
    expect(response.body.orderId).toBe(orderId);
  });

  it("requires explicit deposit terms and seller contact-sharing consent", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const response = await request(app)
      .post("/api/public/storefront/orders")
      .set("Host", "atelier.rinovyx.ir")
      .send({
        name: "Buyer",
        phone: "+44123456789",
        address: "خیابان نمونه، پلاک ۱۲",
        items: [{ productId: "00000000-0000-4000-8000-000000000002", quantity: 1 }],
        idempotencyKey: "order-intent-key-000002",
        termsVersion: "storefront-deposit-v1",
        termsAccepted: true,
        shareContactWithSeller: false,
        attributionProof: "A".repeat(43)
      });
    expect(response.status).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });

  it("rejects storefront order submission on an unassigned host", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const response = await request(app)
      .post("/api/public/storefront/orders")
      .set("Host", "attacker.example")
      .send({ name: "Buyer" });

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "storefront_not_found" });
    expect(query).not.toHaveBeenCalled();
  });


  it("records a consented, pseudonymous landing event and never stores the raw visitor key", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    process.env.RINOVYX_GROWTH_VISITOR_HMAC_KEY = "ab".repeat(32);
    const query = vi.fn().mockResolvedValue({ rows: [{ recorded: true }] });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const visitorKey = "A".repeat(43);
    const response = await request(app)
      .post("/api/public/growth/landing?rvx_ref=ABCDEF0123456789")
      .set("Host", "atelier.rinovyx.ir")
      .send({
        eventId: "00000000-0000-4000-8000-000000000009",
        visitorKey,
        analyticsConsent: true,
        landingPath: "/products/item"
      });

    expect(response.status).toBe(202);
    expect(response.body).toEqual({ accepted: true });
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["referrer-policy"]).toBe("no-referrer");
    expect(query).toHaveBeenCalledWith(
      "SELECT public.rinovyx_record_public_growth_touch($1, $2, $3::uuid, $4, $5) AS recorded",
      [
        "atelier", "ABCDEF0123456789", "00000000-0000-4000-8000-000000000009",
        expect.stringMatching(/^[a-f0-9]{64}$/u), "/products/item"
      ]
    );
    expect(query.mock.calls[0]?.[1]).not.toContain(visitorKey);
    delete process.env.RINOVYX_GROWTH_VISITOR_HMAC_KEY;
  });


  it("serves seller invitation landing only on the platform base domain", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const [valid, spoofed] = await Promise.all([
      request(app).get("/seller/invite?rvx_store=atelier&rvx_ref=ABCDEF0123456789").set("Host", "rinovyx.ir"),
      request(app).get("/seller/invite?rvx_store=atelier&rvx_ref=ABCDEF0123456789").set("Host", "attacker.example")
    ]);
    expect(valid.status).toBe(200);
    expect(valid.headers["cache-control"]).toBe("no-store");
    expect(valid.headers["referrer-policy"]).toBe("no-referrer");
    expect(valid.headers["x-content-type-options"]).toBe("nosniff");
    expect(valid.text).toContain("دعوت فروشنده به RINOVYX");
    expect(valid.text).toContain('href="/auth/login"');
    expect(valid.text).toContain("removeItem(visitorKeyName)");
    expect(spoofed.status).toBe(404);
    expect(query).not.toHaveBeenCalled();
  });

  it("records a seller-invitation landing on the base host only with a valid store slug", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    process.env.RINOVYX_GROWTH_VISITOR_HMAC_KEY = "ab".repeat(32);
    const query = vi.fn().mockResolvedValue({ rows: [{ recorded: true }] });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const response = await request(app)
      .post("/api/public/growth/landing?rvx_ref=ABCDEF0123456789&rvx_store=atelier")
      .set("Host", "rinovyx.ir")
      .send({
        eventId: "00000000-0000-4000-8000-000000000010",
        visitorKey: "B".repeat(43),
        analyticsConsent: true,
        landingPath: "/seller/invite"
      });
    expect(response.status).toBe(202);
    expect(query.mock.calls[0]?.[1]?.[0]).toBe("atelier");
    expect(query.mock.calls[0]?.[1]?.[1]).toBe("ABCDEF0123456789");
  });

  it("rejects tracking without explicit analytics consent or with unknown fields", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    process.env.RINOVYX_GROWTH_VISITOR_HMAC_KEY = "ab".repeat(32);
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const common = {
      eventId: "00000000-0000-4000-8000-000000000009",
      visitorKey: "A".repeat(43),
      landingPath: "/"
    };
    const [noConsent, extraField] = await Promise.all([
      request(app).post("/api/public/growth/landing").set("Host", "atelier.rinovyx.ir")
        .send({ ...common, analyticsConsent: false }),
      request(app).post("/api/public/growth/landing").set("Host", "atelier.rinovyx.ir")
        .send({ ...common, analyticsConsent: true, ipAddress: "192.0.2.1" })
    ]);
    expect(noConsent.status).toBe(400);
    expect(extraField.status).toBe(400);
    expect(query).not.toHaveBeenCalled();
    delete process.env.RINOVYX_GROWTH_VISITOR_HMAC_KEY;
  });

  it("rejects malformed referral codes and fails closed when tracking secret is absent", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    process.env.RINOVYX_GROWTH_VISITOR_HMAC_KEY = "ab".repeat(32);
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const body = {
      eventId: "00000000-0000-4000-8000-000000000009",
      visitorKey: "A".repeat(43),
      analyticsConsent: true,
      landingPath: "/"
    };
    const badCode = await request(app).post("/api/public/growth/landing?rvx_ref=../../admin")
      .set("Host", "atelier.rinovyx.ir").send(body);
    delete process.env.RINOVYX_GROWTH_VISITOR_HMAC_KEY;
    const missingSecret = await request(app).post("/api/public/growth/landing")
      .set("Host", "atelier.rinovyx.ir").send(body);
    expect(badCode.status).toBe(400);
    expect(missingSecret.status).toBe(503);
    expect(query).not.toHaveBeenCalled();
  });

  it("disables the legacy buyer order status token flow under service-fee V1", async () => {
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const response = await request(app)
      .post("/api/public/storefront/orders/status")
      .send({ token: "b".repeat(64) });

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "legacy_buyer_token_flow_not_in_v1" });
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["referrer-policy"]).toBe("no-referrer");
    expect(query).not.toHaveBeenCalled();
  });

  it("strips retired seller delivery deadlines and extensions from the buyer order status", async () => {
    const token = "c".repeat(64);
    const order = {
      orderId: "00000000-0000-4000-8000-000000000050",
      status: "confirmed",
      fulfillmentStatus: "not_started",
      sellerDeliveryDueAt: "2026-12-25T08:00:00.000Z",
      deadlineExtension: { status: "pending", requestId: "00000000-0000-4000-8000-000000000051" },
      items: []
    };
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [{ order_status: order }] })
      .mockResolvedValueOnce({ rows: [{ eligible: true }] });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const response = await request(app)
      .post("/api/public/storefront/orders/current-status")
      .send({ token });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      order: { orderId: order.orderId, status: order.status, fulfillmentStatus: order.fulfillmentStatus, items: [] },
      reviewEligible: true
    });
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["referrer-policy"]).toBe("no-referrer");
    expect(query).toHaveBeenNthCalledWith(
      1,
      "SELECT public.rinovyx_get_public_order_status($1::bytea) AS order_status",
      [createHash("sha256").update(token, "utf8").digest()]
    );
    expect(query).toHaveBeenNthCalledWith(
      2,
      "SELECT public.rinovyx_get_public_order_review_eligibility($1::bytea) AS eligible",
      [createHash("sha256").update(token, "utf8").digest()]
    );
  });

  it("returns the verified-deposit timestamp without the retired seller delivery deadline", async () => {
    const token = "f".repeat(64);
    const order = {
      orderId: "00000000-0000-4000-8000-000000000055",
      status: "draft",
      depositVerifiedAt: "2026-12-22T10:00:00.000Z",
      sellerDeliveryDueAt: "2026-12-25T10:00:00.000Z"
    };
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [{ order_status: order }] })
      .mockResolvedValueOnce({ rows: [{ eligible: false }] });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const response = await request(app)
      .post("/api/public/storefront/orders/current-status")
      .send({ token });

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["referrer-policy"]).toBe("no-referrer");
    expect(response.body).toEqual({
      order: { orderId: order.orderId, status: order.status, depositVerifiedAt: order.depositVerifiedAt },
      reviewEligible: false
    });
    expect(query).toHaveBeenNthCalledWith(
      1,
      "SELECT public.rinovyx_get_public_order_status($1::bytea) AS order_status",
      [createHash("sha256").update(token, "utf8").digest()]
    );
    expect(query).toHaveBeenNthCalledWith(
      2,
      "SELECT public.rinovyx_get_public_order_review_eligibility($1::bytea) AS eligible",
      [createHash("sha256").update(token, "utf8").digest()]
    );
  });

  it("discloses seller phone, email and encrypted delivery address only through a verified order token", async () => {
    const token = "d".repeat(64);
    const addressCiphertext = encryptBuyerContactField("تهران، خیابان نمونه، پلاک ۱۲", "sellerDeliveryAddress");
    const query = vi.fn().mockResolvedValue({
      rows: [{
        contact: {
          city: "تهران",
          phone: "+989121234567",
          email: "seller@example.test",
          websiteUrl: "https://seller.example.test",
          deliveryAddressCiphertext: addressCiphertext
        }
      }]
    });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const response = await request(app)
      .post("/api/public/storefront/orders/seller-contact")
      .send({ token });

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["referrer-policy"]).toBe("no-referrer");
    expect(response.body).toEqual({
      contact: {
        city: "تهران",
        phone: "+989121234567",
        email: "seller@example.test",
        websiteUrl: "https://seller.example.test",
        deliveryAddress: "تهران، خیابان نمونه، پلاک ۱۲"
      }
    });
    expect(query).toHaveBeenCalledWith(
      "SELECT public.rinovyx_get_buyer_seller_contact($1::bytea) AS contact",
      [createHash("sha256").update(token, "utf8").digest()]
    );
  });

  it("withholds seller contact when the order token has no verified deposit", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ contact: null }] });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const response = await request(app)
      .post("/api/public/storefront/orders/seller-contact")
      .send({ token: "e".repeat(64) });

    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: "seller_contact_not_available_until_deposit_verified" });
  });

  it("rejects malformed buyer order status tokens without querying the database", async () => {
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const response = await request(app)
      .post("/api/public/storefront/orders/status")
      .send({ token: "not-a-token", unexpected: true });
    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "legacy_buyer_token_flow_not_in_v1" });
    expect(query).not.toHaveBeenCalled();
  });

  it("uses isolated shared-store namespaces for public endpoint rate limits", async () => {
    const namespaces: string[] = [];
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query: vi.fn() } as unknown as Pool, {
        rateLimitStoreFactory: namespace => {
          namespaces.push(namespace);
          return {
            localKeys: false,
            init: vi.fn(),
            increment: vi.fn().mockResolvedValue({ totalHits: 1, resetTime: new Date(Date.now() + 60_000) }),
            decrement: vi.fn(),
            resetKey: vi.fn()
          } as never;
        }
      })
    });

    expect(app).toBeDefined();
    expect(namespaces.sort()).toEqual([
      "attribution-proof",
      "buyer-deposit-declaration",
      "buyer-payment-instructions",
      "deposit-quote",
      "marketplace-catalogue",
      "order-intent",
      "order-status",
      "platform-deposit-instructions",
      "product-image",
      "receipt-confirmation",
      "receipt-evidence"
    ]);
  });

  it("accepts a bounded buyer delivery response and passes only the token digest to SQL", async () => {
    const token = "a".repeat(64);
    const query = vi.fn().mockResolvedValue({
      rows: [{ result: { status: "objection_open", replayed: false } }]
    });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const response = await request(app)
      .post("/api/public/storefront/orders/delivery-response")
      .send({ token, action: "object_delivery", idempotencyKey: "buyer-response-key-0001" });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "objection_open", replayed: false });
    expect(query).toHaveBeenCalledWith(
      "SELECT public.rinovyx_submit_buyer_delivery_response($1::bytea, $2::text, $3::text) AS result",
      [createHash("sha256").update(token, "utf8").digest(), "object_delivery", "buyer-response-key-0001"]
    );
    expect(JSON.stringify(query.mock.calls)).not.toContain(token);
  });

  it("retires buyer deadline-extension acceptance without database access", async () => {
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const response = await request(app)
      .post("/api/public/storefront/orders/deadline-extension/accept")
      .send({ token: "b".repeat(64), requestId: "00000000-0000-4000-8000-000000000050", idempotencyKey: "buyer-extension-key-0001" });

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "delivery_deadline_management_retired" });
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(query).not.toHaveBeenCalled();
  });

  it("returns a retryable unavailable response when buyer delivery persistence fails", async () => {
    const query = vi.fn().mockRejectedValue(new Error("private database connection detail"));
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const response = await request(app)
      .post("/api/public/storefront/orders/delivery-response")
      .send({ token: "a".repeat(64), action: "confirm_receipt", idempotencyKey: "buyer-response-key-0002" });

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "delivery_response_unavailable" });
    expect(response.text).not.toContain("private database connection detail");
  });

  it("rejects malformed buyer delivery response bodies without database access", async () => {
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const response = await request(app)
      .post("/api/public/storefront/orders/delivery-response")
      .send({ token: "short", action: "confirm_receipt", idempotencyKey: "buyer-response-key-0001" });
    expect(response.status).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });

  it("rejects buyer receipt confirmation and upload under direct-settlement V1", async () => {
    const query = vi.fn();
    const fetcher = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter(
        { query } as unknown as Pool,
        { fetcher: fetcher as unknown as typeof fetch }
      )
    });
    const token = "a".repeat(64);
    const [confirm, upload] = await Promise.all([
      request(app).post("/api/public/storefront/orders/confirm-receipt").send({ token }),
      request(app).post("/api/public/storefront/orders/receipt-evidence")
        .set("Authorization", "Bearer " + token).set("Content-Type", "image/png").send(Buffer.from([1, 2, 3]))
    ]);
    expect(confirm.status).toBe(404);
    expect(upload.status).toBe(404);
    expect(confirm.body).toEqual({ error: "buyer_receipt_evidence_not_in_v1" });
    expect(upload.body).toEqual({ error: "buyer_receipt_evidence_not_in_v1" });
    expect(query).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("does not enumerate legacy buyer status tokens or query the database", async () => {
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const attempts = await Promise.all(Array.from({ length: 11 }, (_, index) =>
      request(app).post("/api/public/storefront/orders/status").send({ token: String(index).padStart(64, "a") })
    ));
    expect(attempts.every(response => response.status === 404)).toBe(true);
    expect(attempts.every(response => response.body.error === "legacy_buyer_token_flow_not_in_v1")).toBe(true);
    expect(query).not.toHaveBeenCalled();
  });

  it("fails closed when the database function cannot be reached", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const query = vi.fn().mockRejectedValue(new Error("database unavailable"));
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const response = await request(app).get("/api/public/storefront").set("Host", "atelier.rinovyx.ir");

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "storefront_unavailable" });
  });

  it("rejects legacy buyer receipt evidence reads without database or storage access", async () => {
    const query = vi.fn();
    const fetcher = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter(
        { query } as unknown as Pool,
        { fetcher: fetcher as unknown as typeof fetch }
      )
    });
    const response = await request(app)
      .get("/api/public/storefront/orders/receipt-evidence/00000000-0000-4000-8000-000000000003")
      .set("Authorization", "Bearer " + "b".repeat(64));
    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "buyer_receipt_evidence_not_in_v1" });
    expect(query).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("serves a published product image through the private-storage proxy with integrity checks", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const imageBytes = Buffer.from([0xff, 0xd8, 0xff, 0x01, 0x02]);
    const digest = createHash("sha256").update(imageBytes).digest();
    const query = vi.fn().mockResolvedValue({ rows: [{
      object_key: "product-images/private-object",
      content_type: "image/jpeg",
      byte_size: imageBytes.length,
      sha256: digest
    }] });
    const storage = { createDownloadUrl: vi.fn(() => ({
      url: "https://private-storage.example/signed-image",
      expiresAt: "2026-12-18T00:00:00.000Z"
    })) };
    const fetcher = vi.fn(async () => new Response(imageBytes, {
      status: 200,
      headers: { "content-type": "image/jpeg", "content-length": String(imageBytes.length) }
    }));
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter(
        { query } as unknown as Pool,
        { productImageStorage: storage as never, fetcher: fetcher as unknown as typeof fetch }
      )
    });
    const productId = "00000000-0000-4000-8000-000000000002";
    const response = await request(app)
      .get("/api/public/storefront/products/" + productId + "/image")
      .set("Host", "atelier.rinovyx.ir");

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("image/jpeg");
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(Buffer.from(response.body)).toEqual(imageBytes);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("public.rinovyx_get_public_product_image"), ["atelier", productId]);
    expect(storage.createDownloadUrl).toHaveBeenCalledWith("product-images/private-object", 60);
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("serves a verified product image through the marketplace base host without exposing storage URLs", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const imageBytes = Buffer.from([0xff, 0xd8, 0xff, 0x03, 0x04]);
    const digest = createHash("sha256").update(imageBytes).digest();
    const query = vi.fn().mockResolvedValue({ rows: [{
      object_key: "product-images/marketplace-private-object",
      content_type: "image/jpeg",
      byte_size: imageBytes.length,
      sha256: digest
    }] });
    const storage = { createDownloadUrl: vi.fn(() => ({
      url: "https://private-storage.example/marketplace-signed-image",
      expiresAt: "2026-12-19T00:00:00.000Z"
    })) };
    const fetcher = vi.fn(async () => new Response(imageBytes, {
      status: 200,
      headers: { "content-type": "image/jpeg", "content-length": String(imageBytes.length) }
    }));
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter(
        { query } as unknown as Pool,
        { productImageStorage: storage as never, fetcher: fetcher as unknown as typeof fetch }
      )
    });
    const productId = "00000000-0000-4000-8000-000000000002";
    const response = await request(app)
      .get("/api/public/marketplace/stores/atelier/products/" + productId + "/image")
      .set("Host", "rinovyx.ir");

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("image/jpeg");
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(Buffer.from(response.body)).toEqual(imageBytes);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("public.rinovyx_get_public_product_image"),
      ["atelier", productId]
    );
    expect(storage.createDownloadUrl).toHaveBeenCalledWith("product-images/marketplace-private-object", 60);
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("rejects public product image metadata above the 10 MiB per-file ceiling before storage access", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const query = vi.fn().mockResolvedValue({ rows: [{
      object_key: "product-images/oversized-private-object",
      content_type: "image/png",
      byte_size: 10 * 1024 * 1024 + 1,
      sha256: Buffer.alloc(32, 7)
    }] });
    const storage = { createDownloadUrl: vi.fn() };
    const fetcher = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter(
        { query } as unknown as Pool,
        { productImageStorage: storage as never, fetcher: fetcher as unknown as typeof fetch }
      )
    });
    const response = await request(app)
      .get("/api/public/storefront/products/00000000-0000-4000-8000-000000000002/image")
      .set("Host", "atelier.rinovyx.ir");
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "public_product_image_unavailable" });
    expect(storage.createDownloadUrl).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("does not expose a product image when its storefront or product is not publicly eligible", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const query = vi.fn().mockResolvedValue({ rows: [] });
    const fetcher = vi.fn();
    const storage = { createDownloadUrl: vi.fn() };
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter(
        { query } as unknown as Pool,
        { productImageStorage: storage as never, fetcher: fetcher as unknown as typeof fetch }
      )
    });
    const response = await request(app)
      .get("/api/public/storefront/products/00000000-0000-4000-8000-000000000002/image")
      .set("Host", "atelier.rinovyx.ir");

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "product_image_not_found" });
    expect(fetcher).not.toHaveBeenCalled();
    expect(storage.createDownloadUrl).not.toHaveBeenCalled();
  });

  it("does not expose a storage URL when private product image storage is unconfigured", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool, { productImageStorage: null })
    });
    const response = await request(app)
      .get("/api/public/storefront/products/00000000-0000-4000-8000-000000000002/image")
      .set("Host", "atelier.rinovyx.ir");
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "public_product_image_unavailable" });
    expect(query).not.toHaveBeenCalled();
  });


  it("returns the configured storefront base domain only to the trusted marketplace host", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "staging.rinovyx.example";
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query: vi.fn() } as unknown as Pool)
    });

    const trusted = await request(app)
      .get("/api/public/marketplace/config")
      .set("Host", "staging.rinovyx.example");
    const untrusted = await request(app)
      .get("/api/public/marketplace/config")
      .set("Host", "attacker.example")
      .set("X-Forwarded-Host", "staging.rinovyx.example");

    expect(trusted.status).toBe(200);
    expect(trusted.body).toEqual({ baseDomain: "staging.rinovyx.example" });
    expect(trusted.headers["cache-control"]).toBe("no-store");
    expect(untrusted.status).toBe(404);
    expect(untrusted.body).toEqual({ error: "marketplace_config_not_found" });
  });

  it("returns a bounded cross-store public catalogue from the marketplace host", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const catalogue = {
      items: [{
        productId: "00000000-0000-4000-8000-000000000002",
        name: "شمع دست‌ساز",
        description: "شمع معطر",
        categoryCode: "handicrafts_art",
        priceMinorUnits: "1200000",
        currencyCode: "IRR",
        currencyMinorUnitExponent: 0,
        storeSlug: "atelier",
        storeName: "کارگاه آتلیه"
      }],
      total: 1,
      limit: 12,
      offset: 0,
      categories: ["handicrafts_art"]
    };
    const query = vi.fn().mockResolvedValue({ rows: [{ catalogue }] });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const response = await request(app)
      .get("/api/public/marketplace/catalogue?q=شمع&category=handicrafts_art&limit=12&offset=0")
      .set("Host", "rinovyx.ir");

    expect(response.status).toBe(200);
    expect(response.body).toEqual(catalogue);
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(query).toHaveBeenCalledWith(
      "SELECT public.rinovyx_get_public_marketplace_catalogue($1, $2, $3, $4) AS catalogue",
      ["شمع", "handicrafts_art", 12, 0]
    );
  });

  it("rate limits public cross-store catalogue reads before database access", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const query = vi.fn().mockResolvedValue({ rows: [{ catalogue: { items: [], total: 0, limit: 24, offset: 0, categories: [] } }] });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const responses = await Promise.all(Array.from({ length: 61 }, () =>
      request(app).get("/api/public/marketplace/catalogue").set("Host", "rinovyx.ir")
    ));

    expect(responses.filter(response => response.status === 200)).toHaveLength(60);
    expect(responses.filter(response => response.status === 429)).toHaveLength(1);
    expect(responses.find(response => response.status === 429)?.body).toEqual({
      error: "marketplace_catalogue_rate_limited"
    });
    expect(query).toHaveBeenCalledTimes(60);
  });

  it("does not expose the cross-store catalogue on an untrusted host", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const response = await request(app)
      .get("/api/public/marketplace/catalogue")
      .set("Host", "attacker.example")
      .set("X-Forwarded-Host", "rinovyx.ir");

    expect(response.status).toBe(404);
    expect(query).not.toHaveBeenCalled();
  });

  it("rejects invalid cross-store catalogue pagination and oversized filters", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const [largePage, longSearch, malformedLimit, repeatedCategory] = await Promise.all([
      request(app).get("/api/public/marketplace/catalogue?limit=500").set("Host", "rinovyx.ir"),
      request(app).get("/api/public/marketplace/catalogue?q=" + "x".repeat(101)).set("Host", "rinovyx.ir"),
      request(app).get("/api/public/marketplace/catalogue?limit=abc").set("Host", "rinovyx.ir"),
      request(app).get("/api/public/marketplace/catalogue?category=food_grocery&category=home_kitchen_decor").set("Host", "rinovyx.ir")
    ]);

    expect(largePage.status).toBe(400);
    expect(longSearch.status).toBe(400);
    expect(malformedLimit.status).toBe(400);
    expect(repeatedCategory.status).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });

});