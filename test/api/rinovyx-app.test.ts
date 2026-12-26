import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import type { Pool } from "pg";
import { createRinovyxAuthenticatedApiApp } from "../../src/api/rinovyx-app.js";
import type { OidcBffConfiguration } from "../../src/web/oidc-bff.js";

const base = {
  pool: { connect() {}, query() {} } as unknown as Pool,
  oidc: {} as OidcBffConfiguration,
  sessionEncryptionKey: Buffer.alloc(32),
  transactionEncryptionKey: Buffer.alloc(32),
  rateLimitHashKey: Buffer.alloc(32, 17),
  apiAudience: "infinyx-api"
};

describe("RINOVYX authenticated app composition", () => {
  it("rejects an invalid database pool before attempting OIDC discovery", async () => {
    await expect(createRinovyxAuthenticatedApiApp({
      ...base,
      pool: null as never
    })).rejects.toThrow("A PostgreSQL pool is required.");
  });

  it("validates the API audience before attempting OIDC discovery", async () => {
    await expect(createRinovyxAuthenticatedApiApp({
      ...base,
      apiAudience: " "
    })).rejects.toThrow("Invalid API audience configuration.");
  });
  it("keeps buyer and seller assistants dormant until V2", async () => {
    const [appSource, serverSource, authenticatedRouterSource, dashboardRouterSource, sellerPanelHtml, marketplaceHtml, marketplaceJs] = await Promise.all([
      readFile(new URL("../../src/api/rinovyx-app.ts", import.meta.url), "utf8"),
      readFile(new URL("../../src/server.ts", import.meta.url), "utf8"),
      readFile(new URL("../../src/api/rinovyx-authenticated-router.ts", import.meta.url), "utf8"),
      readFile(new URL("../../src/api/rinovyx-dashboard-router.ts", import.meta.url), "utf8"),
      readFile(new URL("../../public/index.html", import.meta.url), "utf8"),
      readFile(new URL("../../public/marketplace.html", import.meta.url), "utf8"),
      readFile(new URL("../../public/marketplace.js", import.meta.url), "utf8")
    ]);

    expect(serverSource).toContain("RINOVYX_PHONE_OTP_CHALLENGE_HMAC_KEY_BASE64");
    expect(serverSource).toContain("RINOVYX_PHONE_OTP_PHONE_FINGERPRINT_HMAC_KEY_BASE64");
    expect(serverSource).toContain("phoneOtpSecrets:");
    expect(appSource).not.toContain("createRinovyxBuyerAssistantRouter");
    expect(appSource).not.toContain("buyerAssistantProvider");
    expect(serverSource).not.toContain("buyerAssistantProvider");
    expect(authenticatedRouterSource).not.toContain("createRinovyxSalesAssistantRouter");
    expect(dashboardRouterSource.match(/verified[.]event_type = 'deposit_verified'/gu)).toHaveLength(3);
    expect(dashboardRouterSource).not.toMatch(/FROM orders WHERE tenant_id = [$]1/u);
    expect(sellerPanelHtml).not.toContain("seller-assistant");
    expect(sellerPanelHtml).not.toContain("seller-reply-form");
    expect(marketplaceHtml).not.toContain("buyer-assistant");
    expect(marketplaceHtml).not.toContain("دستیار خریدار");
    expect(marketplaceJs).not.toContain("/api/public/marketplace/assistant");
  });

});
