import { describe, expect, it } from "vitest";
import { Script } from "node:vm";
import request from "supertest";
import { app } from "../../src/api/app.js";

describe("RINOVYX seller panel presentation assets", () => {
  it("loads the isolated seller design system from the dashboard", async () => {
    const page = await request(app).get("/seller");
    expect(page.status).toBe(200);
    expect(page.text).toContain('href="/rinovyx-seller-panel.css"');
    expect(page.text).toContain('src="/rinovyx-seller-navigation.js"');
    expect(page.text).toContain('item.orderOrigin==="storefront"?"مبلغ کالا: ":"مبلغ سفارش: "');
  });


  it("shows a fail-closed seller contract panel and wires OTP-bound acceptance", async () => {
    const page = await request(app).get("/seller");
    expect(page.status).toBe(200);
    expect(page.text).toContain('id="seller-deposit-contract-panel"');
    expect(page.text).toContain('id="seller-deposit-contract-status"');
    expect(page.text).toContain('id="seller-deposit-contract-confirm"');
    expect(page.text).toContain('id="seller-deposit-contract-accept"');
    expect(page.text).toContain('api("/seller/deposit-terms"+query)');
    expect(page.text).toContain('api("/seller/deposit-terms/accept?tenantId="');
    expect(page.text).toContain("verifiedPhoneOtpPhone");
    expect(page.text).toContain("sellerDepositTerms=null");
    expect(page.text).toContain("activePhoneOtpEventId=null");
    expect(page.text).toContain("seller_deposit_contract_not_published");
    expect(page.text).toContain("پذیرش قرارداد تا ثبت احراز هویت مستقل فروشنده فعال نمی‌شود.");
  });

  it("passes order read and update capabilities to the seller navigation layer", async () => {
    const page = await request(app).get("/seller");
    expect(page.status).toBe(200);
    expect(page.text).toContain('option.dataset.canReadOrders = item.capabilities?.canReadOrders === true ? "true" : "false"');
    expect(page.text).toContain('option.dataset.canUpdateOrders = item.capabilities?.canUpdateOrders === true ? "true" : "false"');
  });

  it("renders the seller review inbox and one-time public response controls", async () => {
    const response = await request(app).get("/rinovyx-seller-navigation.js");
    expect(response.status).toBe(200);
    expect(() => new Script(response.text)).not.toThrow();
    expect(response.text).toContain('id = "seller-reviews"');
    expect(response.text).toContain('"/store/reviews?tenantId="');
    expect(response.text).toContain('"/respond?tenantId="');
    expect(response.text).toContain("review.sellerResponse");
    expect(response.text).toContain('if (!hasWorkspaceCapability("canReadOrders"))');
    expect(response.text).toContain('else if (hasWorkspaceCapability("canUpdateOrders"))');
    expect(response.text).toContain('sellerReviewsList?.replaceChildren(create("div", "empty", "برای مشاهده نظرها، ابتدا یک فروشگاه انتخاب کنید."))');
    expect(response.text).toContain("ثبت پاسخ");
    expect(response.text).toContain("فقط سفارش‌هایی که خریدار دریافت کالا را صریحاً تأیید کرده باشد");
  });

  it("passes order read/update capabilities into the seller navigation workspace context", async () => {
    const page = await request(app).get("/seller");
    expect(page.status).toBe(200);
    expect(page.text).toContain('option.dataset.canReadOrders = item.capabilities?.canReadOrders === true ? "true" : "false"');
    expect(page.text).toContain('option.dataset.canUpdateOrders = item.capabilities?.canUpdateOrders === true ? "true" : "false"');
  });

  it("renders one accessible marketplace entry card at the bottom of the seller panel", async () => {
    const page = await request(app).get("/seller");
    expect(page.status).toBe(200);
    const card = page.text.indexOf('id="seller-marketplace-entry"');
    const footer = page.text.indexOf('<footer class="footer">');
    expect(card).toBeGreaterThan(-1);
    expect(footer).toBeGreaterThan(card);
    expect(page.text).toContain('href="/marketplace" aria-label="ورود به بازارچه رینوویکس"');
    expect(page.text).toContain('src="/assets/rinovyx-official-logo.webp"');
    expect(page.text).toContain("بازارچه رینوویکس");
    expect(page.text).toContain("کسب‌وکارهای دوست‌داشتنی، کنار هم.");
    expect(page.text.match(/id="seller-marketplace-entry"/g)).toHaveLength(1);
  });

  it("shows the immediate RINOVYX deposit revenue model without seller delivery deadlines", async () => {
    const page = await request(app).get("/seller");
    expect(page.status).toBe(200);
    expect(page.text).toContain("کارمزد رینوویکس ۷٪");
    expect(page.text).not.toContain("کمیسیون فروشنده");
    expect(page.text).not.toContain("سهم پلتفرم");
    expect(page.text).toContain("پس از تأیید واقعی دریافت توسط مدیر مجاز، فوراً درآمد رینوویکس می‌شود");
    expect(page.text).toContain("مهلت دو ساعته فقط وضعیت عملیاتی سفارش و اعتراض را تغییر می‌دهد");
    expect(page.text).not.toContain("پس از تحویل موفق، بابت کارمزد رینوویکس منظور می‌شود");
    expect(page.text).not.toContain("مهلت تحویل فروشنده");
  });

  it("provides an authenticated logout control wired to the OIDC BFF CSRF boundary", async () => {
    const page = await request(app).get("/seller");
    expect(page.status).toBe(200);
    expect(page.text).toContain('id="auth-entry"');
    expect(page.text).toContain('id="logout-action" type="button" hidden');
    expect(page.text).toContain('fetch("/auth/session"');
    expect(page.text).toContain('fetch("/auth/logout"');
    expect(page.text).toContain('"x-infinyx-csrf": csrfToken');
    expect(page.text).toContain('authenticated = true');
    expect(page.text).toContain('authenticated = false');
  });

  it("serves the official RINOVYX logo as a same-origin WebP asset", async () => {
    const response = await request(app).get("/assets/rinovyx-official-logo.webp");
    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("image/webp");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(Buffer.isBuffer(response.body)).toBe(true);
    expect(response.body.byteLength).toBeGreaterThan(100);
  });

  it("serves the order-support privacy notice only with order-specific consent language", async () => {
    const page = await request(app).get("/order-support");
    expect(page.status).toBe(200);
    expect(page.text).toContain("این صفحه فقط سوابق درخواست را نشان می‌دهد");
    expect(page.text).toContain("فقط طبق رضایت ثبت‌شده و سیاست حریم خصوصی همان سفارش مجاز است");
    expect(page.text).not.toContain("اطلاعات تماس یا نشانی خریدار به فروشنده نمایش داده نمی‌شود");
  });

  it("serves the premium RTL design stylesheet with safe response headers", async () => {
    const response = await request(app).get("/rinovyx-seller-panel.css");
    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("text/css");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.text).toContain("--rvx-bg:#050607");
    expect(response.text).toContain("--rvx-cyan:#12d9ff");
    expect(response.text).toContain(".seller-nav-group");
    expect(response.text).toContain("@media(max-width:820px)");
    expect(response.text).toContain("prefers-reduced-motion:reduce");
    expect(response.text).toContain("color:#08090a!important");
  });

  it("serves marketplace client code that preserves discovered shops across paginated results", async () => {
    const response = await request(app).get("/marketplace.js");
    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("javascript");
    expect(() => new Script(response.text)).not.toThrow();
    expect(response.text).toContain("var total=0,renderedStores=new Set()");
    expect(response.text).toContain("shops.replaceChildren();");
    expect(response.text).toContain("renderedStores.clear();");
    expect(response.text).toContain("!renderedStores.has(item.storeSlug)");
    expect(response.text).toContain("if(!append&&renderedStores.size===0)");
  });

  it("keeps marketplace pagination accessible and offers a manual retry after an append failure", async () => {
    const marketplace = await request(app).get("/marketplace");
    expect(marketplace.status).toBe(200);
    expect(marketplace.text).toContain('id="marketplace-pagination" class="pagination" aria-live="polite"');
    expect(marketplace.text).not.toContain('id="marketplace-pagination" aria-hidden="true"');

    const script = await request(app).get("/marketplace.js");
    expect(script.status).toBe(200);
    expect(() => new Script(script.text)).not.toThrow();
    expect(script.text).toContain("paginationRetryRequired=true");
    expect(script.text).toContain("دوباره تلاش کن");
    expect(script.text).toContain("!paginationRetryRequired&&offset+limit<total");
    expect(script.text).toContain("!loading&&!paginationRetryRequired&&offset+limit<total&&pagination.getBoundingClientRect()");
    expect(script.text).toContain("offset=Math.max(0,offset-limit)");
    expect(script.text).toContain("loadStoreReviewSummary");
    expect(script.text).toContain("/api/public/storefront/reviews/");
  });

  it("retains unique shops across real pagination, resets on search, and retries a failed next page", async () => {
    const response = await request(app).get("/marketplace.js");
    expect(response.status).toBe(200);

    class FakeElement {
      children: FakeElement[] = [];
      listeners: Record<string, (event: any) => void> = {};
      attributes: Record<string, string> = {};
      className = "";
      value = "";
      hidden = false;
      disabled = false;
      href = "";
      rel = "";
      type = "";
      loading = "";
      decoding = "";
      alt = "";
      src = "";
      scrollTop = 0;
      scrollHeight = 0;
      private ownText = "";
      constructor(public tagName = "div") {}
      appendChild(child: FakeElement) { this.children.push(child); return child; }
      replaceChildren(...children: FakeElement[]) { this.children = children; this.ownText = ""; }
      addEventListener(name: string, callback: (event: any) => void) { this.listeners[name] = callback; }
      setAttribute(name: string, value: string) { this.attributes[name] = value; }
      get textContent() { return this.ownText + this.children.map((child) => child.textContent).join(""); }
      set textContent(value: string) { this.ownText = value; this.children = []; }
      getBoundingClientRect() { return { top: 10000 }; }
      focus() {}
      scrollIntoView() {}
    }

    const ids = [
      "marketplace-search", "marketplace-query", "marketplace-products",
      "marketplace-shops", "marketplace-status", "marketplace-categories",
      "marketplace-pagination", "discover"
    ];
    const elements = Object.fromEntries(ids.map((id) => [id, new FakeElement(id)]));
    const requests: string[] = [];
    const queue: Array<{ ok: boolean; data?: any }> = [];
    let observeCallback: ((entries: Array<{ isIntersecting: boolean }>) => void) | undefined;
    class FakeIntersectionObserver {
      constructor(callback: typeof observeCallback) { observeCallback = callback; }
      observe() {}
      unobserve() {}
    }
    const context = {
      document: {
        getElementById: (id: string) => elements[id] || null,
        createElement: (tag: string) => new FakeElement(tag)
      },
      window: { addEventListener() {}, innerHeight: 800 },
      IntersectionObserver: FakeIntersectionObserver,
      AbortController,
      URLSearchParams,
      fetch: (url: string) => {
        if (url.includes("/api/public/storefront/reviews/")) {
          return Promise.resolve({
            ok: true,
            json: async () => ({ aggregate: { averageOverall: 4.7, reviewCount: 5 }, reviews: [] })
          });
        }
        requests.push(url);
        const next = queue.shift();
        if (!next) return Promise.reject(new Error("unexpected request"));
        return next.ok
          ? Promise.resolve({ ok: true, json: async () => next.data })
          : Promise.resolve({ ok: false, json: async () => ({}) });
      }
    };
    const product = (storeSlug: string, suffix: string) => ({
      storeSlug, storeName: storeSlug.toUpperCase(),
      productId: `00000000-0000-4000-8000-0000000000${suffix}`,
      name: `Product ${suffix}`, priceMinorUnits: "1000",
      currencyCode: "EUR", currencyMinorUnitExponent: 2
    });
    const page = (items: any[]) => ({ total: 36, items, categories: [] });
    const settle = async () => { for (let index = 0; index < 10; index++) await Promise.resolve(); };

    queue.push({ ok: true, data: { baseDomain: "rinovyx.test" } });
    queue.push({ ok: false });
    new Script(response.text).runInNewContext(context);
    await settle();
    const initialRetry = elements["marketplace-pagination"].children[0];
    expect(initialRetry.textContent).toBe("دوباره تلاش کن");
    expect(elements["marketplace-pagination"].hidden).toBe(false);

    queue.push({ ok: true, data: page([product("store-a", "01"), product("store-b", "02")]) });
    initialRetry.listeners.click();
    await settle();
    expect(new URL(requests[2], "https://rinovyx.test").searchParams.get("offset")).toBe("0");
    expect(elements["marketplace-shops"].children.map((card) => card.textContent)).toEqual([
      expect.stringContaining("STORE-A"), expect.stringContaining("STORE-B")
    ]);
    expect(elements["marketplace-products"].children[0]?.textContent).toContain("امتیاز خریداران");

    queue.push({ ok: true, data: page([product("store-b", "03"), product("store-c", "04")]) });
    observeCallback?.([{ isIntersecting: true }]);
    await settle();
    expect(new URL(requests[3], "https://rinovyx.test").searchParams.get("offset")).toBe("12");
    expect(elements["marketplace-shops"].children.map((card) => card.textContent)).toEqual([
      expect.stringContaining("STORE-A"), expect.stringContaining("STORE-B"), expect.stringContaining("STORE-C")
    ]);

    queue.push({ ok: true, data: page([product("store-d", "05")]) });
    elements["marketplace-search"].listeners.submit({ preventDefault() {} });
    await settle();
    expect(elements["marketplace-shops"].children.map((card) => card.textContent)).toEqual([
      expect.stringContaining("STORE-D")
    ]);

    queue.push({ ok: false });
    observeCallback?.([{ isIntersecting: true }]);
    await settle();
    expect(elements["marketplace-shops"].children.map((card) => card.textContent)).toEqual([
      expect.stringContaining("STORE-D")
    ]);
    const retry = elements["marketplace-pagination"].children[0];
    expect(retry.textContent).toBe("دوباره تلاش کن");

    queue.push({ ok: true, data: page([product("store-e", "06")]) });
    retry.listeners.click();
    await settle();
    expect(new URL(requests[6], "https://rinovyx.test").searchParams.get("offset")).toBe("12");
    expect(elements["marketplace-shops"].children.map((card) => card.textContent)).toEqual([
      expect.stringContaining("STORE-D"), expect.stringContaining("STORE-E")
    ]);
  });

  it("serves accessible grouped seller navigation and valid JavaScript", async () => {
    const response = await request(app).get("/rinovyx-seller-navigation.js");
    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("application/javascript");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(() => new Script(response.text)).not.toThrow();
    expect(response.text).toContain("roomDefinitions");
    expect(response.text).toContain("seller-room-panel");
    expect(response.text).toContain("sectionRoom");
    for (const room of [
      "room-dashboard", "room-store", "room-customers", "room-orders",
      "room-growth", "room-finance", "room-account"
    ]) expect(response.text).toContain(room);
    expect(response.text).toContain("میزکار");
    expect(response.text).toContain("ویترین و محصولات");
    expect(response.text).toContain("مشتری‌ها و پیگیری");
    expect(response.text).toContain("سفارش‌ها");
    expect(response.text).toContain("رشد و بازاریابی");
    expect(response.text).toContain("مالی و کارمزد رینوویکس");
    expect(response.text).toContain("حساب و تنظیمات");
    expect(response.text).toContain("aria-current");
    expect(response.text).toContain("detectedTimezone");
    expect(response.text).not.toContain("IntersectionObserver");
    expect(response.text).toContain("event.key !== \"Escape\"");
    expect(response.text).toContain("Object.hasOwn(roles, member.role)");
    expect(response.text).not.toContain("innerHTML");
  });

  it("keeps the fixed store currency out of profile update requests", async () => {
    const response = await request(app).get("/rinovyx-seller-navigation.js");
    expect(response.status).toBe(200);
    const profileBody = response.text.match(/const body = \{([\s\S]*?)\n    \};/);
    expect(profileBody).not.toBeNull();
    expect(profileBody?.[1]).not.toContain("currencyCode");
    expect(response.text).toContain("currencyField.readOnly = true");
    expect(response.text).toContain("currencyCode: store.currencyCode");
  });

  it("does not expose retired platform delivery-deadline extension controls", async () => {
    const page = await request(app).get("/seller");
    expect(page.status).toBe(200);
    expect(page.text).not.toContain('label:"درخواست تمدید مهلت تحویل"');
    expect(page.text).not.toContain("/delivery-deadline-extension?tenantId=");
    expect(page.text).not.toContain("extensionHours:extensionHours");
    expect(page.text).not.toContain("درخواست تمدید در انتظار پاسخ خریدار");
  });

  it("connects dispatched storefront orders to the persisted two-hour buyer delivery workflow", async () => {
    const page = await request(app).get("/seller");
    expect(page.status).toBe(200);
    expect(page.text).toContain('label:"اعلام تحویل به خریدار"');
    expect(page.text).toContain('/delivery-notice?tenantId=');
    expect(page.text).toContain('idempotencyKey:"delivery-notice:"+crypto.randomUUID()');
    expect(page.text).toContain("مهلت پاسخ خریدار");
    expect(page.text).toContain("منتظر اعلام تحویل و تأیید خریدار");
    expect(page.text).toContain('error.message==="delivery_notice_already_recorded"');
    expect(page.text).toContain("اعلام تحویل قبلاً ثبت شده");
    expect(page.text).not.toContain('dispatched:{value:"completed",label:"تکمیل سفارش"}');
  });

  it("renders the versioned 7% seller agreement in the financial section without pretending it was accepted", async () => {
    const page = await request(app).get("/seller");
    expect(page.status).toBe(200);
    const navigation = await request(app).get("/rinovyx-seller-navigation.js");
    expect(navigation.status).toBe(200);
    expect(navigation.text).toContain('id = "seller-deposit-terms"');
    expect(navigation.text).toContain('settingsRequest(tenantPath("/commission/policy"))');
    expect(navigation.text).toContain('policy.version !== "rinovyx-flat-7-percent-eight-approved-categories-v7"');
    expect(navigation.text).toContain("کارمزد رینوویکس ۷٪ مبلغ کالاست");
    expect(navigation.text).toContain("۹۳٪ باقی‌مونده رو مستقیم از خریدار می‌گیری");
    expect(navigation.text).toContain("اول باید هویتت تأیید و متن نهایی از نظر حقوقی بررسی بشه");
    expect(navigation.text).toContain("depositTermsButton.disabled = true");
    expect(navigation.text).toContain("دیدن این پیش‌نویس به معنی قبول قرارداد نیست");
    expect(navigation.text).toContain("قرارداد و کارمزد");
    expect(navigation.text).not.toContain("کارمزد خدمات ثابت ۷٪");
    expect(navigation.text).not.toContain("rinovyx-service-fee-7-percent-v1");
    expect(navigation.text).not.toContain('depositTermsButton.disabled = false');
  });

  it("renders a consent-gated shipping-details action for seller-managed storefront orders", async () => {
    const page = await request(app).get("/seller");
    expect(page.status).toBe(200);
    expect(page.text).toContain('id="order-shipping-panel"');
    expect(page.text).toContain('option value="store">لینک اصلی فروشگاه');
    expect(page.text).toContain('option value="seller_social">اینستاگرام و شبکه‌های اجتماعی');
    expect(page.text).toContain("اطلاعات ارسال");
    expect(page.text).toContain('if(hasSelectedCapability("canReadBuyerContact") && item.orderOrigin==="storefront")actions.push');
    expect(page.text).not.toContain('if(canUpdateOrders && item.orderOrigin==="storefront")actions.push({label:"اطلاعات ارسال"');
    expect(page.text).toContain("/shipping-details?tenantId=");
    expect(page.text).toContain("اطلاعات ارسال فقط برای تکمیل این سفارش نمایش داده شد.");
    expect(page.text).toContain('id="order-shipping-close"');
    expect(page.text).toContain('$("order-shipping-list").textContent');
  });

  it("does not expose the retired seller-payment attestation route in the buyer-deposit model", async () => {
    const page = await request(app).get("/seller");
    expect(page.status).toBe(200);
    expect(page.text).not.toContain('hasSelectedCapability("canRecordOrderPaymentReceipt")');
    expect(page.text).not.toContain('"/payment-receipt?tenantId="');
    expect(page.text).not.toContain('id="commission-payment-form"');
    expect(page.text).not.toContain('id="commission-statement-list"');
    expect(page.text).not.toContain("/commission/statements");
    expect(page.text).not.toContain("/commission/receivables");
    expect(page.text).toContain("کارمزد رینوویکس ۷٪ است و پس از تأیید واقعی دریافت توسط مدیر مجاز، فوراً درآمد رینوویکس می‌شود");
    expect(page.text).toContain("مهلت دو ساعته فقط وضعیت عملیاتی سفارش و اعتراض را تغییر می‌دهد");
    expect(page.text).toContain("حقوق قانونی خریدار");
    expect(page.text).toContain("حقوق قانونی خریدار");
  });

  it("exposes only Rina as the V1 assistant and exactly eight product categories", async () => {
    const page = await request(app).get("/seller");
    expect(page.status).toBe(200);
    expect(page.text).not.toContain('href="#seller-assistant"');
    expect(page.text).not.toContain('id="seller-assistant"');
    expect(page.text).toContain("function clearTenantAssistantUi()");
    expect(page.text).toContain("tenantContextGeneration += 1");
    expect(page.text).toContain("rinaConversationId = null");
    expect(page.text.match(/const conversationGeneration = tenantContextGeneration;/g) ?? []).toHaveLength(1);
    expect(page.text.match(/conversationGeneration !== tenantContextGeneration \|\| tenantId !== selectedTenantId/g) ?? []).toHaveLength(2);
    expect(page.text).toContain('id="marketing-agent"');
    expect(page.text).toContain('href="#marketing-agent"');
    const marketplace = await request(app).get("/marketplace");
    expect(marketplace.status).toBe(200);
    expect(marketplace.text).not.toContain('id="buyer-assistant"');
    for (const code of [
      "apparel_bags_shoes", "jewelry_accessories", "home_kitchen_decor",
      "handicrafts_art", "beauty_personal_care", "food_grocery",
      "toys_children", "books_stationery"
    ]) expect(page.text).toContain(code);
    expect(page.text).not.toContain('value="mobile_computer_electronics"');
    expect(page.text).not.toContain('value="tools_equipment_parts"');
  });

  it("lets sellers independently select Rina's two prospect discovery tracks", async () => {
    const page = await request(app).get("/seller");
    expect(page.status).toBe(200);
    expect(page.text).toContain('id="rina-prospect-mode-related"');
    expect(page.text).toContain('id="rina-prospect-mode-intent"');
    expect(page.text).toContain("relatedInput.checked=savedModes.includes(\"related_pages\")");
    expect(page.text).toContain("intentInput.checked=savedModes.includes(\"buyer_intent\")");
    expect(page.text).toContain("discoveryModes");
    expect(page.text).toContain("حداقل یکی از دو مسیر شکار را انتخاب کن");
    expect(page.text).not.toContain('discoveryModes:["related_pages","buyer_intent"]');
  });

  it("exposes Rina as the V1 marketing assistant with chat and product-copy tools", async () => {
    const page = await request(app).get("/seller");
    expect(page.status).toBe(200);
    expect(page.text).toContain("رینا؛ بازاریابی");
    expect(page.text).toContain('id="rina-chat-form"');
    expect(page.text).toContain('id="rina-chat-input"');
    expect(page.text).toContain('id="marketing-agent-form"');
    expect(page.text).toContain('name="productId"');
    expect(page.text).toContain('name="channel"');
    expect(page.text).toContain('id="marketing-generate"');
    expect(page.text).toContain('api("/marketing/agent/conversation?tenantId="');
    expect(page.text).toContain('api("/marketing/agent/draft?tenantId="');
    expect(page.text).toContain("globalThis.crypto.randomUUID()");
    expect(page.text).toContain("pendingMarketingRequest.fingerprint");
    expect(page.text).toContain("activeMarketingRequest");
    expect(page.text).toContain("pendingMarketingRequest===activeMarketingRequest");
    expect(page.text).toContain("const currentFormData=new FormData(form)");
    expect(page.text).toContain("currentFingerprint!==requestFingerprint");
    expect(page.text).toContain("مشخصات محصول یا کانال تغییر کرد");
  });
});
