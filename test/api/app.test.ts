import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { Script } from "node:vm";
import request from "supertest";
import express from "express";
import { app, createApiApp } from "../../src/api/app.js";

const expectInlineScriptsAuthorized = (html: string, contentSecurityPolicy: string): void => {
  const inlineScripts = [...html.matchAll(/<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi)]
    .map((match) => match[1] ?? "")
    .filter((script) => script.trim().length > 0);
  expect(inlineScripts.length).toBeGreaterThan(0);
  for (const script of inlineScripts) {
    const hash = `'sha256-${createHash("sha256").update(script).digest("base64")}'`;
    expect(contentSecurityPolicy).toContain(hash);
  }
  expect(contentSecurityPolicy).not.toMatch(/script-src[^;]*unsafe-inline/);
};

describe("HTTP foundation", () => {
  const demoApp = createApiApp({ demoAccessPassword: "test-secret", demoSessionSecret: "test-session-secret-that-is-at-least-32-bytes", demoOnly: true });
  it("does not expose the deferred companion UI in the V1 runtime", async () => {
    const [page, script] = await Promise.all([
      request(app).get("/companion"),
      request(app).get("/companion.js")
    ]);
    expect(page.status).toBe(404);
    expect(script.status).toBe(404);
  });
  it("serves the read-only platform case review page with restrictive browser security", async () => {
    const [page, script] = await Promise.all([
      request(app).get("/platform/customer-cases"),
      request(app).get("/platform-cases.js")
    ]);
    expect(page.status).toBe(200);
    expect(page.headers["content-type"]).toContain("text/html");
    expect(page.headers["cache-control"]).toBe("no-store");
    expect(page.headers["referrer-policy"]).toBe("no-referrer");
    expect(page.headers["x-content-type-options"]).toBe("nosniff");
    expect(page.headers["x-frame-options"]).toBe("DENY");
    expect(page.headers["content-security-policy"]).toContain("script-src 'self'");
    expect(page.text).toContain("پرونده‌های مشتریان");
    expect(page.text).toContain("READ ONLY");
    expect(page.text).toContain('src="/platform-cases.js"');
    expect(page.text).not.toContain("<script>");
    expect(page.text).toContain("بازپرداخت");
    expect(script.status).toBe(200);
    expect(script.headers["content-type"]).toContain("javascript");
    expect(script.headers["cache-control"]).toBe("no-store");
    expect(script.headers["referrer-policy"]).toBe("no-referrer");
    expect(script.headers["x-content-type-options"]).toBe("nosniff");
    expect(() => new Script(script.text)).not.toThrow();
    expect(script.text).toContain("/api/platform/customer-cases");
    expect(script.text).toContain('method:"GET"');
    expect(script.text).not.toContain("localStorage");
    expect(script.text).not.toContain("sessionStorage");
    expect(script.text).not.toContain('method:"POST"');
  });

  it("serves the authenticated growth-management dashboard route", async () => {
    const response = await request(app).get("/seller/growth");
    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("text/html");
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.text).toContain('id="growth-engine"');
    expect(response.text).toContain('id="growth-link-form"');
    expect(response.text).toContain('id="growth-link-list"');
    expectInlineScriptsAuthorized(response.text, response.headers["content-security-policy"] ?? "");
    const inlineScript = response.text.match(/<script>([\s\S]*?)<\/script>/)?.[1];
    expect(inlineScript).toBeDefined();
    expect(() => new Script(inlineScript ?? "")).not.toThrow();
  });

  it("serves the public seller invite landing page and validates its inline script", async () => {
    const response = await request(app).get("/seller/invite?rvx_ref=ABCDEF0123456789");
    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("text/html");
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.text).toContain("دعوت فروشنده به RINOVYX");
    expect(response.text).toContain("rinovyx_seller_ref");
    expectInlineScriptsAuthorized(response.text, response.headers["content-security-policy"] ?? "");
    const inlineScript = response.text.match(/<script>([\s\S]*?)<\/script>/)?.[1];
    expect(inlineScript).toBeDefined();
    expect(() => new Script(inlineScript ?? "")).not.toThrow();
  });


  it("serves the buyer order-support page with no-store and no-referrer protections", async () => {
    const response = await request(app).get("/order-support");
    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("text/html");
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["referrer-policy"]).toBe("no-referrer");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.text).toContain("پیگیری و درخواست مربوط به سفارش");
    expect(response.text).toContain("Authorization");
    expect(response.text).toContain("withdraw_request");
    expect(response.text).toContain("closed_no_order_change");
    expectInlineScriptsAuthorized(response.text, response.headers["content-security-policy"] ?? "");
    expect(response.text).not.toContain("localStorage");
    const inlineScript = response.text.match(/<script>([\s\S]*?)<\/script>/)?.[1];
    expect(inlineScript).toBeDefined();
    expect(() => new Script(inlineScript ?? "")).not.toThrow();
  });

  it("serves the buyer credit wallet with strict browser protections and an external client script", async () => {
    const [page, script] = await Promise.all([
      request(app).get("/buyer/wallet"),
      request(app).get("/buyer-wallet.js")
    ]);
    expect(page.status).toBe(200);
    expect(page.headers["content-type"]).toContain("text/html");
    expect(page.headers["cache-control"]).toBe("no-store");
    expect(page.headers["referrer-policy"]).toBe("no-referrer");
    expect(page.headers["x-content-type-options"]).toBe("nosniff");
    expect(page.headers["x-frame-options"]).toBe("DENY");
    expect(page.headers["content-security-policy"]).toContain("connect-src 'self'");
    expect(page.text).toContain("کیف پول اعتباری");
    expect(page.text).toContain("پول نقد یا سپرده بانکی نیست");
    expect(page.text).toContain('src="/buyer-wallet.js"');
    expect(page.text).not.toContain("<script>");
    expect(page.text).not.toContain("localStorage");
    expect(page.text).not.toContain("sessionStorage");
    expect(script.status).toBe(200);
    expect(script.headers["content-type"]).toContain("javascript");
    expect(script.headers["cache-control"]).toBe("no-store");
    expect(script.headers["referrer-policy"]).toBe("no-referrer");
    expect(() => new Script(script.text)).not.toThrow();
    expect(script.text).toContain("/auth/session");
    expect(script.text).toContain("x-infinyx-csrf");
    expect(script.text).toContain("/buyer/wallet/entries?limit=50");
    expect(script.text).toContain("/buyer/orders/");
    expect(script.text).not.toContain("localStorage");
    expect(script.text).not.toContain("sessionStorage");
  });

  it("serves the eight-room home hub at the root with browser security headers", async () => {
    const response = await request(app).get("/");

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("text/html");
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(response.headers["x-frame-options"]).toBe("DENY");
    expect(response.headers["content-security-policy"]).toContain("default-src 'self'");
    expect(response.text).toContain('<html lang="fa" dir="rtl">');
    expect(response.text).toContain("<title>رینوویکس | بیا راحت شروع کنیم</title>");
    expect(response.text).toContain("۸ تا اتاق برای کارهات");
    expect(response.text).toContain("بازارچه");
    expect(response.text).toContain("کیف پول خریدار");
    expect(response.text).toContain("پنل فروشنده");
    expect(response.text).toContain("تنظیمات فروشگاه");
    expect(response.text).toContain("کارمزد رینوویکس");
    expect(response.text).toContain('href="/marketplace.html"');
    expect(response.text).toContain('href="/seller-panel.html"');
    expect(response.text).toContain('href="/buyer-wallet.html"');
    expect(response.text).toContain('href="/order-support.html"');
    expect(response.headers["x-powered-by"]).toBeUndefined();
  });

  it("serves the live marketplace client as an external CSP-approved script", async () => {
    const [page, script] = await Promise.all([
      request(app).get("/marketplace"),
      request(app).get("/marketplace.js")
    ]);
    expect(page.text).toContain('<script src="/marketplace.js" defer></script>');
    expect(page.text).not.toContain("<script>\n(function()");
    expect(script.status).toBe(200);
    expect(script.headers["content-type"]).toContain("javascript");
    expect(script.headers["cache-control"]).toBe("no-store");
    expect(script.headers["x-content-type-options"]).toBe("nosniff");
    expect(() => new Script(script.text)).not.toThrow();
    expect(script.text).toContain("/api/public/marketplace/catalogue");
    expect(script.text).toContain("marketplaceBaseDomain");
    expect(script.text).not.toContain(".rinovyx.ir/products/");
    expect(script.text).not.toContain("#product-");
  });

  it("serves the seller dashboard separately and provides an explicit marketplace route", async () => {
    const [seller, marketplace] = await Promise.all([
      request(app).get("/seller"),
      request(app).get("/marketplace")
    ]);
    expect(seller.status).toBe(200);
    expect(seller.text).toContain("<title>رینوویکس | فروشگاه من</title>");
    expect(seller.text).toContain('id="auth-entry"');
    expect(seller.headers["referrer-policy"]).toBe("no-referrer");
    expectInlineScriptsAuthorized(seller.text, seller.headers["content-security-policy"] ?? "");
    const sellerAlias = await request(app).get("/seller-panel");
    expect(sellerAlias.status).toBe(200);
    expect(sellerAlias.text).toContain("<title>رینوویکس | فروشگاه من</title>");
    expect(marketplace.status).toBe(200);
    expect(marketplace.text).toContain("بازارچه <em>دوست‌داشتنی</em> رینوویکس");
  });


  it("serves every linked HTML page and electric stylesheet through the API app", async () => {
    const [seller, marketplace, wallet, support, electricTheme, neonTheme] = await Promise.all([
      request(app).get("/seller-panel.html"),
      request(app).get("/marketplace.html"),
      request(app).get("/buyer-wallet.html"),
      request(app).get("/order-support.html"),
      request(app).get("/rinovyx-electric-light.css?v=5"),
      request(app).get("/rinovyx-neon-identity.css")
    ]);
    expect(seller.status).toBe(200);
    expect(seller.text).toContain("<title>رینوویکس | فروشگاه من</title>");
    expect(marketplace.status).toBe(200);
    expect(marketplace.text).toContain("<title>RINOVYX | بیا بریم بازارچه!</title>");
    expect(wallet.status).toBe(200);
    expect(wallet.text).toContain("<title>کیف پول اعتباری | RINOVYX</title>");
    expect(wallet.headers["content-security-policy"]).toContain("style-src 'self'");
    expect(support.status).toBe(200);
    expect(support.text).toContain("<title>پیگیری و درخواست سفارش | RINOVYX</title>");
    for (const stylesheet of [electricTheme, neonTheme]) {
      expect(stylesheet.status).toBe(200);
      expect(stylesheet.headers["content-type"]).toContain("text/css");
      expect(stylesheet.headers["x-content-type-options"]).toBe("nosniff");
    }
    expect(electricTheme.text).toContain("body.marketplace-page");
    expect(electricTheme.text).toContain("body.buyer-wallet-page");
    expect(electricTheme.text).toContain("body.order-support-page");
  });

  it("serves the V1 design system and product artwork from Express without exposing protected HTML files", async () => {
    const [artDirection, unifiedSystem, potteryArtwork, jamArtwork, bakeryArtwork, textileArtwork, careArtwork, decorArtwork, rinaAvatar, sellerArtwork, toysArtwork, booksArtwork, privateDemo, rawIndex] = await Promise.all([
      request(app).get("/rinovyx-art-direction.css"),
      request(app).get("/rinovyx-unified-visual-system.css"),
      request(app).get("/assets/rinovyx-product-pottery.svg"),
      request(app).get("/assets/rinovyx-product-jam.svg"),
      request(app).get("/assets/rinovyx-product-bakery.svg"),
      request(app).get("/assets/rinovyx-product-textile.svg"),
      request(app).get("/assets/rinovyx-product-care.svg"),
      request(app).get("/assets/rinovyx-product-decor.svg"),
      request(app).get("/assets/rinovyx-rina-avatar.svg"),
      request(app).get("/assets/rinovyx-seller-dashboard-art.svg"),
      request(app).get("/assets/rinovyx-product-toys.svg"),
      request(app).get("/assets/rinovyx-product-books.svg"),
      request(app).get("/demo.html"),
      request(app).get("/index.html")
    ]);
    for (const stylesheet of [artDirection, unifiedSystem]) {
      expect(stylesheet.status).toBe(200);
      expect(stylesheet.headers["content-type"]).toContain("text/css");
      expect(stylesheet.headers["cache-control"]).toBe("public, max-age=300");
      expect(stylesheet.headers["x-content-type-options"]).toBe("nosniff");
      expect(stylesheet.headers["cross-origin-resource-policy"]).toBe("same-origin");
    }
    for (const artwork of [potteryArtwork, jamArtwork, bakeryArtwork, textileArtwork, careArtwork, decorArtwork, rinaAvatar, sellerArtwork, toysArtwork, booksArtwork]) {
      expect(artwork.status).toBe(200);
      expect(artwork.headers["content-type"]).toContain("image/svg+xml");
      expect(artwork.headers["x-content-type-options"]).toBe("nosniff");
      expect(artwork.body.toString("utf8")).toContain("<svg");
    }
    expect(privateDemo.status).toBe(404);
    expect(rawIndex.status).toBe(404);
  });

  it("trusts exactly one reverse-proxy hop for Render request IP handling", () => {
    expect(demoApp.get("trust proxy")).toBe(1);
  });

  it("fails closed and redirects unauthenticated private demo requests to the login page", async () => {
    const [unconfigured, login, unauthorizedPage, unauthorizedRoot, health] = await Promise.all([
      request(app).get("/login"),
      request(demoApp).get("/login"),
      request(demoApp).get("/demo"),
      request(demoApp).get("/"),
      request(demoApp).get("/health")
    ]);
    expect(unconfigured.status).toBe(503);
    expect(login.status).toBe(200);
    expect(login.headers["cache-control"]).toBe("no-store");
    expect(login.headers["referrer-policy"]).toBe("no-referrer");
    expect(login.headers["x-content-type-options"]).toBe("nosniff");
    expect(login.headers["x-frame-options"]).toBe("DENY");
    expect(login.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(login.text).toContain('action="/auth/login"');
    expect(unauthorizedPage.status).toBe(302);
    expect(unauthorizedPage.headers.location).toBe("/login");
    expect(unauthorizedRoot.status).toBe(302);
    expect(health.status).toBe(200);
    expect(health.headers["strict-transport-security"]).toBeUndefined();
    const secureHealth = await request(demoApp).get("/health").set("X-Forwarded-Proto", "https");
    expect(secureHealth.headers["strict-transport-security"]).toBe("max-age=31536000");
  });

  it("authenticates with a secure session cookie and protects all demo routes", async () => {
    const login = await request(demoApp).post("/auth/login").set("Host", "demo.test").set("Origin", "http://demo.test")
      .type("form").send({ username: "rinovyx-demo", password: "test-secret" });
    expect(login.status).toBe(303);
    expect(login.headers.location).toBe("/demo");
    const cookie = login.headers["set-cookie"]?.[0] ?? "";
    expect(cookie).toContain("__Host-rinovyx_demo_session=");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=Strict");
    const response = await request(demoApp).get("/demo").set("Cookie", cookie.split(";")[0] ?? "");
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expectInlineScriptsAuthorized(response.text, response.headers["content-security-policy"] ?? "");
    expect(response.text).toContain("RINOVYX");
    expect(response.text).toContain("نسخه نمایشی");
    expect(response.text).toContain('name="apple-mobile-web-app-capable" content="yes"');
    expect(response.text).toContain('name="apple-mobile-web-app-status-bar-style" content="black-translucent"');
    expect(response.text).toContain("viewport-fit=cover");
    expect(response.text).toContain("Add to Home Screen");
    expect(response.text).toContain(String.raw`Safari باز کنید.\n۲)`);
    expect(response.text).toContain("navigator.standalone===true");
    expect(response.text).toContain("افزودن به صفحه اصلی");
    expect(response.text).toContain('value="ar"');
    expect(response.text).toContain("هیچ اطلاعاتی به سرور ارسال نمی‌شود");
    expect(response.text).toContain("productNames");
    expect(response.text).toContain("product-remove");
    expect(response.text).toContain("createImageBitmap");
    expect(response.text).toContain("Premium refinement");
    expect(response.text).toContain('id="agentProduct"');
    expect(response.text).toContain('id="agentChannel"');
    expect(response.text).toContain('id="agentOutput"');
    expect(response.text).toContain('id="agentForm"');
    expect(response.text).toContain("این نسخه فقط پیش‌نویس محلی می‌سازد");
    expect(response.text).not.toContain('id="agentObjective"');
    expect(response.text).not.toContain('id="salesCustomerMessage"');
    const inlineScript = response.text.match(/<script>([\s\S]*?)<\/script>/)?.[1];
    expect(inlineScript).toBeDefined();
    expect(() => new Script(inlineScript ?? "")).not.toThrow();
    expect(response.headers["x-powered-by"]).toBeUndefined();
  });

  it("rejects invalid credentials and cross-origin login attempts", async () => {
    const [wrongPassword, wrongOrigin] = await Promise.all([
      request(demoApp).post("/auth/login").set("Host", "demo.test").set("Origin", "http://demo.test")
        .type("form").send({ username: "rinovyx-demo", password: "wrong" }),
      request(demoApp).post("/auth/login").set("Host", "demo.test").set("Origin", "https://attacker.test")
        .type("form").send({ username: "rinovyx-demo", password: "test-secret" })
    ]);
    expect(wrongPassword.status).toBe(401);
    expect(wrongPassword.headers["set-cookie"]).toBeUndefined();
    expect(wrongOrigin.status).toBe(403);
  });

  it("serves the installable RINOVYX demo manifest, icon and scoped service worker only with a valid session", async () => {
    const login = await request(demoApp).post("/auth/login").set("Host", "demo.test").set("Origin", "http://demo.test")
      .type("form").send({ username: "rinovyx-demo", password: "test-secret" });
    const cookie = (login.headers["set-cookie"]?.[0] ?? "").split(";")[0] ?? "";
    const [manifest, icon, touchIcon, worker] = await Promise.all([
      request(demoApp).get("/demo.webmanifest").set("Cookie", cookie),
      request(demoApp).get("/demo-icon.svg").set("Cookie", cookie),
      request(demoApp).get("/demo-apple-touch-icon.png").set("Cookie", cookie),
      request(demoApp).get("/demo-sw.js").set("Cookie", cookie)
    ]);
    expect(manifest.status).toBe(200);
    expect(manifest.headers["content-type"]).toContain("application/manifest+json");
    expect(manifest.headers["cache-control"]).toBe("no-store");
    const manifestData = JSON.parse(manifest.text) as { start_url: string; display: string; icons: Array<{ src: string; sizes?: string; type?: string }> };
    expect(manifestData.start_url).toBe("/demo");
    expect(manifestData.display).toBe("standalone");
    expect(manifestData.icons[0].src).toBe("/demo-apple-touch-icon.png");
    expect(manifestData.icons[0].sizes).toBe("180x180");
    expect(manifestData.icons[0].type).toBe("image/png");
    expect(icon.status).toBe(200);
    expect(icon.headers["content-type"]).toContain("image/svg+xml");
    expect(icon.headers["cache-control"]).toBe("no-store");
    expect(icon.body.toString("utf8")).toContain("#24106c");
    expect(icon.body.toString("utf8")).toContain("#dce4ff");
    expect(touchIcon.status).toBe(200);
    expect(touchIcon.headers["content-type"]).toContain("image/png");
    expect(touchIcon.headers["cache-control"]).toBe("no-store");
    expect(touchIcon.body.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect(worker.status).toBe(200);
    expect(worker.headers["content-type"]).toContain("javascript");
    expect(worker.headers["cache-control"]).toBe("no-store");
    expect(worker.headers["service-worker-allowed"]).toBe("/demo");
    expect(worker.text).toContain('"/demo.webmanifest"');
    expect(worker.text).toContain('"/demo-apple-touch-icon.png"');
    expect(worker.text).not.toContain('cache.put("/demo"');
    expect(worker.text).not.toContain('caches.match("/demo")');
    expect(worker.text).not.toContain('"/demo",');
    const unauthenticatedTouchIcon = await request(demoApp).get("/demo-apple-touch-icon.png");
    expect(unauthenticatedTouchIcon.status).toBe(302);
    expect(unauthenticatedTouchIcon.headers.location).toBe("/login");
  });

  it("requires a separate finance credential and rejects the store demo session", async () => {
    const financeApp = createApiApp({
      demoAccessPassword: "store-secret",
      demoFinancePassword: "finance-secret",
      demoSessionSecret: "test-session-secret-that-is-at-least-32-bytes",
      demoOnly: true
    });
    const financeLoginPage = await request(financeApp).get("/finance/login");
    expect(financeLoginPage.status).toBe(200);
    expect(financeLoginPage.headers["x-frame-options"]).toBe("DENY");
    expect(financeLoginPage.headers["content-security-policy"]).toContain("frame-ancestors 'none'");

    const unauthorized = await request(financeApp).get("/platform/finance");
    expect(unauthorized.status).toBe(302);
    expect(unauthorized.headers.location).toBe("/finance/login");

    const storeLogin = await request(financeApp).post("/auth/login").set("Host", "demo.test").set("Origin", "http://demo.test")
      .type("form").send({ username: "rinovyx-demo", password: "store-secret" });
    const storeCookie = (storeLogin.headers["set-cookie"]?.[0] ?? "").split(";")[0] ?? "";
    const deniedStoreAccess = await request(financeApp).get("/platform/finance").set("Cookie", storeCookie);
    expect(deniedStoreAccess.status).toBe(302);
    expect(deniedStoreAccess.headers.location).toBe("/finance/login");

    const wrongFinancePassword = await request(financeApp).post("/auth/finance/login").set("Host", "demo.test").set("Origin", "http://demo.test")
      .type("form").send({ username: "rinovyx-finance", password: "store-secret" });
    expect(wrongFinancePassword.status).toBe(401);

    const financeLogin = await request(financeApp).post("/auth/finance/login").set("Host", "demo.test").set("Origin", "http://demo.test")
      .type("form").send({ username: "rinovyx-finance", password: "finance-secret" });
    expect(financeLogin.status).toBe(303);
    expect(financeLogin.headers.location).toBe("/platform/finance");
    const financeCookie = (financeLogin.headers["set-cookie"]?.[0] ?? "").split(";")[0] ?? "";
    expect(financeCookie).toContain("__Host-rinovyx_finance_session=");
    const response = await request(financeApp).get("/platform/finance").set("Cookie", financeCookie);

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("text/html");
    expect(response.headers["cache-control"]).toBe("no-store");
    expectInlineScriptsAuthorized(response.text, response.headers["content-security-policy"] ?? "");
    expect(response.text).toContain("امور مالی مستقل پلتفرم");
    expect(response.text).toContain("PLATFORM FINANCE");
    expect(response.text).toContain('id="notification-list"');
    expect(response.text).toContain('id="notification-count"');
    expect(response.text).toContain("/api/platform/purchase-notifications?limit=20");
    expect(response.text).toContain("/api/platform/purchase-notifications/");
    expect(response.text).toContain("},30000);");
    expect(response.headers["x-powered-by"]).toBeUndefined();
  });

  it("limits repeated demo login attempts independently of the global request budget", async () => {
    const limitedApp = createApiApp({ demoAccessPassword: "test-secret", demoSessionSecret: "test-session-secret-that-is-at-least-32-bytes" });
    const attempts = [];
    for (let index = 0; index < 6; index += 1) {
      attempts.push(await request(limitedApp).post("/auth/login").set("Host", "demo.test").set("Origin", "http://demo.test")
        .type("form").send({ username: "rinovyx-demo", password: "wrong" }));
    }
    expect(attempts.slice(0, 5).every((response) => response.status === 401)).toBe(true);
    expect(attempts[5].status).toBe(429);
  });

  it("lets the OIDC BFF own logout when security middleware is configured", async () => {
    const securedApp = createApiApp({
      securityBff: (request, response, next) => {
        if (request.method === "POST" && request.path === "/auth/logout") {
          response.status(204).end();
          return;
        }
        next();
      }
    });

    const response = await request(securedApp).post("/auth/logout");

    expect(response.status).toBe(204);
  });

  it("mounts optional security middleware before the JSON body parser", async () => {
    const securedApp = createApiApp({
      securityBff: (request, response, next) => {
        if (request.path === "/_security-order") {
          response.status(200).json({ bodyParsed: request.body !== undefined });
          return;
        }
        next();
      }
    });

    const response = await request(securedApp)
      .post("/_security-order")
      .send({ payload: "must not be parsed before security middleware" });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ bodyParsed: false });
  });

  it("requires the independent finance session on finance API routes, even in demo-only mode", async () => {
    const router = express.Router();
    router.get("/platform/finance/ping", (_req, res) => res.status(200).json({ ok: true }));
    const financeApiApp = createApiApp({
      demoAccessPassword: "store-secret",
      demoFinancePassword: "finance-secret",
      demoSessionSecret: "test-session-secret-that-is-at-least-32-bytes",
      demoOnly: true,
      authenticatedApi: {
        middleware: (_req, _res, next) => next(),
        router
      }
    });

    const denied = await request(financeApiApp).get("/api/platform/finance/ping");
    expect(denied.status).toBe(401);
    expect(denied.body).toEqual({ error: "finance_session_required" });

    const login = await request(financeApiApp).post("/auth/finance/login")
      .set("Host", "demo.test").set("Origin", "http://demo.test")
      .type("form").send({ username: "rinovyx-finance", password: "finance-secret" });
    expect(login.status).toBe(303);
    const financeCookie = (login.headers["set-cookie"]?.[0] ?? "").split(";")[0] ?? "";
    const allowed = await request(financeApiApp).get("/api/platform/finance/ping").set("Cookie", financeCookie);
    expect(allowed.status).toBe(200);
    expect(allowed.body).toEqual({ ok: true });
  });

  it("mounts protected API authentication before the route-owned JSON parser", async () => {
    let bodyWasParsedBeforeAuthentication = false;
    const router = express.Router();
    router.post("/protected", (req, res) => res.status(200).json({ body: req.body }));

    const protectedApp = createApiApp({
      authenticatedApi: {
        middleware: (req, _res, next) => {
          bodyWasParsedBeforeAuthentication = req.body !== undefined;
          next();
        },
        router
      }
    });
    const response = await request(protectedApp)
      .post("/api/protected")
      .send({ payload: "parsed only after authentication" });

    expect(response.status).toBe(200);
    expect(bodyWasParsedBeforeAuthentication).toBe(false);
    expect(response.body).toEqual({ body: { payload: "parsed only after authentication" } });
  });

  it("keeps explicitly public API routes outside the authenticated /api session gate", async () => {
    let authenticationWasInvoked = false;
    const publicRouter = express.Router();
    publicRouter.post("/api/public/ping", (req, res) => {
      res.status(200).json({ public: true, body: req.body });
    });
    const protectedRouter = express.Router();
    protectedRouter.post("/protected", (_req, res) => res.status(200).json({ protected: true }));

    const composedApp = createApiApp({
      publicRouter,
      authenticatedApi: {
        middleware: (_req, res, _next) => {
          authenticationWasInvoked = true;
          res.status(401).json({ error: "session_required" });
        },
        router: protectedRouter
      }
    });

    const publicResponse = await request(composedApp)
      .post("/api/public/ping")
      .send({ event: "anonymous-storefront-request" });

    expect(publicResponse.status).toBe(200);
    expect(publicResponse.body).toEqual({
      public: true,
      body: { event: "anonymous-storefront-request" }
    });
    expect(authenticationWasInvoked).toBe(false);

    const protectedResponse = await request(composedApp)
      .post("/api/protected")
      .send({ secret: "must-not-reach-parser-before-auth" });

    expect(protectedResponse.status).toBe(401);
    expect(authenticationWasInvoked).toBe(true);
  });

  it("returns a minimal liveness response", async () => {
    const response = await request(app).get("/health");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "ok" });
    expect(response.headers["x-powered-by"]).toBeUndefined();
  });

  it("returns a JSON 404 for unknown routes", async () => {
    const response = await request(app).get("/not-a-route");

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "Not found" });
  });
});
