import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const savedHtml = readFileSync(new URL("../../public/buyer-saved-items.html", import.meta.url), "utf8");
const savedScript = readFileSync(new URL("../../public/buyer-saved-items.js", import.meta.url), "utf8");
const marketplaceHtml = readFileSync(new URL("../../public/marketplace.html", import.meta.url), "utf8");
const marketplaceScript = readFileSync(new URL("../../public/marketplace.js", import.meta.url), "utf8");

describe("RINOVYX buyer saved-item browser assets", () => {
  it("provides a private Persian saved-items page linked from the marketplace", () => {
    expect(savedHtml).toContain('<html lang="fa" dir="rtl">');
    expect(savedHtml).toContain('id="saved-products"');
    expect(savedHtml).toContain('id="saved-sellers"');
    expect(savedHtml).toContain('id="saved-search-form"');
    expect(savedHtml).toContain('id="saved-searches"');
    expect(savedHtml).toContain('id="buyer-preferences-form"');
    expect(savedHtml).toContain('id="personalization-enabled"');
    expect(savedHtml).toContain("فقط برای حساب خودت قابل مشاهده است");
    expect(savedHtml).toContain('href="/auth/login"');
    expect(savedHtml).toContain('href="/marketplace"');
    expect(marketplaceHtml).toContain('href="/buyer/saved-items"');
  });

  it("uses only same-origin authenticated APIs and the session CSRF token for mutations", () => {
    expect(savedScript).toContain('fetch("/auth/session"');
    expect(savedScript).toContain('headers["x-infinyx-csrf"] = await getCsrf()');
    expect(savedScript).toContain('credentials: "same-origin"');
    expect(savedScript).toContain('api("/buyer/saved-items/products/"');
    expect(savedScript).toContain('api("/buyer/saved-items/sellers/"');
    expect(savedScript).toContain('api("/buyer/saved-searches", "POST"');
    expect(savedScript).toContain('api("/buyer/preferences", "PUT"');
    expect(marketplaceScript).toContain('fetch("/api/buyer/saved-items/products/"');
    expect(marketplaceScript).toContain('fetch("/api/buyer/saved-items/sellers/"');
    expect(marketplaceScript).toContain('"x-infinyx-csrf":token');
  });

  it("renders untrusted catalogue and saved-item values as text, not HTML", () => {
    expect(savedScript).toContain("element.textContent = value");
    expect(savedScript).not.toContain("innerHTML");
    expect(marketplaceScript).toContain("item.name||\"محصول\"");
    expect(marketplaceScript).not.toContain("innerHTML");
  });

  it("validates storefront slugs and the public base domain before building seller links", () => {
    expect(savedScript).toContain("const SLUG = /^[a-z0-9]");
    expect(savedScript).toContain("function storeUrl(slug)");
    expect(savedScript).toContain("baseDomain.toLowerCase()");
    expect(marketplaceScript).toContain("function storefrontOrigin(slug)");
    expect(marketplaceScript).toContain("marketplaceBaseDomain=config.baseDomain.toLowerCase()");
  });

  it("offers product and seller save actions without accepting buyer identity from the browser", () => {
    expect(marketplaceScript).toContain("function saveMarketplaceProduct(productId,button)");
    expect(marketplaceScript).toContain("function saveMarketplaceSeller(storeSlug,button)");
    expect(marketplaceScript).toContain('node("button","save-product"');
    expect(marketplaceScript).toContain('node("button","save-seller"');
    expect(marketplaceScript).not.toMatch(/buyerUserId|buyer_user_id/iu);
  });

  it("does not introduce payment, bank, or external wallet dependencies into saved items", () => {
    expect(savedScript).not.toMatch(/bank|gateway|psp|iban|withdraw|top.?up|payment_provider/iu);
    expect(savedHtml).not.toMatch(/bank|gateway|psp|iban|withdraw|top.?up|payment_provider/iu);
    expect(savedScript).not.toMatch(/page_view|product_viewed|send_message|notification_provider|sms|email/iu);
  });
});
