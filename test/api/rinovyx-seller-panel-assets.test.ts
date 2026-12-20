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
    expect(script.text).toContain("بارگذاری دوباره محصولات");
    expect(script.text).toContain("!paginationRetryRequired&&offset+limit<total");
    expect(script.text).toContain("!loading&&!paginationRetryRequired&&offset+limit<total&&pagination.getBoundingClientRect()");
    expect(script.text).toContain("offset=Math.max(0,offset-limit)");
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
    expect(initialRetry.textContent).toBe("بارگذاری دوباره بازارچه");
    expect(elements["marketplace-pagination"].hidden).toBe(false);

    queue.push({ ok: true, data: page([product("store-a", "01"), product("store-b", "02")]) });
    initialRetry.listeners.click();
    await settle();
    expect(new URL(requests[2], "https://rinovyx.test").searchParams.get("offset")).toBe("0");
    expect(elements["marketplace-shops"].children.map((item) => item.href)).toEqual([
      "https://store-a.rinovyx.test", "https://store-b.rinovyx.test"
    ]);

    queue.push({ ok: true, data: page([product("store-b", "03"), product("store-c", "04")]) });
    observeCallback?.([{ isIntersecting: true }]);
    await settle();
    expect(new URL(requests[3], "https://rinovyx.test").searchParams.get("offset")).toBe("12");
    expect(elements["marketplace-shops"].children.map((item) => item.href)).toEqual([
      "https://store-a.rinovyx.test", "https://store-b.rinovyx.test", "https://store-c.rinovyx.test"
    ]);

    queue.push({ ok: true, data: page([product("store-d", "05")]) });
    elements["marketplace-search"].listeners.submit({ preventDefault() {} });
    await settle();
    expect(elements["marketplace-shops"].children.map((item) => item.href)).toEqual([
      "https://store-d.rinovyx.test"
    ]);

    queue.push({ ok: false });
    observeCallback?.([{ isIntersecting: true }]);
    await settle();
    expect(elements["marketplace-shops"].children.map((item) => item.href)).toEqual([
      "https://store-d.rinovyx.test"
    ]);
    const retry = elements["marketplace-pagination"].children[0];
    expect(retry.textContent).toBe("بارگذاری دوباره محصولات");

    queue.push({ ok: true, data: page([product("store-e", "06")]) });
    retry.listeners.click();
    await settle();
    expect(new URL(requests[6], "https://rinovyx.test").searchParams.get("offset")).toBe("12");
    expect(elements["marketplace-shops"].children.map((item) => item.href)).toEqual([
      "https://store-d.rinovyx.test", "https://store-e.rinovyx.test"
    ]);
  });

  it("serves accessible grouped seller navigation and valid JavaScript", async () => {
    const response = await request(app).get("/rinovyx-seller-navigation.js");
    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("application/javascript");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(() => new Script(response.text)).not.toThrow();
    expect(response.text).toContain("مدیریت فروشگاه");
    expect(response.text).toContain("رشد کسب‌وکار");
    expect(response.text).toContain("aria-current");
    expect(response.text).toContain("IntersectionObserver");
    expect(response.text).toContain("detectedTimezone");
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

  it("connects dispatched storefront orders to the persisted two-hour buyer delivery workflow", async () => {
    const page = await request(app).get("/seller");
    expect(page.status).toBe(200);
    expect(page.text).toContain('label:"اعلام تحویل به خریدار"');
    expect(page.text).toContain('/delivery-notice?tenantId=');
    expect(page.text).toContain('idempotencyKey:"delivery-notice:"+crypto.randomUUID()');
    expect(page.text).toContain("مهلت پاسخ خریدار");
    expect(page.text).toContain("منتظر اعلام تحویل و تأیید خریدار");
    expect(page.text).not.toContain('dispatched:{value:"completed",label:"تکمیل سفارش"}');
  });

  it("renders the versioned 7% seller agreement in the financial section without pretending it was accepted", async () => {
    const page = await request(app).get("/seller");
    expect(page.status).toBe(200);
    const navigation = await request(app).get("/rinovyx-seller-navigation.js");
    expect(navigation.status).toBe(200);
    expect(navigation.text).toContain('id = "seller-deposit-terms"');
    expect(navigation.text).toContain('settingsRequest(tenantPath("/commission/policy"))');
    expect(navigation.text).toContain('policy.version !== "rinovyx-flat-7-percent-eight-categories-v1"');
    expect(navigation.text).toContain("بیعانه خرید و کمیسیون ثابت ۷٪");
    expect(navigation.text).toContain("خریدار هنگام ثبت خرید ۷٪ مبلغ کالا را به‌عنوان بیعانه قابل‌استرداد می‌پردازد");
    expect(navigation.text).toContain("پذیرش قرارداد مستقل پس از تکمیل احراز هویت معتبر");
    expect(navigation.text).toContain("depositTermsButton.disabled = true");
    expect(navigation.text).toContain("مشاهده این پیش‌نویس به معنی پذیرش قرارداد نیست");
    expect(navigation.text).toContain("شرایط بیعانه و کمیسیون فروشنده");
    expect(navigation.text).not.toContain("کارمزد خدمات ثابت ۷٪");
    expect(navigation.text).not.toContain("rinovyx-service-fee-7-percent-v1");
    expect(navigation.text).not.toContain('depositTermsButton.disabled = false');
  });

  it("renders a consent-gated shipping-details action for seller-managed storefront orders", async () => {
    const page = await request(app).get("/seller");
    expect(page.status).toBe(200);
    expect(page.text).toContain('id="order-shipping-panel"');
    expect(page.text).toContain("لینک اصلی فروشگاه با کانال شبکه‌های اجتماعی فروشنده");
    expect(page.text).toContain("لینک رهگیری‌شده «شبکه‌های اجتماعی فروشنده»");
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
    expect(page.text).toContain("بیعانه خرید رینوویکس");
    expect(page.text).toContain("بیعانه تا تکمیل موفق سفارش بدهی قابل‌استرداد رینوویکس است");
    expect(page.text).toContain("مهلت اعتراض ۲ ساعته بدون اعتراض");
    expect(page.text).toContain("حقوق قانونی خریدار");
  });

  it("exposes the three required V1 assistants and exactly eight product categories", async () => {
    const page = await request(app).get("/seller");
    expect(page.status).toBe(200);
    expect(page.text).toContain('href="#seller-assistant"');
    expect(page.text).toContain('id="seller-assistant"');
    expect(page.text).toContain('id="seller-assistant-form"');
    expect(page.text).toContain('id="seller-reply-form"');
    expect(page.text).toContain('id="seller-reply-product"');
    expect(page.text).toContain('products.map(item => ({ id: item.productId, name: item.name }))');
    expect(page.text).toContain('hasSelectedCapability("canSuggestSalesReplies")');
    expect(page.text).toContain('api("/marketing/agent/reply-suggestion?tenantId="');
    expect(page.text).toContain("suggestion.externalMessageSent !== false");
    expect(page.text).toContain("این فقط پیش‌نویس است؛ پیام برای مشتری ارسال نشده است.");
    expect(page.text).toContain('assistantRole: "seller"');
    expect(page.text).toContain("function clearTenantAssistantUi()");
    expect(page.text).toContain("tenantContextGeneration += 1");
    expect(page.text).toContain("sellerAssistantConversationId = null");
    expect(page.text).toContain("rinaConversationId = null");
    const sellerConversationHandler = page.text.match(/\$\("seller-assistant-form"\)\.addEventListener\("submit", async event => \{[\s\S]*?\n  \}\);\n  let sellerReplySending/);
    expect(sellerConversationHandler?.[0]).toContain("const conversationGeneration = tenantContextGeneration;");
    expect(sellerConversationHandler?.[0]).toContain("conversationGeneration !== tenantContextGeneration || tenantId !== selectedTenantId");
    const rinaConversationHandler = page.text.match(/\$\("rina-chat-form"\)\.addEventListener\("submit", async event => \{[\s\S]*?\n  \}\);\n  \$\("logout-action"\)/);
    expect(rinaConversationHandler?.[0]).toContain("const conversationGeneration = tenantContextGeneration;");
    expect(rinaConversationHandler?.[0]).toContain("conversationGeneration !== tenantContextGeneration || tenantId !== selectedTenantId");
    expect(page.text).toContain('id="marketing-agent"');
    expect(page.text).toContain('href="#marketing-agent"');
    const marketplace = await request(app).get("/marketplace");
    expect(marketplace.status).toBe(200);
    expect(marketplace.text).toContain('id="buyer-assistant"');
    for (const code of [
      "apparel_bags_shoes", "jewelry_accessories", "home_kitchen_decor",
      "handicrafts_art", "beauty_personal_care", "food_grocery",
      "toys_children", "books_stationery"
    ]) expect(page.text).toContain(code);
    expect(page.text).not.toContain('value="mobile_computer_electronics"');
    expect(page.text).not.toContain('value="tools_equipment_parts"');
  });

  it("exposes Rina as the V1 marketing assistant with chat and product-copy tools", async () => {
    const page = await request(app).get("/seller");
    expect(page.status).toBe(200);
    expect(page.text).toContain("رینا؛ دستیار بازاریابی محصول");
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