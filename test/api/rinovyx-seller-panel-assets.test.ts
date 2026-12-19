import { describe, expect, it } from "vitest";
import { Script } from "node:vm";
import request from "supertest";
import { app } from "../../src/api/app.js";

describe("RINOVYX seller panel presentation assets", () => {
  it("loads the isolated seller design system from the dashboard", async () => {
    const page = await request(app).get("/seller-room.html");
    expect(page.status).toBe(200);
    expect(page.text).toContain('href="/rinovyx-seller-panel.css"');
    expect(page.text).toContain('src="/rinovyx-seller-navigation.js"');
  });

  it("serves the premium RTL design stylesheet with safe response headers", async () => {
    const response = await request(app).get("/rinovyx-seller-panel.css");
    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("text/css");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.text).toContain("--rvx-bg:#050607");
    expect(response.text).toContain("--rvx-cyan:#12d9ff");
    expect(response.text).toContain(".seller-nav-group");
    expect(response.text).toContain(".seller-review-card");
    expect(response.text).toContain(".seller-review-stars");
    expect(response.text).toContain(".seller-review-score-grid");
    expect(response.text).toContain(".seller-review-response-form");
    expect(response.text).toContain("@media(max-width:820px)");
    expect(response.text).toContain("prefers-reduced-motion:reduce");
    expect(response.text).toContain("color:#08090a!important");
  });

  it("serves accessible grouped seller navigation and valid JavaScript", async () => {
    const response = await request(app).get("/rinovyx-seller-navigation.js");
    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("application/javascript");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(() => new Script(response.text)).not.toThrow();
    expect(response.text).toContain("مدیریت فروشگاه");
    expect(response.text).toContain("رشد و بازاریابی");
    expect(response.text).toContain("seller-review-management");
    expect(response.text).toContain("نظرهای خریدارها");
    expect(response.text).toContain("/reviews?tenantId=");
    expect(response.text).toContain("/response?tenantId=");
    expect(response.text).toContain("جواب رو ثبت کن");
    expect(response.text).toContain("seller-review-average");
    expect(response.text).toContain("aria-current");
    expect(response.text).toContain("IntersectionObserver");
    expect(response.text).not.toContain("innerHTML");
  });

  it("renders a consent-gated shipping-details action for seller-managed storefront orders", async () => {
    const page = await request(app).get("/seller-room.html");
    expect(page.status).toBe(200);
    expect(page.text).toContain('id="order-shipping-panel"');
    expect(page.text).toContain("اطلاعات ارسال");
    expect(page.text).toContain('if(hasSelectedCapability("canReadBuyerContact") && item.orderOrigin==="storefront")actions.push');
    expect(page.text).not.toContain('if(canUpdateOrders && item.orderOrigin==="storefront")actions.push({label:"اطلاعات ارسال"');
    expect(page.text).toContain("/shipping-details?tenantId=");
    expect(page.text).toContain("اطلاعات ارسال فقط برای تکمیل این سفارش نمایش داده شد.");
    expect(page.text).toContain('id="order-shipping-close"');
    expect(page.text).toContain('$("order-shipping-list").textContent');
  });

  it("exposes Rina as the V1 marketing assistant and submits drafts with a seller goal and an idempotency key", async () => {
    const page = await request(app).get("/seller-room.html");
    expect(page.status).toBe(200);
    expect(page.text).toContain("رینا؛ دستیار بازاریابی هوشمند RINOVYX");
    expect(page.text).toContain('name="sellerGoal"');
    expect(page.text).toContain('value="awareness"');
    expect(page.text).toContain('value="consideration"');
    expect(page.text).toContain('value="purchase_intent"');
    expect(page.text).toContain('headers["Idempotency-Key"] = idempotencyKey');
    expect(page.text).toContain("globalThis.crypto.randomUUID()");
    expect(page.text).toContain("pendingMarketingRequest.fingerprint");
    expect(page.text).toContain("activeMarketingRequest");
    expect(page.text).toContain("pendingMarketingRequest===activeMarketingRequest");
    expect(page.text).toContain("const currentFormData=new FormData(form)");
    expect(page.text).toContain("currentFingerprint!==requestFingerprint");
    expect(page.text).toContain("مشخصات محصول یا هدف تغییر کرد");
  });
});