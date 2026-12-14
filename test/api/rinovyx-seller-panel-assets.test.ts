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
});