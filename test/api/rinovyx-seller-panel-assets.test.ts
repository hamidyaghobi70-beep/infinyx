import { describe, expect, it } from "vitest";
import { Script } from "node:vm";
import request from "supertest";
import { app } from "../../src/api/app.js";

describe("RINOVYX seller panel presentation assets", () => {
  it("loads the isolated seller design system from the dashboard", async () => {
    const page = await request(app).get("/");
    expect(page.status).toBe(200);
    expect(page.text).toContain('href="/rinovyx-seller-panel.css"');
    expect(page.text).toContain('src="/rinovyx-seller-navigation.js"');
    expect(page.text).toContain("filter:drop-shadow(0 0 7px rgba(255,106,0,.18))");
    expect(page.text).not.toContain("rgba(103,77,255,.35)");
    expect(page.text).toContain("object-fit:contain");
    expect(page.text).toContain("--seller-accent:#ff6a00");
    expect(page.text).toContain("background:linear-gradient(135deg,#ff7a0a 0%,#e85c00 100%)!important");
    for (const legacyAccent of ["#12d9ff", "#12b9e8", "#367cff", "#6b4eff", "rgba(18,217,255,", "rgba(107,78,255,", "rgba(64,112,255,", "rgba(83,111,190,"]) {
      expect(page.text).not.toContain(legacyAccent);
    }
  });

  it("serves the premium RTL design stylesheet with safe response headers", async () => {
    const response = await request(app).get("/rinovyx-seller-panel.css");
    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("text/css");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.text).toContain("--rvx-bg:#050607");
    expect(response.text).toContain("--rvx-orange:#ff6a00");
    expect(response.text).toContain(".seller-nav-group");
    expect(response.text).toContain("@media(max-width:820px)");
    expect(response.text).toContain("prefers-reduced-motion:reduce");
    expect(response.text).toContain("color:#08090a!important");
    expect(response.text).toContain("#product-list{display:grid;grid-template-columns:minmax(0,1fr)");
    expect(response.text).toContain(".seller-product-manage summary");
    expect(response.text).toContain(".seller-product-management-controls");
    expect(response.text).toContain("@media(max-width:520px)");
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
    expect(response.text).not.toContain("innerHTML");
  });
  it("submits seller marketing drafts with an explicit goal and a secure idempotency key", async () => {
    const page = await request(app).get("/");
    expect(page.status).toBe(200);
    expect(page.text).toContain('name="sellerGoal"');
    expect(page.text).toContain('value="awareness"');
    expect(page.text).toContain('value="consideration"');
    expect(page.text).toContain('value="purchase_intent"');
    expect(page.text).toContain('headers["Idempotency-Key"] = idempotencyKey');
    expect(page.text).toContain("globalThis.crypto.randomUUID()");
    expect(page.text).toContain("pendingMarketingRequest.fingerprint");
  });

});