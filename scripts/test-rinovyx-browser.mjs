import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE_PATH ?? "playwright";
const { chromium, webkit } = require(playwrightModule);
const browserEngineName = process.env.RINOVYX_BROWSER_ENGINE ?? "chromium";
if (browserEngineName !== "chromium" && browserEngineName !== "webkit") {
  throw new Error(`Unsupported RINOVYX_BROWSER_ENGINE: ${browserEngineName}`);
}
const browserEngine = browserEngineName === "webkit" ? webkit : chromium;

const html = await readFile(new URL("../public/seller-panel.html", import.meta.url), "utf8");
const homeHtml = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
const electricLightCss = await readFile(new URL("../public/rinovyx-electric-light.css", import.meta.url), "utf8");
const unifiedVisualSystemCss = await readFile(new URL("../public/rinovyx-unified-visual-system.css", import.meta.url), "utf8");
const artDirectionCss = await readFile(new URL("../public/rinovyx-art-direction.css", import.meta.url), "utf8");
const financeHtml = await readFile(new URL("../public/platform-finance.html", import.meta.url), "utf8");
const companionHtml = await readFile(new URL("../public/companion.html", import.meta.url), "utf8");
const companionJs = await readFile(new URL("../public/companion.js", import.meta.url), "utf8");
const sellerPanelCss = await readFile(new URL("../public/rinovyx-seller-panel.css", import.meta.url), "utf8");
const neonIdentityCss = await readFile(new URL("../public/rinovyx-neon-identity.css", import.meta.url), "utf8");
const sellerNavigationJs = await readFile(new URL("../public/rinovyx-seller-navigation.js", import.meta.url), "utf8");
const marketplaceHtml = await readFile(new URL("../public/marketplace.html", import.meta.url), "utf8");
const marketplaceLogo = await readFile(new URL("../public/assets/rinovyx-official-logo.webp", import.meta.url));
const artDirectionAssets = new Map(await Promise.all([
  "rinovyx-marketplace-hero.svg", "rinovyx-product-jam.svg", "rinovyx-product-pottery.svg",
  "rinovyx-product-bakery.svg", "rinovyx-product-textile.svg", "rinovyx-product-care.svg",
  "rinovyx-product-decor.svg", "rinovyx-rina-avatar.svg", "rinovyx-seller-dashboard-art.svg"
].map(async name => [`/assets/${name}`, await readFile(new URL(`../public/assets/${name}`, import.meta.url))])));
const marketplaceJs = await readFile(new URL("../public/marketplace.js", import.meta.url), "utf8");
const buyerWalletHtml = await readFile(new URL("../public/buyer-wallet.html", import.meta.url), "utf8");
const buyerWalletJs = await readFile(new URL("../public/buyer-wallet.js", import.meta.url), "utf8");
const buyerSavedItemsHtml = await readFile(new URL("../public/buyer-saved-items.html", import.meta.url), "utf8");
const orderSupportHtml = await readFile(new URL("../public/order-support.html", import.meta.url), "utf8");
const buyerSavedItemsJs = await readFile(new URL("../public/buyer-saved-items.js", import.meta.url), "utf8");
const server = createServer((request, response) => {
  const pathname = new URL(request.url ?? "/", "http://localhost").pathname;
  if (pathname === "/companion.js") {
    response.writeHead(200, { "content-type": "application/javascript; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; base-uri 'none'; frame-ancestors 'none'" });
    response.end(companionJs);
    return;
  }
  if (pathname === "/rinovyx-electric-light.css") {
    response.writeHead(200, { "content-type": "text/css; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
    response.end(electricLightCss);
    return;
  }
  if (pathname === "/rinovyx-unified-visual-system.css") {
    response.writeHead(200, { "content-type": "text/css; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
    response.end(unifiedVisualSystemCss);
    return;
  }
  if (pathname === "/rinovyx-art-direction.css") {
    response.writeHead(200, { "content-type": "text/css; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
    response.end(artDirectionCss);
    return;
  }
  if (artDirectionAssets.has(pathname)) {
    response.writeHead(200, { "content-type": "image/svg+xml; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
    response.end(artDirectionAssets.get(pathname));
    return;
  }
  if (pathname === "/rinovyx-neon-identity.css") {
    response.writeHead(200, { "content-type": "text/css; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
    response.end(neonIdentityCss);
    return;
  }
  if (pathname === "/rinovyx-seller-panel.css") {
    response.writeHead(200, { "content-type": "text/css; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
    response.end(sellerPanelCss);
    return;
  }
  if (pathname === "/assets/rinovyx-official-logo.webp") {
    response.writeHead(200, { "content-type": "image/webp", "cache-control": "no-store", "x-content-type-options": "nosniff" });
    response.end(marketplaceLogo);
    return;
  }
  if (pathname === "/buyer-saved-items.js") {
    response.writeHead(200, { "content-type": "application/javascript; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
    response.end(buyerSavedItemsJs);
    return;
  }
  if (pathname === "/buyer-wallet.js") {
    response.writeHead(200, { "content-type": "application/javascript; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
    response.end(buyerWalletJs);
    return;
  }
  if (pathname === "/marketplace.js") {
    response.writeHead(200, { "content-type": "application/javascript; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
    response.end(marketplaceJs);
    return;
  }
  if (pathname === "/rinovyx-seller-navigation.js") {
    response.writeHead(200, { "content-type": "application/javascript; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
    response.end(sellerNavigationJs);
    return;
  }
  const content = pathname === "/home" ? homeHtml : pathname === "/buyer/saved-items" ? buyerSavedItemsHtml : pathname === "/buyer/wallet" ? buyerWalletHtml : pathname === "/order-support" ? orderSupportHtml : pathname === "/platform/finance" ? financeHtml : pathname === "/companion" ? companionHtml : pathname === "/marketplace" ? marketplaceHtml : html;
  const headers = { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" };
  if (pathname === "/buyer/saved-items") {
    headers["referrer-policy"] = "no-referrer";
    headers["x-content-type-options"] = "nosniff";
    headers["x-frame-options"] = "DENY";
    headers["content-security-policy"] = "default-src 'self'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'";
  }
  if (pathname === "/companion") {
    headers["referrer-policy"] = "no-referrer";
    headers["x-content-type-options"] = "nosniff";
    headers["content-security-policy"] = "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
  }
  response.writeHead(200, headers);
  response.end(content);
});
await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(0, "127.0.0.1", resolve);
});
const address = server.address();
if (!address || typeof address === "string") throw new Error("Browser test server did not bind.");
const origin = `http://127.0.0.1:${address.port}`;
const browser = await browserEngine.launch({ headless: true });

const dashboard = (name = "فروشگاه آزمایشی") => ({
  generatedAt: "2026-12-05T12:00:00.000Z",
  store: { timezone: "Asia/Tehran", currencyCode: "USD", currencyMinorUnitExponent: 2 },
  customers: { activeLeads: 2, activeCustomers: 5, newRecordsLast30Days: 3 },
  acquisition: {
    cohortWindowDays: 30, leadsCreated: 3, convertedFromCohort: 1,
    conversionRatePercent: 33.3,
    campaigns: [{
      campaignId: "campaign-1", name: "کمپین آزمایشی", channel: "instagram",
      attributedLeads: 2, converted: 1, conversionRatePercent: 50
    }]
  },
  products: { activeProducts: 7 },
  orders: {
    draft: 1, confirmed: 2, fulfilled: 3, cancelled: 0,
    recordedTotals: [{ currencyCode: "USD", orderCount: 5, total: "1234.56" }]
  },
  followUps: {
    open: 4, overdue: 1, dueNext7Days: 2,
    upcoming: [{
      followUpId: "follow-up-1", customerId: "customer-1",
      customerName: name, title: "پیگیری آزمایشی",
      dueAt: "2026-12-06T10:00:00.000Z"
    }]
  },
  recentOrders: [{
    orderId: "order-1", status: "confirmed", currencyCode: "USD",
    total: "39.90", createdAt: "2026-12-05T10:00:00.000Z"
  }]
});


const workspaceCapabilitiesByRole = {
  owner: {
    canManageStoreSettings: true, canReadMembers: true, canManageMembers: true,
    canReadCustomers: true, canCreateCustomers: true, canUpdateCustomers: true,
    canReadProducts: true, canCreateProducts: true, canUpdateProducts: true,
    canReadOrders: true, canCreateOrders: true, canUpdateOrders: true, canCancelOrders: true,
    canReadBuyerContact: true, canManageFollowUps: true,
    canReadMarketing: true, canManageMarketing: true, canSuggestSalesReplies: true,
    canReadCommissions: true, canManageCommissions: true, canRecordOrderPaymentReceipt: true,
    canReadReports: true
  },
  admin: {
    canManageStoreSettings: true, canReadMembers: true, canManageMembers: true,
    canReadCustomers: true, canCreateCustomers: true, canUpdateCustomers: true,
    canReadProducts: true, canCreateProducts: true, canUpdateProducts: true,
    canReadOrders: true, canCreateOrders: true, canUpdateOrders: true, canCancelOrders: true,
    canReadBuyerContact: true, canManageFollowUps: true,
    canReadMarketing: true, canManageMarketing: true, canSuggestSalesReplies: true,
    canReadCommissions: true, canReadReports: true
  },
  manager: {
    canReadMembers: true, canReadCustomers: true, canCreateCustomers: true, canUpdateCustomers: true,
    canReadProducts: true, canCreateProducts: true, canUpdateProducts: true,
    canReadOrders: true, canCreateOrders: true, canUpdateOrders: true, canCancelOrders: true,
    canReadBuyerContact: true, canReadMarketing: true, canManageMarketing: true,
    canSuggestSalesReplies: true, canReadCommissions: true, canReadReports: true
  },
  editor: {
    canReadMembers: true, canReadCustomers: true, canCreateCustomers: true, canUpdateCustomers: true,
    canReadProducts: true, canCreateProducts: true, canUpdateProducts: true,
    canReadOrders: true, canCreateOrders: true, canUpdateOrders: true,
    canManageFollowUps: true, canReadMarketing: true, canManageMarketing: true, canReadCommissions: true
  },
  viewer: {
    canReadMembers: true, canReadCustomers: true, canReadProducts: true,
    canReadOrders: true, canReadMarketing: true, canReadCommissions: true, canReadReports: true
  }
};
function addWorkspaceCapabilities(body) {
  if (!body || !Array.isArray(body.workspaces)) return body;
  return {
    ...body,
    workspaces: body.workspaces.map(item => ({
      ...item,
      capabilities: {
        ...(workspaceCapabilitiesByRole[item.role] ?? workspaceCapabilitiesByRole.viewer),
        ...(item.capabilities ?? {})
      }
    }))
  };
}

async function newPage(workspaceResponse, contextOptions = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...contextOptions });
  const page = await context.newPage();
  page.on("pageerror", error => console.error("BROWSER_PAGE_ERROR:", error.stack || error.message));
  page.on("console", message => { if (message.type() === "error") console.error("BROWSER_CONSOLE_ERROR:", message.text()); });
  let dashboardFailure = null;
  let dashboardRequests = 0;
  let currentWorkspaceResponse = workspaceResponse;
  let releaseProfilePatch;
  let profilePatchStartedResolve;
  const profilePatchStarted = new Promise(resolve => { profilePatchStartedResolve = resolve; });
  const profilePatchGate = new Promise(resolve => { releaseProfilePatch = resolve; });
  await page.route("**/auth/session", async route => {
    apiState.sessionRequests += 1;
    await route.fulfill({ status: 200, contentType: "application/json",
      body: JSON.stringify({ authenticated: true, csrfToken: "browser-test-csrf" }) });
  });
  await page.route("**/auth/logout", async route => {
    const request = route.request();
    apiState.logoutRequests.push({ method: request.method(), csrf: request.headers()["x-infinyx-csrf"] ?? "" });
    const valid = request.method() === "POST" && request.headers()["x-infinyx-csrf"] === "browser-test-csrf";
    await route.fulfill({ status: valid ? 200 : 403, contentType: "application/json", body: JSON.stringify(valid ? { loggedOut: true } : { error: "csrf_rejected" }) });
  });
  const apiState = {
    csrfToken: "browser-test-csrf",
    sessionRequests: 0,
    logoutRequests: [],
    rejectNextStoreWriteAsUnauthenticated: false,
    holdNextProfilePatch: false,
    profilePatchStarted,
    releaseProfilePatch: () => releaseProfilePatch(),
    products: [], customers: [], followUps: [], orders: [], mutationHeaders: [], marketingDrafts: [], marketingHeaders: [],
    salesSuggestionHeaders: [], salesSuggestions: [], commissionSubmissions: [], onboardingRequests: [],
    storeProfile: { name: "فروشگاه آزمایشی", businessCity: "تهران", businessDeliveryAddress: "نشانی خصوصی آزمایشی", businessDescription: "توضیح آزمایشی", publicBusinessEmail: "hello@example.com", publicBusinessPhone: "+491234567", websiteUrl: "https://example.com", timezone: "Asia/Tehran", currencyCode: "USD" },
    storeProfileUpdates: [],
    receivingDetails: { configured: false, details: null },
    receivingDetailUpdates: [],
    members: [
      { role: "admin", status: "active" },
      { role: "editor", status: "active" }
    ],
    depositQueue: [
      { declarationId: "10000000-0000-4000-8000-000000000101", tenantId: "tenant-finance-a", orderId: "order-a", amountMinorUnits: "125000", currencyCode: "IRR", transferReference: "BANK-REF-1", destinationAccountRef: "masked:acct-1234", declaredAt: "2026-12-23T08:00:00.000Z", state: "submitted" },
      { declarationId: "10000000-0000-4000-8000-000000000102", tenantId: "tenant-finance-b", orderId: "order-b", amountMinorUnits: "7800", currencyCode: "IRR", transferReference: "BANK-REF-2", destinationAccountRef: "masked:acct-5678", declaredAt: "2026-12-23T08:30:00.000Z", state: "submitted" }
    ],
    depositDetails: {}, depositMutations: [], financeMfaRequired: false, financeAccessDenied: false,
    financeCapabilities: { canVerify: true, canReject: true },
    refundQueue: [{ tenantId: "tenant-refund-a", orderId: "10000000-0000-4000-8000-000000000201", refundReference: "refund-001", amountMinorUnits: "7000", currencyCode: "IRR", initiatedAt: "2026-12-22T08:00:00.000Z", beneficiaryConfirmed: false, evidenceRecorded: false }],
    refundBeneficiary: null, refundCompleted: false
  };
  for (const item of apiState.depositQueue) apiState.depositDetails[item.declarationId] = { ...item };
  await page.route("**/api/platform/finance/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const suffix = path.replace("/api/platform/finance", "");
    if (apiState.financeAccessDenied) {
      await route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "platform_resource_not_found" }) });
      return;
    }
    if (request.method() === "GET" && suffix === "/refunds") {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ refunds: apiState.refundQueue }) }); return;
    }
    if (request.method() === "GET" && suffix === "/refunds/10000000-0000-4000-8000-000000000201/refund-001") {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ refund: {
        ...apiState.refundQueue[0], beneficiaryAccountRef: apiState.refundBeneficiary?.beneficiaryAccountRef ?? null,
        confirmationMethod: apiState.refundBeneficiary?.confirmationMethod ?? null,
        buyerConfirmationRef: apiState.refundBeneficiary?.buyerConfirmationRef ?? null,
        confirmationReason: apiState.refundBeneficiary?.confirmationReason ?? null, completed: apiState.refundCompleted
      } }) }); return;
    }
    if (request.method() === "POST" && suffix === "/refunds/10000000-0000-4000-8000-000000000201/beneficiary") {
      const body = request.postDataJSON();
      if (request.headers()["x-infinyx-csrf"] !== "browser-test-csrf") {
        await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "csrf_rejected" }) }); return;
      }
      apiState.refundBeneficiary = body; apiState.refundQueue[0].beneficiaryConfirmed = true;
      await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ confirmed: true }) }); return;
    }
    if (request.method() === "POST" && suffix === "/refunds/10000000-0000-4000-8000-000000000201/complete") {
      if (request.headers()["x-infinyx-csrf"] !== "browser-test-csrf" ||
          request.headers()["x-rinovyx-bank-transaction-id"] !== "bank-refund-001" ||
          request.headers()["x-rinovyx-refund-amount-minor-units"] !== "7000") {
        await route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "invalid_refund_evidence" }) }); return;
      }
      apiState.refundCompleted = true; apiState.refundQueue = [];
      await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ completed: true }) }); return;
    }
    if (request.method() === "GET" && suffix === "/capabilities") {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(apiState.financeCapabilities) }); return;
    }
    if (request.method() === "GET" && suffix === "/deposit-declarations") {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ declarations: apiState.depositQueue }) }); return;
    }
    const detailParts = suffix.startsWith("/deposit-declarations/") && !suffix.endsWith("/verify") && !suffix.endsWith("/reject") ? suffix.split("/") : null;
    if (request.method() === "GET" && detailParts?.length === 3) {
      const detail = apiState.depositDetails[detailParts[2]];
      await route.fulfill({ status: detail ? 200 : 404, contentType: "application/json", body: JSON.stringify(detail ? { declaration: detail } : { error: "deposit_declaration_not_found" }) }); return;
    }
    const mutationParts = suffix.split("/");
    const mutationMatch = mutationParts.length === 4 && mutationParts[1] === "deposit-declarations" && ["verify", "reject"].includes(mutationParts[3]) ? mutationParts : null;
    if (request.method() === "POST" && mutationMatch) {
      const csrf = request.headers()["x-infinyx-csrf"] ?? "";
      const body = request.postDataJSON();
      apiState.depositMutations.push({ path: suffix, body, csrf });
      if (csrf !== "browser-test-csrf") {
        await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "csrf_rejected" }) }); return;
      }
      if (apiState.financeMfaRequired) {
        await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "mfa_step_up_required", stepUpPath: "/auth/login?step_up=platform-finance" }) }); return;
      }
      const detail = apiState.depositDetails[mutationMatch[2]];
      if (!detail || detail.state !== "submitted") {
        await route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "deposit_declaration_not_actionable" }) }); return;
      }
      if (mutationMatch[3] === "verify") {
        detail.state = "verified";
        apiState.depositQueue = apiState.depositQueue.filter(item => item.declarationId !== mutationMatch[2]);
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ verified: true, idempotent: false }) });
      } else {
        detail.state = "rejected"; detail.rejectionReason = body.reason;
        apiState.depositQueue = apiState.depositQueue.filter(item => item.declarationId !== mutationMatch[2]);
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ rejected: true, idempotent: false }) });
      }
      return;
    }
    await route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "not_found" }) });
  });
  await page.route("**/api/tenant", async route => {
    const request = route.request();
    const body = request.postDataJSON();
    apiState.onboardingRequests.push({
      body,
      csrf: request.headers()["x-infinyx-csrf"] ?? ""
    });
    if (request.method() !== "POST" ||
        request.headers()["x-infinyx-csrf"] !== "browser-test-csrf") {
      await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "csrf_rejected" }) });
      return;
    }
    currentWorkspaceResponse = {
      status: 200,
      body: { workspaces: [{ tenantId: "tenant-created", name: body.name, role: "owner" }] }
    };
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({ tenantId: "tenant-created", role: "owner" })
    });
  });
  await page.route("**/api/marketing/agent/draft**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const body = request.postDataJSON();
    apiState.marketingHeaders.push({
      csrf: request.headers()["x-infinyx-csrf"] ?? "",
      idempotencyKey: request.headers()["idempotency-key"] ?? ""
    });
    if (request.method() !== "POST" || path !== "/api/marketing/agent/draft" ||
        request.headers()["x-infinyx-csrf"] !== "browser-test-csrf" ||
        !request.headers()["idempotency-key"]) {
      await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "csrf_or_idempotency_rejected" }) });
      return;
    }
    apiState.marketingDrafts.push(body);
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      draft: {
        character: "rina",
        characterName: "رینا",
        variants: [
          "معرفی محصول آزمایشی بر پایه ویژگی‌های ثبت‌شده.",
          "محصول آزمایشی؛ انتخابی برای بررسی دقیق‌تر.",
          "با محصول آزمایشی بیشتر آشنا شوید."
        ],
        callToAction: "برای دریافت جزئیات بیشتر پیام دهید.",
        missingInformation: ["اطلاعات ابعاد محصول"],
        safetyNotes: ["قیمت و موجودی را پیش از انتشار بررسی کنید."]
      }
    }) });
  });
  await page.route("**/api/marketing/agent/reply-suggestion**", async route => {
    const request = route.request();
    const body = request.postDataJSON();
    apiState.salesSuggestionHeaders.push(request.headers()["x-infinyx-csrf"] ?? "");
    if (request.method() !== "POST" ||
        request.headers()["x-infinyx-csrf"] !== "browser-test-csrf" ||
        new URL(request.url()).pathname !== "/api/marketing/agent/reply-suggestion") {
      await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "csrf_rejected" }) });
      return;
    }
    apiState.salesSuggestions.push(body);
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      suggestion: {
        agent: "RINOVYX Sales Assistant",
        draftReply: "سلام، درباره محصول آزمایشی خوشحالیم راهنمایی‌تان کنیم.",
        contextUsed: ["نام محصول", "قیمت ثبت‌شده محصول"],
        missingDetails: [],
        sellerReviewRequired: true,
        externalMessageSent: false
      }
    }) });
  });
  await page.route("**/api/commission/statements**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === "POST" && path.endsWith("/payment-submissions") &&
        request.headers()["x-infinyx-csrf"] === "browser-test-csrf") {
      apiState.commissionSubmissions.push({ body: request.postDataJSON(), path });
      await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({
        submission: { payment_submission_id: "payment-submission-test-1", state: "submitted" },
        verificationRequired: true, idempotent: false
      }) });
      return;
    }
    if (request.method() !== "GET") {
      await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "csrf_rejected" }) });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      statements: []
    }) });
  });
  await page.route("**/api/store/**", async route => {
    const request = route.request();
    const method = request.method();
    const path = new URL(request.url()).pathname.replace(/\/+$/u, "") || "/";
    let status = 200;
    let payload = {};
    if (method !== "GET") {
      apiState.mutationHeaders.push(request.headers()["x-infinyx-csrf"] ?? "");
      if (apiState.rejectNextStoreWriteAsUnauthenticated) {
        apiState.rejectNextStoreWriteAsUnauthenticated = false;
        status = 401; payload = { error: "unauthorized" };
      } else if (request.headers()["x-infinyx-csrf"] !== apiState.csrfToken) {
        status = 403; payload = { error: "csrf_rejected" };
      }
    }
    if (status === 200 && path === "/api/store/receiving-details") {
      if (method === "GET") payload = apiState.receivingDetails;
      else if (method === "PATCH") {
        const body = request.postDataJSON();
        apiState.receivingDetailUpdates.push(body);
        apiState.receivingDetails = {
          configured: true,
          details: {
            method: body.method,
            cardLastFour: typeof body.cardNumber === "string" ? body.cardNumber.replace(/\D/gu, "").slice(-4) || null : null,
            ibanLastFour: typeof body.iban === "string" ? body.iban.replace(/\D/gu, "").slice(-4) || null : null,
            version: String(apiState.receivingDetailUpdates.length),
            changedAt: "2026-12-23T12:00:00.000Z"
          }
        };
        payload = { status: "saved", method: body.method, cardLastFour: apiState.receivingDetails.details.cardLastFour, ibanLastFour: apiState.receivingDetails.details.ibanLastFour, version: String(apiState.receivingDetailUpdates.length) };
      } else { status = 405; }
    } else if (status === 200 && path === "/api/store/profile") {
      if (method === "GET") payload = { store: apiState.storeProfile };
      else if (method === "PATCH") {
        if (apiState.holdNextProfilePatch) {
          apiState.holdNextProfilePatch = false;
          profilePatchStartedResolve();
          await profilePatchGate;
        }
        const body = request.postDataJSON();
        apiState.storeProfileUpdates.push(body);
        Object.assign(apiState.storeProfile, body);
        payload = { updated: true };
      } else { status = 405; }
    } else if (status === 200 && path === "/api/store/products") {
      if (method === "GET") payload = { products: apiState.products };
      else if (method === "POST") {
        const body = request.postDataJSON();
        const product = { productId: "product-" + (apiState.products.length + 1), ...body, currencyCode: "USD", archivedAt: null };
        apiState.products.push(product); status = 201; payload = { productId: product.productId };
      } else { status = 405; }
    } else if (status === 200 && path.startsWith("/api/store/products/") && path.endsWith("/archive") && method === "PATCH") {
      const id = path.split("/")[4];
      apiState.products = apiState.products.filter(item => item.productId !== id);
      payload = { status: "archived" };
    } else if (status === 200 && path.startsWith("/api/store/products/") && method === "PATCH") {
      const id = path.split("/")[4];
      const product = apiState.products.find(item => item.productId === id);
      if (!product) { status = 404; payload = { error: "product_not_found" }; }
      else { Object.assign(product, request.postDataJSON()); payload = { status: "updated" }; }
    } else if (status === 200 && path === "/api/store/customers") {
      if (method === "GET") payload = { customers: apiState.customers };
      else if (method === "POST") {
        const body = request.postDataJSON();
        const customer = { customerId: "customer-" + (apiState.customers.length + 1), ...body, archivedAt: null };
        apiState.customers.push(customer); status = 201; payload = { customerId: customer.customerId };
      } else { status = 405; }
    } else if (status === 200 && path.startsWith("/api/store/customers/") && path.endsWith("/archive") && method === "PATCH") {
      const id = path.split("/")[4];
      apiState.customers = apiState.customers.filter(item => item.customerId !== id);
      payload = { status: "archived" };
    } else if (status === 200 && path === "/api/store/follow-ups") {
      if (method === "GET") payload = { followUps: apiState.followUps.filter(item => item.status === "open") };
      else if (method === "POST") {
        const body = request.postDataJSON();
        const followUp = { followUpId: "follow-up-" + (apiState.followUps.length + 1), ...body, status: "open" };
        apiState.followUps.push(followUp); status = 201; payload = { followUpId: followUp.followUpId };
      } else { status = 405; }
    } else if (status === 200 && path.startsWith("/api/store/follow-ups/") && method === "PATCH") {
      const id = path.split("/")[4];
      const item = apiState.followUps.find(value => value.followUpId === id);
      if (!item) { status = 404; payload = { error: "follow_up_not_found" }; }
      else { Object.assign(item, request.postDataJSON()); payload = { status: "updated" }; }
    } else if (status === 200 && path === "/api/store/orders") {
      if (method === "GET") payload = { orders: apiState.orders };
      else if (method === "POST") {
        const body = request.postDataJSON();
        const product = apiState.products.find(item => item.productId === body.items[0].productId);
        const total = (Number(product.price) * body.items[0].quantity).toFixed(2);
        const order = { orderId: "order-" + (apiState.orders.length + 1), status: "draft",
          currencyCode: "USD", total, ...body };
        apiState.orders.push(order); status = 201; payload = { orderId: order.orderId, status: "draft" };
      } else { status = 405; }
    } else if (status === 200 && path.startsWith("/api/store/orders/") && method === "POST" &&
      /\/(confirm|fulfillment\/advance|cancel)$/u.test(path)) {
      const id = path.split("/")[4];
      const action = path.endsWith("/fulfillment/advance") ? "fulfillment/advance" : path.split("/")[5];
      const item = apiState.orders.find(value => value.orderId === id);
      if (!item) { status = 404; payload = { error: "order_not_found" }; }
      else if (action === "confirm") {
        item.status = "confirmed";
        if (!item.fulfillmentStatus) item.fulfillmentStatus = "not_started";
        payload = { status: "confirmed" };
      } else if (action === "fulfillment/advance") {
        const next = { not_started: "preparing", preparing: "dispatched" }[item.fulfillmentStatus || "not_started"];
        if (!next) { status = 409; payload = { error: "delivery_confirmation_required" }; }
        else {
          item.fulfillmentStatus = next;
          payload = { fulfillmentStatus: next };
        }
      } else {
        item.status = "cancelled";
        payload = { status: "cancelled" };
      }
    } else if (status === 200 && path.includes("/convert") && method === "POST") {
      const id = path.split("/")[4];
      const item = apiState.customers.find(value => value.customerId === id);
      if (!item) { status = 404; payload = { error: "lead_not_found" }; }
      else { item.recordType = "customer"; payload = { status: "converted", recordType: "customer" }; }
    } else if (status === 200) { status = 404; payload = { error: "not_found" }; }
    await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(payload) });
  });
  await page.route("**/api/tenant/members**", async route => {
    await route.fulfill({
      status: 200, contentType: "application/json",
      body: JSON.stringify({ members: apiState.members })
    });
  });
  await page.route("**/api/workspaces**", async route => {
    await route.fulfill({
      status: currentWorkspaceResponse.status,
      contentType: "application/json",
      body: JSON.stringify(addWorkspaceCapabilities(currentWorkspaceResponse.body))
    });
  });
  await page.route("**/api/workspaces/*/dashboard", async route => {
    dashboardRequests++;
    const tenantId = new URL(route.request().url()).pathname.split("/")[3];
    if (dashboardFailure === tenantId) {
      await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "unavailable" }) });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "cache-control": "no-store" },
      body: JSON.stringify(dashboard(tenantId === "tenant-b" ? "مشتری فروشگاه ب" : "مشتری فروشگاه الف"))
    });
  });
  return { context, page, apiState, setDashboardFailure: value => { dashboardFailure = value; }, getDashboardRequests: () => dashboardRequests };
}

async function openSellerRoom(page, roomId) {
  const navigation = page.getByRole("navigation", { name: "بخش‌های فروشگاهت" });
  const link = navigation.locator('a[href="#' + roomId + '"]');
  if (!(await link.isVisible())) {
    await page.locator(".seller-mobile-menu").click();
  }
  await link.click();
  await page.locator("#" + roomId).waitFor({ state: "visible" });
}

try {
  // The new public homepage is a distinct eight-room hub; the seller workspace remains the test root.
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await page.goto(`${origin}/home`);
    assert.equal(await page.locator(".room").count(), 8, "homepage must expose eight clear navigation rooms");
    assert.equal(await page.locator(".room.market").count(), 1, "marketplace room must be distinct");
    assert.equal(await page.locator(".rooms").evaluate(node => getComputedStyle(node).gridTemplateColumns.split(" ").length), 4, "desktop homepage must use four columns");
    await page.setViewportSize({ width: 768, height: 900 });
    assert.equal(await page.locator(".rooms").evaluate(node => getComputedStyle(node).gridTemplateColumns.split(" ").length), 2, "tablet homepage must use two columns");
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.locator(".rooms").evaluate(node => getComputedStyle(node).gridTemplateColumns.split(" ").length), 1, "mobile homepage must use one column");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "mobile homepage must not overflow horizontally");
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.screenshot({ path: "artifacts/rinovyx-home-desktop.png", fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: "artifacts/rinovyx-home-mobile.png", fullPage: true });


    assert.equal(await page.locator(".room.market").evaluate(node => getComputedStyle(node).getPropertyValue("--accent").trim()), "#7028D8");
    await page.getByRole("heading", { name: "پنل فروشنده", exact: true }).waitFor();
    await page.getByRole("heading", { name: "تنظیمات فروشگاه", exact: true }).waitFor();
    await page.goto(`${origin}/marketplace`);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.locator(".rina-photo").evaluate(node => node.decode().then(() => true).catch(() => false)), true, "marketplace must load the approved RINA portrait");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "mobile marketplace must not overflow horizontally");

    const marketplaceBackground = await page.locator("body").evaluate(node => getComputedStyle(node).backgroundImage);
    assert.equal(await page.locator(".seller").evaluate(node => getComputedStyle(node).color), "rgb(255, 255, 255)");
    assert.match(await page.locator(".seller").evaluate(node => getComputedStyle(node).backgroundImage), /112, 40, 216/, "marketplace CTA must use the shared violet gradient");
    const categoryChipColor = await page.evaluate(() => {
      const normal = document.createElement("button");
      normal.className = "category-chip";
      document.body.append(normal);
      const color = getComputedStyle(normal).color;
      normal.remove();
      return color;
    });
    assert.equal(categoryChipColor, "rgb(84, 33, 139)");
    assert.equal(await page.locator(".hero h1 em").evaluate(node => getComputedStyle(node).color), "rgb(112, 40, 216)");

    assert.match(marketplaceBackground, /192, 132, 252/, "marketplace must use the shared lilac canvas");
    await page.goto(`${origin}/buyer/wallet`);
    assert.equal(await page.locator("body").getAttribute("class"), "buyer-wallet-page");
    assert.equal(await page.locator(".panel").first().evaluate(node => getComputedStyle(node).backgroundColor), "rgb(238, 223, 251)");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "mobile buyer wallet must not overflow horizontally");
    await page.goto(origin);
    assert.equal(await page.locator(".seller-room-photo").first().evaluate(node => node.decode().then(() => true).catch(() => false)), true, "seller workspace must load the approved RINA portrait");
    assert.equal(await page.locator(".seller-room").count(), 8, "seller workspace must expose eight quick rooms");
    assert.match(await page.locator(".seller-quickstart").evaluate(node => getComputedStyle(node).backgroundImage), /rinovyx-seller-dashboard-art\.svg/,
      "seller workspace must render the original dashboard artwork");
    await page.getByText("به کسب‌وکارت فرصت دیده‌شدن بده ✨", { exact: true }).waitFor();
    assert.equal(await page.locator("body").evaluate(node => getComputedStyle(node).backgroundColor), "rgb(205, 185, 238)");
    assert.equal(await page.locator(".heading h1").evaluate(node => getComputedStyle(node).color), "rgb(84, 33, 139)");
    assert.equal(await page.locator(".footnote").first().evaluate(node => getComputedStyle(node).backgroundColor), "rgb(245, 237, 255)");
    assert.equal(await page.locator(".footnote").first().evaluate(node => getComputedStyle(node).color), "rgb(84, 33, 139)");
    assert.equal(await page.locator(".seller-mobile-menu").evaluate(node => getComputedStyle(node).backgroundColor), "rgb(241, 233, 251)");
    assert.equal(await page.locator(".sidebar").evaluate(node => getComputedStyle(node).backgroundColor), "rgb(220, 204, 244)", "seller sidebar must remain light lilac");

    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.screenshot({ path: "artifacts/rinovyx-seller-panel-desktop.png", fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: "artifacts/rinovyx-seller-panel-mobile.png", fullPage: true });
    assert.equal(await page.locator("#auth-entry").evaluate(node => getComputedStyle(node).color), "rgb(255, 255, 255)");
    const disabledSellerAction = await page.evaluate(() => {
      const button = document.createElement("button");
      button.className = "action-button";
      button.disabled = true;
      document.querySelector(".layout").append(button);
      const style = getComputedStyle(button);
      const result = { color: style.color, backgroundColor: style.backgroundColor };
      button.remove();
      return result;
    });
    assert.deepEqual(disabledSellerAction, { color: "rgb(128, 108, 149)", backgroundColor: "rgb(233, 223, 243)" });

    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "mobile seller workspace must not overflow horizontally");
    await page.goto(`${origin}/order-support`);
    assert.equal(await page.locator("body").getAttribute("class"), "order-support-page");
    assert.equal(await page.locator(".panel").first().evaluate(node => getComputedStyle(node).backgroundColor), "rgb(238, 223, 251)");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "mobile order support must not overflow horizontally");
    const marketplaceStylesheet = await page.request.get(`${origin}/rinovyx-electric-light.css?v=5`);
    assert.equal(marketplaceStylesheet.status(), 200);
    assert.match(marketplaceStylesheet.headers()["content-type"] ?? "", /text\/css/);
    await context.close();
  }

  // Authenticated seller workspace exposes logout and sends the BFF CSRF token before clearing local UI state.
  {
    const test = await newPage({ status: 200, body: { workspaces: [
      { tenantId: "tenant-logout", name: "فروشگاه خروج", role: "owner" }
    ] } });
    await test.page.goto(origin);
    await test.page.locator("#notice-title").getByText("اطلاعات فروشگاهت آماده‌ست", { exact: true }).waitFor();
    assert.equal(await test.page.locator("#auth-entry").isHidden(), true);
    assert.equal(await test.page.locator("#logout-action").isVisible(), true);
    await test.page.locator("#logout-action").click();
    await test.page.getByText("از حساب خارج شدید", { exact: true }).waitFor();
    assert.deepEqual(test.apiState.logoutRequests, [{
      method: "POST",
      csrf: test.apiState.csrfToken
    }]);
    assert.equal(await test.page.locator("#logout-action").isHidden(), true);
    assert.equal(await test.page.locator("#auth-entry").isVisible(), true);
    await test.context.close();
  }

  // Multiple workspaces require an explicit choice; no dashboard request occurs before selection.
  {
    const test = await newPage({ status: 200, body: { workspaces: [
      { tenantId: "tenant-a", name: "فروشگاه الف", role: "owner" },
      { tenantId: "tenant-b", name: "فروشگاه ب", role: "owner" }
    ] } });
    const { page } = test;
    await page.goto(origin);
    await page.getByText("یک فروشگاه را انتخاب کنید").waitFor();
    assert.equal(await page.locator("#workspace-select").isEnabled(), true);
    assert.equal(test.getDashboardRequests(), 0);
    await page.locator("#workspace-select").selectOption("tenant-b");
    await page.locator("#notice-title").getByText("اطلاعات فروشگاهت آماده‌ست", { exact: true }).waitFor();
    const sellerRooms = ["room-dashboard", "room-store", "room-customers", "room-orders", "room-growth", "room-finance", "room-account"];
    assert.equal(await page.locator(".seller-room-link").count(), sellerRooms.length, "seller navigation must expose exactly seven dedicated rooms");
    for (const roomId of sellerRooms) {
      await openSellerRoom(page, roomId);
      assert.equal(await page.locator(".seller-room-panel:visible").count(), 1, "only " + roomId + " may be visible at a time");
      assert.equal(await page.locator("#" + roomId).isVisible(), true);
    }
    const sellerTheme = await page.evaluate(() => {
      const root = getComputedStyle(document.body);
      const body = getComputedStyle(document.body);
      return {
        background: body.backgroundColor,
        foreground: body.color,
        purple: root.getPropertyValue("--rvx-purple").trim(),
        red: root.getPropertyValue("--rvx-red").trim(),
        blue: root.getPropertyValue("--rvx-blue").trim(),
        violet: root.getPropertyValue("--rvx-violet").trim()
      };
    });
    assert.equal(sellerTheme.background, "rgb(205, 185, 238)");
    assert.equal(sellerTheme.foreground, "rgb(67, 32, 111)");
    assert.equal(sellerTheme.purple, "#8B35D6");
    assert.equal(sellerTheme.red, "#A02068");
    assert.equal(sellerTheme.blue, "#7028D8");
    assert.equal(sellerTheme.violet, "#7136B5");
    assert.equal(await page.locator("#metric-leads").textContent(), "2");
    assert.equal(await page.locator("#metric-customers").textContent(), "5");
    assert.equal(await page.locator("#metric-products").textContent(), "7");
    assert.equal(await page.locator("#metric-followups").textContent(), "4");
    assert.equal(await page.locator("#acquisition-leads").textContent(), "3");
    assert.equal(await page.locator("#acquisition-converted").textContent(), "1");
    assert.equal(await page.locator("#acquisition-rate").textContent(), "33.3%");
    assert.match(await page.locator("#campaign-funnel-list").textContent(), /کمپین آزمایشی.*2 فرصت.*1 تبدیل/u);
    assert.equal(await page.locator("#recorded-totals").textContent(), "USD 1234.56");
    assert.match(await page.locator("#recent-orders").textContent(), /39\.90/u);
    assert.match(await page.locator("#upcoming-followups").textContent(), /مشتری فروشگاه ب/u);
    assert.equal(await page.locator("#commission-statement-list").count(), 0,
      "the retired seller commission statement workflow is not rendered in the V1 seller dashboard");

    // Dashboard loading and the permission-derived button state are asynchronous.
    await page.waitForFunction(() => {
      const button = document.querySelector("#product-submit");
      return button instanceof HTMLButtonElement && !button.disabled;
    });
    await openSellerRoom(page, "room-store");
    // The V1 seller catalogue exposes exactly the eight approved top-level categories.
    const categoryOptions = await page.locator("#product-form [name=categoryCode] option").evaluateAll(options =>
      options.map(option => ({ value: option.value, label: option.textContent?.trim() }))
    );
    assert.deepEqual(categoryOptions, [
      { value: "", label: "انتخاب دسته‌بندی" },
      { value: "apparel_bags_shoes", label: "پوشاک، کیف و کفش" },
      { value: "jewelry_accessories", label: "زیورآلات و اکسسوری" },
      { value: "home_kitchen_decor", label: "خانه، آشپزخانه و دکوراسیون" },
      { value: "handicrafts_art", label: "صنایع‌دستی و محصولات هنری" },
      { value: "beauty_personal_care", label: "زیبایی و مراقبت شخصی" },
      { value: "food_grocery", label: "خوراکی و محصولات غذایی" },
      { value: "toys_children", label: "کودک، اسباب‌بازی و سرگرمی" },
      { value: "books_stationery", label: "کتاب، نوشت‌افزار و لوازم تحریر" }
    ]);

    // The seller workflow uses authenticated API calls and CSRF for every write.
    await page.locator("#product-form [name=name]").fill("محصول آزمایشی");
    await page.locator("#product-form [name=sku]").fill("SKU-TEST");
    await page.locator("#product-form [name=price]").fill("19.95");
    await page.locator("#product-form [name=categoryCode]").selectOption("apparel_bags_shoes");
    await page.locator("#product-form button[type=submit]").click();
    await page.getByText("با موفقیت ثبت شد.").first().waitFor();
    await openSellerRoom(page, "room-store");
    await page.locator("#product-list").getByText("محصول آزمایشی").waitFor();
    assert.equal(test.apiState.products.length, 1);

    await openSellerRoom(page, "room-growth");
    await page.waitForFunction(() => {
      const button = document.querySelector("#marketing-generate");
      return button instanceof HTMLButtonElement && !button.disabled;
    });
    assert.match(await page.locator("#marketing-agent-title").textContent(), /رینا/u);
    await page.locator("#marketing-agent-form [name=productId]").selectOption(test.apiState.products[0].productId);
    await page.locator("#marketing-agent-form [name=channel]").selectOption("instagram");
    await page.locator("#marketing-agent-form button[type=submit]").click();
    await page.getByText("سه پیش‌نویس ساخته شد. هیچ کمپین یا پیامی منتشر یا ارسال نشده؛ نتیجه برای جلوگیری از تولید تکراری با همان شناسه درخواست، در سوابق امن سامانه نگهداری می‌شود.").waitFor();
    await page.locator("#marketing-draft-output").getByText("معرفی محصول آزمایشی بر پایه ویژگی‌های ثبت‌شده.").waitFor();
    assert.deepEqual(test.apiState.marketingDrafts, [{
      productId: test.apiState.products[0].productId, channel: "instagram"
    }]);
    assert.equal(test.apiState.marketingHeaders.length, 1);
    assert.equal(test.apiState.marketingHeaders[0].csrf, "browser-test-csrf");
    assert.ok(test.apiState.marketingHeaders[0].idempotencyKey);
    assert.match(await page.locator("#marketing-draft-output").textContent(), /اطلاعات ابعاد محصول/u);
    assert.match(await page.locator("#marketing-draft-output").textContent(), /قیمت و موجودی را پیش از انتشار بررسی کنید/u);



    await openSellerRoom(page, "room-customers");
    await page.locator("#customer-form [name=recordType]").selectOption("lead");
    await page.locator("#customer-form [name=name]").fill("سرنخ آزمایشی");
    await page.locator("#customer-form [name=source]").selectOption("instagram");
    await page.locator("#customer-form button[type=submit]").click();
    await page.locator("#customer-list").getByText("سرنخ آزمایشی").waitFor();
    assert.equal(test.apiState.customers.length, 1);

    await page.locator("#followup-form [name=customerId]").selectOption(test.apiState.customers[0].customerId);
    await page.locator("#followup-form [name=title]").fill("تماس فردا");
    await page.locator("#followup-form [name=dueAt]").fill("2026-12-07T10:30:00+03:30");
    await page.locator("#followup-form button[type=submit]").click();
    await page.locator("#followup-list").getByText("تماس فردا").waitFor();
    assert.equal(test.apiState.followUps.length, 1);

    await openSellerRoom(page, "room-orders");
    await page.locator("#order-form [name=customerId]").selectOption(test.apiState.customers[0].customerId);
    await page.locator("#order-form [name=productId]").selectOption(test.apiState.products[0].productId);
    await page.locator("#order-form [name=quantity]").fill("2");
    await page.locator("#order-form button[type=submit]").click();
    await page.locator("#order-list").getByText("پیش‌نویس").waitFor();
    await page.locator("#order-list").getByRole("button", { name: "تأیید سفارش" }).click();
    await page.locator("#order-list").getByText("تأییدشده").waitFor();
    assert.equal(test.apiState.orders[0].status, "confirmed");
    assert.equal(test.apiState.mutationHeaders.length, 5);
    assert.ok(test.apiState.mutationHeaders.every(value => value === "browser-test-csrf"));
    const localizedDate = await page.locator("#recent-orders tr td").nth(3).textContent();
    assert.ok(localizedDate && localizedDate !== "—", "order timestamps must render in the Store timezone");
    await page.locator("#workspace-select").focus();
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement?.id), "retry-load", "keyboard tab order must reach retry control after workspace selector");
    assert.equal(await page.locator("html").getAttribute("dir"), "rtl");
    assert.equal(await page.locator("html").getAttribute("lang"), "fa");
    assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0]);

    await openSellerRoom(page, "room-store");
    await page.locator("#product-list").getByText("ویرایش مشخصات محصول").click();
    await page.locator("#product-list [name=name]").fill("محصول ویرایش‌شده");
    await page.locator("#product-list [name=sku]").fill("SKU-EDITED");
    await page.locator("#product-list [name=description]").fill("توضیحات به‌روزشده");
    await page.locator("#product-list [name=price]").fill("21.00");
    await page.locator("#product-list").getByRole("button", { name: "ذخیره مشخصات" }).click();
    await page.locator("#product-list").getByText(/محصول ویرایش‌شده/u).waitFor();
    assert.equal(test.apiState.products[0].name, "محصول ویرایش‌شده");
    assert.equal(test.apiState.products[0].sku, "SKU-EDITED");
    assert.equal(test.apiState.products[0].price, "21.00");
    assert.equal(test.apiState.products[0].description, "توضیحات به‌روزشده");
    assert.equal(test.apiState.mutationHeaders.length, 6);
    assert.ok(test.apiState.mutationHeaders.every(value => value === "browser-test-csrf"));

    // The public storefront profile is editable from the seller workspace and saved through the authenticated API.
    await openSellerRoom(page, "room-store");
    assert.equal(await page.locator("#store-profile-form [name=name]").inputValue(), "فروشگاه آزمایشی");
    assert.equal(await page.locator("#store-profile-form [name=businessDescription]").inputValue(), "توضیح آزمایشی");
    await page.locator("#store-profile-form [name=name]").fill("فروشگاه هنری آزمایشی");
    await page.locator("#store-profile-form [name=businessDescription]").fill("محصولات دست‌ساز و خانگی");
    await page.locator("#store-profile-form button[type=submit]").click();
    await page.getByText("مشخصات فروشگاه ذخیره شد و در ویترینت نمایش داده می‌شه.", { exact: true }).waitFor();
    assert.deepEqual(test.apiState.storeProfileUpdates.at(-1), {
      name: "فروشگاه هنری آزمایشی", businessCity: "تهران", businessDeliveryAddress: "نشانی خصوصی آزمایشی", businessDescription: "محصولات دست‌ساز و خانگی"
    });
    assert.equal(test.apiState.mutationHeaders.length, 7);
    await openSellerRoom(page, "room-finance");

    // Seller direct-payment instructions are editable only by a settings manager;
    // full bank identifiers are sent only on the explicit save and never returned to the UI.
    assert.equal(await page.locator("#seller-receiving-form [name=method]").inputValue(), "cash_on_handoff");
    assert.equal(await page.locator("#seller-receiving-form [name=accountHolderName]").isHidden(), true);
    await page.locator("#seller-receiving-form [name=method]").selectOption("card_to_card");
    assert.equal(await page.locator("#seller-receiving-form [name=accountHolderName]").isVisible(), true);
    await page.locator("#seller-receiving-form [name=accountHolderName]").fill("فروشنده آزمایشی");
    await page.locator("#seller-receiving-form [name=cardNumber]").fill("6037999309248265");
    await page.locator("#seller-receiving-save").click();
    await page.getByText("چطور پولت رو می‌گیری؟ مستقیم با موفقیت ذخیره شد.", { exact: true }).waitFor();
    assert.deepEqual(test.apiState.receivingDetailUpdates.at(-1), {
      method: "card_to_card", accountHolderName: "فروشنده آزمایشی", cardNumber: "6037999309248265"
    });
    assert.equal(await page.locator("#seller-receiving-status").textContent(), "چطور پولت رو می‌گیری؟ مستقیم با موفقیت ذخیره شد.");
    assert.match(await page.locator("#seller-receiving-current").textContent(), /پایان کارت: ۸۲۶۵|پایان کارت: 8265/u);
    assert.doesNotMatch(await page.locator("#seller-receiving-status").textContent(), /6037999309248265/u);
    assert.equal(await page.locator("#seller-receiving-form [name=cardNumber]").inputValue(), "",
      "full bank identifiers must not be reloaded into the browser after saving");
    assert.equal(test.apiState.mutationHeaders.at(-1), "browser-test-csrf");
    assert.equal(test.apiState.mutationHeaders.length, 8);

    // A failed workspace switch clears the previous Store's sensitive dashboard values.
    test.setDashboardFailure("tenant-a");
    await page.locator("#workspace-select").selectOption("tenant-a");
    await openSellerRoom(page, "room-dashboard");
    await page.getByText("نتونستیم اطلاعات فروشگاهت رو بگیریم").waitFor();
    assert.equal(await page.locator("#metric-customers").textContent(), "—");
    assert.equal(await page.locator("#store-profile-form [name=name]").inputValue(), "");
    assert.equal(await page.locator("#store-profile-form [name=businessDescription]").inputValue(), "");
    assert.doesNotMatch(await page.locator("#upcoming-followups").textContent(), /مشتری فروشگاه ب/u);
    assert.equal(await page.locator("#recent-orders").locator("tr").count(), 1);

    // Retry reloads the workspace list; the selected Store must be chosen again.
    test.setDashboardFailure(null);
    await page.locator("#retry-load").click();
    await page.getByText("یک فروشگاه را انتخاب کنید").waitFor();
    await page.locator("#workspace-select").selectOption("tenant-a");
    await page.locator("#notice-title").getByText("اطلاعات فروشگاهت آماده‌ست", { exact: true }).waitFor();
    await page.setViewportSize({ width: 375, height: 812 });
    const dimensions = await page.evaluate(() => {
      const viewport = document.documentElement.clientWidth;
      const overflowingElements = [document.documentElement, document.body, ...document.querySelectorAll("body *")]
        .map(element => {
          const rect = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          return {
            tag: element.tagName.toLowerCase(),
            id: element.id || null,
            className: typeof element.className === "string" ? element.className : null,
            left: Math.round(rect.left),
            right: Math.round(rect.right),
            width: Math.round(rect.width),
            scrollWidth: element.scrollWidth,
            clientWidth: element.clientWidth,
            overflowX: style.overflowX
          };
        })
        .filter(element => element.width > 0 &&
          (element.left < -1 || element.right > viewport + 1 ||
           element.scrollWidth > element.clientWidth + 1))
        .slice(0, 40);
      return {
        viewport,
        content: document.documentElement.scrollWidth,
        overflowingElements
      };
    });
    assert.ok(
      dimensions.content <= dimensions.viewport + 1,
      `mobile layout must not create page-level horizontal overflow: ${JSON.stringify(dimensions)}`
    );
    await test.context.close();
  }

  // A single workspace is selected automatically and loaded.
  {
    const test = await newPage({ status: 200, body: { workspaces: [
      { tenantId: "tenant-a", name: "فروشگاه یکتا", role: "owner" }
    ] } });
    await test.page.goto(origin);
    await test.page.locator("#notice-title").getByText("اطلاعات فروشگاهت آماده‌ست", { exact: true }).waitFor();
    assert.equal(await test.page.locator("#workspace-select").inputValue(), "tenant-a");
    assert.equal(await test.page.locator("#seller-quickstart").isHidden(), true);
    await test.context.close();
  }

  // Seller lifecycle controls expose only transitions supported by the API and carry CSRF.
  {
    const test = await newPage({ status: 200, body: { workspaces: [
      { tenantId: "tenant-a", name: "فروشگاه چرخه عملیات", role: "owner" }
    ] } });
    const { page, apiState } = test;
    apiState.products = [{ productId: "product-1", name: "محصول آزمایشی", sku: "SKU-1", currencyCode: "USD", price: "12.50" }];
    apiState.customers = [{ customerId: "customer-1", recordType: "lead", name: "سرنخ آزمایشی", source: "manual", email: null, phone: null }];
    apiState.followUps = [
      { followUpId: "follow-up-1", customerId: "customer-1", title: "پیگیری تکمیل", dueAt: "2026-12-06T10:00:00.000Z", status: "open" },
      { followUpId: "follow-up-2", customerId: "customer-1", title: "پیگیری لغو", dueAt: "2026-12-07T10:00:00.000Z", status: "open" }
    ];
    apiState.orders = [
      { orderId: "order-1", status: "draft", currencyCode: "USD", total: "12.50" },
      { orderId: "order-2", status: "draft", currencyCode: "USD", total: "25.00" }
    ];
    await page.goto(origin);
    await page.locator("#notice-title").getByText("اطلاعات فروشگاهت آماده‌ست", { exact: true }).waitFor();
    await openSellerRoom(page, "room-store");
    await page.locator("#product-list").getByText("محصول آزمایشی").waitFor();

    await page.locator("#product-list").getByRole("button", { name: "بایگانی" }).click();
    await page.locator("#product-list").getByText("محصولی ثبت نشده است").waitFor();
    assert.equal(apiState.products.length, 0);

    await openSellerRoom(page, "room-customers");
    await page.locator("#customer-list").getByRole("button", { name: "تبدیل به مشتری" }).click();
    await page.locator("#customer-list").getByText("سرنخ آزمایشی").waitFor();
    assert.equal(apiState.customers[0].recordType, "customer");
    await page.locator("#customer-list").getByRole("button", { name: "بایگانی" }).click();
    await page.locator("#customer-list").getByText("مشتری احتمالی یا مشتری ثبت نشده است").waitFor();
    assert.equal(apiState.customers.length, 0);

    await openSellerRoom(page, "room-customers");
    await page.locator("#followup-list").getByRole("button", { name: "انجام شد" }).first().click();
    await page.locator("#followup-list").getByText("پیگیری تکمیل").waitFor({ state: "detached" });
    await page.locator("#followup-list").getByText("پیگیری لغو").waitFor();
    assert.equal(apiState.followUps[0].status, "completed");
    await page.locator("#followup-list").getByRole("button", { name: "لغو پیگیری" }).first().click();
    await page.getByText("پیگیری بازی وجود ندارد").waitFor();
    assert.equal(apiState.followUps[1].status, "cancelled");

    await openSellerRoom(page, "room-orders");
    await page.locator("#order-list").getByRole("button", { name: "تأیید سفارش" }).first().click();
    await page.locator("#order-list").getByRole("button", { name: "شروع آماده‌سازی" }).waitFor();
    assert.equal(apiState.orders[0].status, "confirmed");
    await page.locator("#order-list").getByRole("button", { name: "شروع آماده‌سازی" }).click();
    await page.locator("#order-list").getByRole("button", { name: "ثبت ارسال" }).waitFor();
    assert.equal(apiState.orders[0].fulfillmentStatus, "preparing");
    await page.locator("#order-list").getByRole("button", { name: "ثبت ارسال" }).click();
    await page.locator("#order-list").getByText("ارسال شده؛ منتظر اعلام تحویل و تأیید خریدار").waitFor();
    assert.equal(apiState.orders[0].fulfillmentStatus, "dispatched");
    assert.equal(apiState.orders[0].status, "confirmed");
    await page.locator("#order-list").getByRole("button", { name: "تکمیل سفارش" }).waitFor({ state: "detached" });
    const cancellableOrder = page.locator("#order-list .mvp-row").filter({ hasText: "order-2" });
    await cancellableOrder.getByRole("button", { name: "لغو سفارش" }).click();
    await page.locator("#order-list").getByText("لغوشده").waitFor();
    assert.equal(apiState.orders[1].status, "cancelled");

    assert.ok(apiState.mutationHeaders.length >= 7);
    assert.ok(apiState.mutationHeaders.every(value => value === "browser-test-csrf"),
      "every seller mutation must carry the session CSRF token");
    await test.context.close();
  }

  // Read-only members can inspect the dashboard but cannot submit business writes.
  {
    const test = await newPage({ status: 200, body: { workspaces: [
      { tenantId: "tenant-viewer", name: "فروشگاه فقط‌خواندنی", role: "viewer" }
    ] } });
    await test.page.goto(origin);
    await test.page.locator("#notice-title").getByText("اطلاعات فروشگاهت آماده‌ست", { exact: true }).waitFor();
    await openSellerRoom(test.page, "room-store");
    await test.page.locator("#product-list").waitFor();
    assert.equal(await test.page.locator("#product-submit").isDisabled(), true);
    assert.equal(await test.page.locator("#customer-form button[type=submit]").isDisabled(), true);
    assert.equal(await test.page.locator("#followup-form button[type=submit]").isDisabled(), true);
    assert.equal(await test.page.locator("#order-submit").isDisabled(), true);
    assert.equal(await test.page.locator("#commission-statement-list").getByRole("button", { name: "ثبت درخواست بررسی واریز" }).count(), 0);
    await test.context.close();
  }

  // Seller lifecycle controls expose only API-supported transitions and carry CSRF.
  {
    const test = await newPage({ status: 200, body: { workspaces: [
      { tenantId: "tenant-a", name: "فروشگاه چرخه عملیات", role: "owner" }
    ] } });
    const { page, apiState } = test;
    apiState.products = [{ productId: "product-1", name: "محصول آزمایشی", sku: "SKU-1", currencyCode: "USD", price: "12.50" }];
    apiState.customers = [{ customerId: "customer-1", recordType: "lead", name: "سرنخ آزمایشی", source: "manual", email: null, phone: null }];
    apiState.followUps = [
      { followUpId: "follow-up-1", customerId: "customer-1", title: "پیگیری تکمیل", dueAt: "2026-12-06T10:00:00.000Z", status: "open" },
      { followUpId: "follow-up-2", customerId: "customer-1", title: "پیگیری لغو", dueAt: "2026-12-07T10:00:00.000Z", status: "open" }
    ];
    apiState.orders = [
      { orderId: "order-1", status: "draft", currencyCode: "USD", total: "12.50" },
      { orderId: "order-2", status: "draft", currencyCode: "USD", total: "25.00" }
    ];
    await page.goto(origin);
    await page.locator("#notice-title").getByText("اطلاعات فروشگاهت آماده‌ست", { exact: true }).waitFor();
    await openSellerRoom(page, "room-store");
    await page.locator("#product-list").getByText("محصول آزمایشی").waitFor();

    await page.locator("#product-list").getByRole("button", { name: "بایگانی" }).click();
    await page.getByText("محصولی ثبت نشده است").waitFor();
    assert.equal(apiState.products.length, 0);

    await openSellerRoom(page, "room-customers");
    await page.locator("#customer-list").getByRole("button", { name: "تبدیل به مشتری" }).click();
    await page.locator("#customer-list").getByText("سرنخ آزمایشی").waitFor();
    assert.equal(apiState.customers[0].recordType, "customer");
    await page.locator("#customer-list").getByRole("button", { name: "بایگانی" }).click();
    await page.getByText("مشتری احتمالی یا مشتری ثبت نشده است").waitFor();
    assert.equal(apiState.customers.length, 0);

    await openSellerRoom(page, "room-customers");
    await page.locator("#followup-list").getByRole("button", { name: "انجام شد" }).first().click();
    await page.locator("#followup-list").getByText("پیگیری تکمیل").waitFor({ state: "detached" });
    await page.locator("#followup-list").getByText("پیگیری لغو").waitFor();
    assert.equal(apiState.followUps[0].status, "completed");
    await page.locator("#followup-list").getByRole("button", { name: "لغو پیگیری" }).first().click();
    await page.getByText("پیگیری بازی وجود ندارد").waitFor();
    assert.equal(apiState.followUps[1].status, "cancelled");

    await openSellerRoom(page, "room-orders");
    await page.locator("#order-list").getByRole("button", { name: "تأیید سفارش" }).first().click();
    await page.locator("#order-list").getByRole("button", { name: "شروع آماده‌سازی" }).waitFor();
    assert.equal(apiState.orders[0].status, "confirmed");
    await page.locator("#order-list").getByRole("button", { name: "شروع آماده‌سازی" }).click();
    await page.locator("#order-list").getByRole("button", { name: "ثبت ارسال" }).waitFor();
    assert.equal(apiState.orders[0].fulfillmentStatus, "preparing");
    await page.locator("#order-list").getByRole("button", { name: "ثبت ارسال" }).click();
    await page.locator("#order-list").getByText("ارسال شده؛ منتظر اعلام تحویل و تأیید خریدار").waitFor();
    assert.equal(apiState.orders[0].fulfillmentStatus, "dispatched");
    assert.equal(apiState.orders[0].status, "confirmed");
    await page.locator("#order-list").getByRole("button", { name: "تکمیل سفارش" }).waitFor({ state: "detached" });
    await page.locator("#order-list").getByRole("button", { name: "لغو سفارش" }).first().click();
    await page.locator("#order-list").getByText("لغوشده").waitFor();
    assert.equal(apiState.orders[1].status, "cancelled");

    assert.ok(apiState.mutationHeaders.length >= 7);
    assert.ok(apiState.mutationHeaders.every(value => value === "browser-test-csrf"),
      "every seller mutation must carry the session CSRF token");
    await test.context.close();
  }

  // A first-time authenticated user can create a Store and become its owner.
  {
    const test = await newPage({ status: 200, body: { workspaces: [] } });
    await test.page.goto(origin);
    await test.page.getByText("فروشگاه فعالی برای این حساب پیدا نشد").waitFor();
    assert.equal(await test.page.locator("#workspace-onboarding").isVisible(), true);
    assert.equal(await test.page.locator("#seller-quickstart").isVisible(), true);
    assert.equal(await test.page.locator("#seller-quickstart-action").getAttribute("href"), "#workspace-onboarding");
    assert.equal(await test.page.locator("#seller-quickstart-action").innerText(), "شروع رایگان\nساخت فروشگاه من");
    await test.page.locator("#workspace-create-form [name=name]").fill("فروشگاه تازه");
    await test.page.locator("#workspace-create-form [name=timezone]").selectOption("Asia/Tehran");
    await test.page.locator("#workspace-create-form [name=currencyCode]").fill("IRR");
    await test.page.locator("#workspace-create-form button[type=submit]").click();
    await test.page.locator("#notice-title").getByText("اطلاعات فروشگاهت آماده‌ست", { exact: true }).waitFor();
    assert.equal(await test.page.locator("#workspace-select").inputValue(), "tenant-created");
    assert.equal(await test.page.locator("#workspace-onboarding").isHidden(), true);
    assert.deepEqual(test.apiState.onboardingRequests, [{
      body: { name: "فروشگاه تازه", timezone: "Asia/Tehran", currencyCode: "IRR" },
      csrf: "browser-test-csrf"
    }]);
    await test.context.close();
  }

  // Platform finance staff verify buyer deposit declarations; legacy seller payment submissions are absent.
  {
    const seller = await newPage({ status: 200, body: { workspaces: [{ tenantId: "tenant-seller", name: "فروشگاه فروشنده", role: "owner" }] } });
    await seller.page.goto(origin);
    await seller.page.locator("#notice-title").getByText("اطلاعات فروشگاهت آماده‌ست", { exact: true }).waitFor();
    assert.equal(await seller.page.locator('a[href="/platform/finance"]').count(), 0);
    assert.equal(await seller.page.locator("#platform-finance").count(), 0);
    await seller.context.close();

    const test = await newPage({ status: 200, body: { workspaces: [] } });
    const { page, apiState } = test;
    await page.goto(origin + "/platform/finance");
    await page.getByText("بررسی درخواست‌های واریز").waitFor();
    await page.locator("#deposit-queue").getByRole("button").first().click();
    await page.getByText("تأیید و ثبت واریز").waitFor();
    page.once("dialog", dialog => dialog.accept());
    await page.getByRole("button", { name: "تأیید و ثبت واریز" }).click();
    await page.getByText("تأیید دستی ثبت شد و رویداد مالی ایجاد شد.").waitFor();
    assert.equal(apiState.depositMutations[0].path.endsWith("/verify"), true);
    assert.equal(apiState.depositMutations[0].csrf, "browser-test-csrf");

    await page.locator("#deposit-queue").getByRole("button").first().click();
    await page.getByRole("button", { name: "رد اعلام واریز" }).click();
    await page.locator("#deposit-rejection-reason").fill("شماره پیگیری با گردش حساب مقصد تطبیق ندارد");
    page.once("dialog", dialog => dialog.accept());
    await page.getByRole("button", { name: "ثبت رد اعلام واریز" }).click();
    await page.getByText("رد اعلام واریز و علت آن ثبت شد.").waitFor();
    assert.equal(apiState.depositMutations[1].path.endsWith("/reject"), true);
    assert.equal(apiState.depositMutations[1].body.reason, "شماره پیگیری با گردش حساب مقصد تطبیق ندارد");
    assert.equal(apiState.depositMutations[1].csrf, "browser-test-csrf");
    await test.context.close();
  }

  // Read-only platform finance roles see deposit declarations but never receive action controls.
  {
    const test = await newPage({ status: 200, body: { workspaces: [] } });
    test.apiState.financeCapabilities = { canVerify: false, canReject: false };
    await test.page.goto(origin + "/platform/finance");
    await test.page.locator("#deposit-queue").getByRole("button").first().click();
    await test.page.getByText("این حساب مجوز تأیید یا رد اعلام واریز را ندارد.").waitFor();
    assert.equal(await test.page.getByRole("button", { name: "تأیید و ثبت واریز" }).count(), 0);
    assert.equal(await test.page.getByRole("button", { name: "رد اعلام واریز" }).count(), 0);
    await test.context.close();
  }

  // Step-up MFA is required before a platform deposit-verification mutation.
  {
    const test = await newPage({ status: 200, body: { workspaces: [] } });
    test.apiState.financeMfaRequired = true;
    await test.page.goto(origin + "/platform/finance");
    await test.page.locator("#deposit-queue").getByRole("button").first().click();
    await test.page.getByRole("button", { name: "تأیید و ثبت واریز" }).waitFor();
    test.page.once("dialog", dialog => dialog.accept());
    await test.page.getByRole("button", { name: "تأیید و ثبت واریز" }).click();
    await test.page.waitForURL("**/auth/login?step_up=platform-finance");
    assert.equal(test.apiState.depositMutations.length, 1);
    await test.context.close();
  }

  // Platform staff without finance-read permission fail closed and receive no deposit queue data.
  {
    const test = await newPage({ status: 200, body: { workspaces: [] } });
    test.apiState.financeAccessDenied = true;
    await test.page.goto(origin + "/platform/finance");
    await test.page.getByText("دسترسی به صف اعلام واریز برای این حساب مجاز نیست.").waitFor();
    assert.equal(await test.page.locator("#deposit-queue .item").count(), 0);
    await test.context.close();
  }

  // Expired/missing session produces a signed-out state without dashboard data.
  {
    const test = await newPage({ status: 401, body: { error: "unauthorized" } });
    await test.page.goto(origin);
    await test.page.getByText("برای مشاهده فروشگاه وارد شوید").waitFor();
    assert.equal(await test.page.locator("#workspace-select").isDisabled(), true);
    assert.equal(test.getDashboardRequests(), 0);
    await test.context.close();
  }

  // Malformed workspace payload fails closed instead of rendering invented zeroes.
  {
    const test = await newPage({ status: 200, body: { workspaces: [{ tenantId: 7, name: null }] } });
    await test.page.goto(origin);
    await test.page.getByText("فهرست فروشگاه‌ها دریافت نشد").waitFor();
    assert.equal(await test.page.locator("#metric-products").textContent(), "—");
    await test.context.close();
  }

  // Contextual seller help must be discoverable, keyboard-operable and viewport-safe.
  {
    const test = await newPage({ status: 200, body: { workspaces: [
      { tenantId: "tenant-help", name: "فروشگاه راهنما", role: "owner" }
    ] } });
    const { page } = test;
    await page.goto(origin);
    await page.locator("#notice-title").getByText("اطلاعات فروشگاهت آماده‌ست", { exact: true }).waitFor();
    assert.ok(await page.locator(".context-help-trigger:visible").count() > 0,
      "visible contextual help triggers must be attached to seller sections");
    await page.locator("#seller-help-open").click();
    await page.locator("#seller-help-panel").waitFor({ state: "visible" });
    assert.match(await page.locator("#seller-help-copy").textContent(), /داشبورد|فروشگاه|محصول/u);
    await page.keyboard.press("Escape");
    await page.locator("#seller-help-panel").waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => document.activeElement?.id), "seller-help-open",
      "Escape must close the help panel and restore focus");
    const contextualTrigger = page.locator(".context-help-trigger:visible").first();
    await contextualTrigger.click();
    await page.locator("#seller-help-panel").waitFor({ state: "visible" });
    assert.ok(await page.locator("#seller-help-copy").textContent(),
      "section help must render contextual guidance");
    await page.locator("#seller-help-close").click();
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains("context-help-trigger")), true,
      "closing contextual help must restore focus to the originating section trigger");
    await contextualTrigger.click();
    await page.locator("#seller-help-panel").waitFor({ state: "visible" });
    await page.setViewportSize({ width: 375, height: 812 });
    const helpBounds = await page.locator("#seller-help-panel").boundingBox();
    assert.ok(helpBounds && helpBounds.x >= 0 && helpBounds.x + helpBounds.width <= 376,
      "the help panel must remain inside the horizontal mobile viewport");
    assert.ok(helpBounds && helpBounds.y >= 0 && helpBounds.y + helpBounds.height <= 813,
      "the help panel must remain inside the vertical mobile viewport");
    await test.context.close();
  }


  // The seller navigation is grouped, keyboard-accessible and collapses cleanly on mobile.
  {
    const test = await newPage({ status: 200, body: { workspaces: [
      { tenantId: "tenant-navigation", name: "فروشگاه مسیرها", role: "owner" }
    ] } });
    const { page, apiState } = test;
    await page.goto(origin);
    await page.locator("#notice-title").getByText("اطلاعات فروشگاهت آماده‌ست", { exact: true }).waitFor();
    await page.locator(".seller-nav-group").first().waitFor();
    assert.equal(await page.locator(".seller-nav-group").count(), 7);
    assert.equal(await page.locator(".seller-room-panel").count(), 7);
    await page.locator("#seller-account-settings").waitFor({ state: "attached" });
    assert.equal(await page.locator("#seller-profile-form").count(), 1);
    assert.equal(await page.locator("#seller-members-list").count(), 1);
    assert.equal(await page.locator(".seller-room-panel:not([hidden])").count(), 1,
      "exactly one seller room must be visible at a time");
    const navigation = page.getByRole("navigation", { name: "بخش‌های فروشگاهت" });
    for (const roomName of [/میزکار/u, /ویترین و محصولات/u, /مشتری‌ها و پیگیری/u,
      /سفارش‌ها/u, /رشد و بازاریابی/u, /مالی و کارمزد رینوویکس/u, /حساب و تنظیمات/u]) {
      assert.equal(await navigation.getByRole("link", { name: roomName }).count(), 1,
        "every focused work area must have one navigation entry");
    }
    await navigation.getByRole("link", { name: /ویترین و محصولات/u }).click();
    await page.waitForURL("**/#room-store");
    await page.locator("#room-store:not([hidden])").waitFor();
    await page.locator("#room-dashboard").waitFor({ state: "attached" });
    assert.equal(await page.locator("#room-dashboard").getAttribute("hidden"), "");
    assert.equal(await navigation.locator('a[href="#room-store"]').getAttribute("aria-current"), "page");
    await openSellerRoom(page, "room-finance");
    assert.equal(await page.locator("#seller-receiving-panel").count(), 1,
      "the existing seller receiving-method form must be placed in the finance room");
    assert.equal(await page.locator("#seller-receiving-panel #seller-receiving-form").count(), 1,
      "the finance room must retain exactly one canonical receiving-method form");
    assert.equal(await page.locator("#seller-receiving-details-form").isVisible(), false,
      "the duplicate generated receiving-method form must not be visible");
    assert.equal(await page.locator("#seller-deposit-terms").isVisible(), false,
      "the duplicate generated commission-terms panel must not be visible");
    await page.setViewportSize({ width: 375, height: 812 });
    const menu = page.locator(".seller-mobile-menu");
    await menu.waitFor({ state: "visible" });
    await menu.click();
    assert.equal(await menu.getAttribute("aria-expanded"), "true");
    await page.locator("#seller-primary-nav.is-open").waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await menu.getAttribute("aria-expanded"), "false", "Escape must close the mobile seller navigation");
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains("seller-mobile-menu")), true,
      "closing the mobile seller navigation must restore focus to its toggle");
    await menu.click();
    await page.getByRole("navigation", { name: "بخش‌های فروشگاهت" }).getByRole("link", { name: /سفارش‌ها/u }).click();
    assert.equal(await page.locator("#seller-primary-nav").evaluate(node => node.classList.contains("is-open")), false);
    await page.waitForURL("**/#room-orders");
    await page.locator("#room-orders:not([hidden])").waitFor();
    await page.locator("#seller-reviews").waitFor({ state: "visible" });
    assert.equal(await page.locator(".seller-room-panel:not([hidden])").count(), 1);
    apiState.members.push({ role: "__proto__", status: "unexpected" });
    await page.reload();
    await openSellerRoom(page, "room-account");
    await page.locator("#seller-members-list .seller-member-row").nth(2).waitFor();
    assert.match(await page.locator("#seller-members-list .seller-member-row").nth(2).textContent(), /عضو · نامشخص/u,
      "unrecognized member role/status values must use safe fallback labels");
    await test.context.close();
  }

  // Seller account settings are tenant-scoped and use CSRF-protected mutations.
  {
    const test = await newPage({ status: 200, body: { workspaces: [
      { tenantId: "tenant-settings", name: "فروشگاه تنظیمات", role: "admin",
        capabilities: { canManageStoreSettings: true, canReadMembers: true, canManageMembers: true } }
    ] } }, { timezoneId: "Europe/Berlin" });
    test.apiState.storeProfile.timezone = null;
    const { page, apiState } = test;
    await page.goto(origin);
    await page.locator("#notice-title").getByText("اطلاعات فروشگاهت آماده‌ست", { exact: true }).waitFor();
    await openSellerRoom(page, "room-account");
    await page.locator("#seller-profile-form [name=name]").waitFor();
    assert.equal(await page.locator("#seller-profile-form [name=name]").inputValue(), "فروشگاه آزمایشی");
    assert.equal(await page.locator("#seller-profile-form [name=currencyCode]").inputValue(), "USD");
    assert.equal(await page.locator("#seller-profile-form [name=timezone]").inputValue(), "Europe/Berlin",
      "an empty stored timezone must default to the validated browser IANA timezone");
    await openSellerRoom(page, "room-account");
    await page.locator("#seller-profile-form [name=name]").fill("فروشگاه به‌روزشده");
    await page.locator("#seller-profile-form [name=businessDescription]").fill("معرفی جدید");
    await page.locator("#seller-profile-form button[type=submit]").click();
    await page.getByText("اطلاعات فروشگاهت ذخیره شد.").waitFor();
    assert.equal(apiState.storeProfileUpdates.length, 1);
    assert.equal(apiState.storeProfileUpdates[0].name, "فروشگاه به‌روزشده");
    assert.equal(apiState.storeProfileUpdates[0].businessDescription, "معرفی جدید");
    assert.equal(apiState.storeProfileUpdates[0].timezone, "Europe/Berlin");
    assert.equal(await page.locator("#seller-members-list").getByText(/ویرایشگر.*فعال/u).count(), 1);
    const memberListText = await page.locator("#seller-members-list").textContent();
    assert.doesNotMatch(memberListText, /شناسه عضو|نسل عضویت|bbbbbbbb|10000000-0000-4000-8000-000000000101/u);
    assert.equal(await page.locator("#seller-members-list .seller-member-row").first().getByRole("button").count(), 0);
    assert.equal(await page.locator("#seller-members-list .seller-member-row").nth(1).getByRole("button").count(), 0,
      "member lifecycle actions must remain hidden until every member has a verified seller-facing identity");
    assert.match(await page.locator("#seller-members-status").textContent(), /فعلاً امکان مدیریت اعضا فعال نیست/u);
    await test.context.close();
  }

  // A rejected seller session invalidates the cached CSRF token before the next write.
  {
    const test = await newPage({ status: 200, body: { workspaces: [
      { tenantId: "tenant-a", name: "فروشگاه الف", role: "owner" }
    ] } });
    const { page, apiState } = test;
    await page.goto(origin);
    await page.locator("#workspace-select").selectOption("tenant-a");
    await openSellerRoom(page, "room-account");
    await page.locator("#seller-profile-status").getByText("اطلاعات فروشگاهت آماده‌ست.").waitFor();
    apiState.rejectNextStoreWriteAsUnauthenticated = true;
    await openSellerRoom(page, "room-account");
    await page.locator("#seller-profile-form [name=name]").fill("تلاش اول");
    await page.locator("#seller-profile-form button[type=submit]").click();
    await page.locator("#seller-profile-status").getByText("ذخیره انجام نشد", { exact: false }).waitFor();
    assert.equal(apiState.sessionRequests, 2,
      "workspace bootstrap and the independent settings client each obtain their own session token");
    await openSellerRoom(page, "room-account");
    await page.locator("#seller-profile-form [name=name]").fill("تلاش دوم");
    await page.locator("#seller-profile-form button[type=submit]").click();
    await page.locator("#seller-profile-status").getByText("اطلاعات فروشگاهت ذخیره شد.").waitFor();
    assert.equal(apiState.sessionRequests, 3,
      "the next write must fetch a fresh CSRF token after a 401 response");
    assert.equal(apiState.storeProfileUpdates.length, 1);
    await test.context.close();
  }

  // A stale profile-save completion must not re-enable controls after switching tenants.
  {
    const test = await newPage({ status: 200, body: { workspaces: [
      { tenantId: "tenant-a", name: "فروشگاه الف", role: "owner" },
      { tenantId: "tenant-b", name: "فروشگاه ب", role: "viewer" }
    ] } });
    const { page, apiState } = test;
    await page.goto(origin);
    await page.getByText("یک فروشگاه را انتخاب کنید").waitFor();
    await page.locator("#workspace-select").selectOption("tenant-a");
    await openSellerRoom(page, "room-account");
    await page.locator("#seller-profile-status").getByText("اطلاعات فروشگاهت آماده‌ست.").waitFor();
    apiState.holdNextProfilePatch = true;
    await openSellerRoom(page, "room-account");
    await page.locator("#seller-profile-form [name=name]").fill("تغییر فروشگاه الف");
    await page.locator("#seller-profile-form button[type=submit]").click();
    await apiState.profilePatchStarted;
    await page.locator("#workspace-select").selectOption("tenant-b");
    await page.locator("#seller-profile-status").getByText("می‌تونی اطلاعات رو ببینی؛ برای تغییرش باید مدیر یا مالک فروشگاه باشی.").waitFor();
    assert.equal(await page.locator("#seller-profile-form button[type=submit]").isDisabled(), true);
    apiState.releaseProfilePatch();
    await page.waitForTimeout(100);
    assert.equal(await page.locator("#seller-profile-form button[type=submit]").isDisabled(), true,
      "a completed request from the previous tenant must not re-enable the current tenant's submit button");
    assert.equal(await page.locator("#seller-profile-form [name=name]").isDisabled(), true);
    await test.context.close();
  }

  // Viewer permissions keep seller settings read-only and hide membership mutations.
  {
    const test = await newPage({ status: 200, body: { workspaces: [
      { tenantId: "tenant-viewer", name: "فروشگاه مشاهده", role: "viewer",
        capabilities: { canManageStoreSettings: false, canReadMembers: true, canManageMembers: false } }
    ] } });
    const { page } = test;
    await page.goto(origin);
    await page.locator("#notice-title").getByText("اطلاعات فروشگاهت آماده‌ست", { exact: true }).waitFor();
    assert.equal(await page.locator("#seller-profile-form [name=name]").isDisabled(), true);
    assert.equal(await page.locator("#seller-profile-form button[type=submit]").isDisabled(), true);
    assert.equal(await page.locator("#seller-receiving-form [name=method]").isDisabled(), true);
    assert.equal(await page.locator("#seller-receiving-save").isDisabled(), true);
    assert.equal(await page.locator("#seller-members-list .seller-member-row").count(), 2);
    assert.equal(await page.locator("#seller-members-list button").count(), 0);
    assert.match(await page.locator("#seller-members-status").textContent(), /فهرست اعضا رو ببینی/u);
    await test.context.close();
  }

  // Assistant send controls follow explicit workspace capabilities, not broad role labels.
  {
    const manager = await newPage({ status: 200, body: { workspaces: [
      { tenantId: "tenant-manager", name: "فروشگاه مدیر", role: "manager" }
    ] } });
    manager.apiState.products = [{ productId: "manager-product", name: "محصول مدیر", currencyCode: "USD", price: "10.00" }];
    manager.apiState.customers = [{ customerId: "manager-customer", recordType: "lead", name: "مشتری مدیر" }];
    manager.apiState.followUps = [{ followUpId: "manager-follow", customerId: "manager-customer", title: "پیگیری مدیر", dueAt: "2026-12-10T10:00:00Z", status: "open" }];
    manager.apiState.orders = [{ orderId: "manager-order", status: "draft", currencyCode: "USD", total: "10.00" }];
    await manager.page.goto(origin);
    await manager.page.locator("#notice-title").getByText("اطلاعات فروشگاهت آماده‌ست", { exact: true }).waitFor();
    await manager.page.locator("#followup-list").getByText("پیگیری مدیر").waitFor({ state: "attached" });
    assert.equal(await manager.page.locator("#followup-list button").count(), 0);
    await openSellerRoom(manager.page, "room-orders");
    assert.equal(await manager.page.locator("#order-list").getByRole("button", { name: "لغو سفارش" }).count(), 1);
    assert.equal(await manager.page.locator("#seller-assistant").count(), 0);
    assert.equal(await manager.page.locator("#rina-chat-send").isDisabled(), false);
    assert.equal(await manager.page.locator("#sales-suggest-button").count(), 0);
    await manager.context.close();

    const editor = await newPage({ status: 200, body: { workspaces: [
      { tenantId: "tenant-editor", name: "فروشگاه ویرایشگر", role: "editor" }
    ] } });
    editor.apiState.products = [{ productId: "editor-product", name: "محصول ویرایشگر", currencyCode: "USD", price: "10.00" }];
    editor.apiState.customers = [{ customerId: "editor-customer", recordType: "lead", name: "مشتری ویرایشگر" }];
    editor.apiState.followUps = [{ followUpId: "editor-follow", customerId: "editor-customer", title: "پیگیری ویرایشگر", dueAt: "2026-12-10T10:00:00Z", status: "open" }];
    editor.apiState.orders = [{ orderId: "editor-order", status: "draft", currencyCode: "USD", total: "10.00" }];
    await editor.page.goto(origin);
    await editor.page.locator("#notice-title").getByText("اطلاعات فروشگاهت آماده‌ست", { exact: true }).waitFor();
    await editor.page.locator("#followup-list").getByText("پیگیری ویرایشگر").waitFor({ state: "attached" });
    assert.equal(await editor.page.locator("#followup-list button").filter({ hasText: "انجام شد" }).count(), 1);
    assert.equal(await editor.page.locator("#order-list").getByRole("button", { name: "لغو سفارش" }).count(), 0);
    assert.equal(await editor.page.locator("#seller-assistant").count(), 0);
    assert.equal(await editor.page.locator("#rina-chat-send").isDisabled(), false);
    await editor.context.close();

    const restricted = await newPage({ status: 200, body: { workspaces: [
      { tenantId: "tenant-restricted", name: "فروشگاه محدود", role: "manager", capabilities: { canReadMarketing: false, canManageMarketing: false } }
    ] } });
    await restricted.page.goto(origin);
    await restricted.page.locator("#notice-title").getByText("اطلاعات فروشگاهت آماده‌ست", { exact: true }).waitFor();
    assert.equal(await restricted.page.locator("#seller-assistant").count(), 0);
    assert.equal(await restricted.page.locator("#rina-chat-send").isDisabled(), true);
    await restricted.context.close();
  }

  // Ario and Rina companion chat uses the authenticated session bootstrap, CSRF, and safe text rendering.
  {
    const context = await browser.newContext({ viewport: { width: 375, height: 812 } });
    const page = await context.newPage();
    const turns = [];
    await page.route("**/auth/session", async route => {
      await route.fulfill({ status: 200, contentType: "application/json",
        body: JSON.stringify({ authenticated: true, csrfToken: "companion-browser-csrf" }) });
    });
    await page.route("**/api/companion/turn", async route => {
      const request = route.request();
      const body = request.postDataJSON();
      turns.push({ method: request.method(), body, csrf: request.headers()["x-infinyx-csrf"] ?? "" });
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
        characterId: body.characterId, characterName: body.characterId === "ario" ? "آریو" : "رینا",
        intent: "small_talk", matched: true, reply: body.characterId === "ario" ? "پاسخ آریو" : "پاسخ رینا",
        engine: "local-rules"
      }) });
    });
    await page.goto(origin + "/companion");
    await page.locator("#chat").waitFor({ state: "visible" });
    assert.equal(await page.locator('[data-character="rina"]').getAttribute("aria-pressed"), "true");
    await page.locator('[data-character="ario"]').click();
    assert.equal(await page.locator("#chatTitle").textContent(), "گفت‌وگو با آریو");
    const hostileText = '<img src=x onerror=alert(1)>';
    await page.locator("#messageInput").fill(hostileText);
    await page.locator("#sendButton").click();
    await page.getByText("پاسخ آریو", { exact: true }).waitFor();
    assert.equal(await page.locator("#messages img").count(), 0, "user text must never be interpreted as HTML");
    assert.equal(await page.getByText(hostileText, { exact: true }).count(), 1);
    await page.locator('[data-character="rina"]').click();
    await page.locator("#messageInput").fill("سلام رینا");
    await page.locator("#sendButton").click();
    await page.getByText("پاسخ رینا", { exact: true }).waitFor();
    assert.deepEqual(turns.map(turn => turn.body.characterId), ["ario", "rina"]);
    assert.ok(turns.every(turn => turn.method === "POST" && turn.csrf === "companion-browser-csrf"));
    assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
    assert.ok(await page.locator("#composer").isVisible());
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      "companion layout must not overflow a narrow mobile viewport");
    await context.close();
  }

  // Failed requests preserve the draft so the user can retry without retyping.
  {
    const context = await browser.newContext();
    const page = await context.newPage();
    let attempts = 0;
    await page.route("**/auth/session", async route => route.fulfill({
      status: 200, contentType: "application/json",
      body: JSON.stringify({ authenticated: true, csrfToken: "retry-csrf" })
    }));
    await page.route("**/api/companion/turn", async route => {
      attempts += 1;
      await route.fulfill(attempts === 1
        ? { status: 503, contentType: "application/json", body: JSON.stringify({ error: "temporary" }) }
        : { status: 200, contentType: "application/json", body: JSON.stringify({
            characterId: "rina", characterName: "رینا", intent: "small_talk",
            matched: true, reply: "پاسخ پس از تلاش دوباره", engine: "local-rules"
          }) });
    });
    await page.goto(origin + "/companion");
    await page.locator("#chat").waitFor({ state: "visible" });
    await page.locator("#messageInput").fill("این پیام باید حفظ شود");
    await page.locator("#sendButton").click();
    await page.getByText("فعلاً امکان پاسخ‌گویی وجود ندارد. دوباره تلاش کن.", { exact: true }).waitFor();
    assert.equal(await page.locator("#messageInput").inputValue(), "این پیام باید حفظ شود");
    await page.locator("#sendButton").click();
    await page.getByText("پاسخ پس از تلاش دوباره", { exact: true }).waitFor();
    assert.equal(attempts, 2);
    assert.equal(await page.locator("#messageInput").inputValue(), "");
    await context.close();
  }


  // Public marketplace catalogue and buyer assistant: public-only data, Persian RTL and mobile layout.
  {
    const context = await browser.newContext({ viewport: { width: 375, height: 812 } });
    const page = await context.newPage();
    const catalogueRequests = [];
    const buyerRequests = [];
    const saveRequests = [];
    const productId = "00000000-0000-4000-8000-000000000002";
    await page.route("**/auth/session", route => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ authenticated: true, csrfToken: "browser-test-csrf" }) }));
    await page.route("**/api/buyer/saved-items/sellers/*", async route => {
      const request = route.request();
      saveRequests.push({ method: request.method(), headers: request.headers(), url: request.url() });
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ kind: "saved" }) });
    });
    await page.route("**/api/buyer/saved-items/products/*", async route => {
      const request = route.request();
      saveRequests.push({ method: request.method(), headers: request.headers(), url: request.url() });
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ kind: "saved" }) });
    });
    await page.route(/\/api\/public\/marketplace\/config(?:\?.*)?$/, route => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ baseDomain: "rinovyx.test" }) }));
    await page.route("**/api/public/marketplace/catalogue**", async route => {
      catalogueRequests.push({ url: route.request().url(), headers: route.request().headers() });
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
        items: [
          { productId, storeSlug: "atelier", storeName: "کارگاه آتلیه", name: "شمع دست‌ساز", description: "شمع معطر دست‌ساز", categoryCode: "handicrafts_art", priceMinorUnits: "1200000", currencyCode: "IRR", currencyMinorUnitExponent: 0 },
          { productId: "00000000-0000-4000-8000-000000000003", storeSlug: "mazzehaye-khune", storeName: "مزه‌های خونه", name: "مربای بهارنارنج خونگی", description: "مربای خونگی با عطر بهارنارنج", categoryCode: "food_grocery", priceMinorUnits: "280000", currencyCode: "IRR", currencyMinorUnitExponent: 0 },
          { productId: "00000000-0000-4000-8000-000000000004", storeSlug: "dastdoozak", storeName: "دست‌دوزک", name: "کیف پارچه‌ای دست‌دوز", description: "کیف سبک و رنگی، دوخته‌شده با دست", categoryCode: "apparel_bags_shoes", priceMinorUnits: "850000", currencyCode: "IRR", currencyMinorUnitExponent: 0 },
          { productId: "00000000-0000-4000-8000-000000000005", storeSlug: "ranginkaman", storeName: "رنگین‌کمان", name: "گوشواره رنگی", description: "یه جفت گوشواره سبک و خوش‌رنگ", categoryCode: "jewelry_accessories", priceMinorUnits: "390000", currencyCode: "IRR", currencyMinorUnitExponent: 0 },
          { productId: "00000000-0000-4000-8000-000000000006", storeSlug: "saboonak", storeName: "صابونک", name: "صابون دست‌ساز", description: "صابون دست‌ساز با رایحه ملایم", categoryCode: "beauty_personal_care", priceMinorUnits: "190000", currencyCode: "IRR", currencyMinorUnitExponent: 0 },
          { productId: "00000000-0000-4000-8000-000000000007", storeSlug: "khonehpaz", storeName: "خونه‌پز", name: "کوکی خونگی", description: "کوکی تازه و خونگی", categoryCode: "food_grocery", priceMinorUnits: "220000", currencyCode: "IRR", currencyMinorUnitExponent: 0 }
        ],
        total: 1, limit: 12, offset: 0, categories: ["handicrafts_art"]
      }) });
    });
    await page.route("**/api/public/marketplace/assistant", async route => {
      const request = route.request();
      buyerRequests.push({ method: request.method(), body: request.postDataJSON(), headers: request.headers() });
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
        reply: "یک شمع دست‌ساز از فروشگاه آتلیه پیدا کردم.",
        catalogueSearched: true,
        productsConsidered: 1,
        products: [{ productId, storeSlug: "atelier", storeName: "کارگاه آتلیه", name: "شمع دست‌ساز", description: "شمع معطر", categoryCode: "handicrafts_art", priceMinorUnits: "1200000", currencyCode: "IRR", currencyMinorUnitExponent: 0 }]
      }) });
    });
    await page.route("**/api/public/marketplace/stores/**/image", route => route.fulfill({ status: 404, body: "" }));
    await page.goto(origin + "/marketplace");
    await page.getByRole("heading", { name: "بازارچه دوست‌داشتنی رینوویکس" }).waitFor();
    assert.equal(await page.getByRole("link", { name: "علاقه‌مندی‌های من" }).isVisible(), true, "saved-items entry point must remain visible on mobile");
    await page.getByText("اینجا ویترین کسب‌وکارهای کوچک و خانگی کنار هم دیده می‌شن؛ هر فروشگاه با سلیقه و داستان خودش. با گشت‌وگذار توی این بازارچه، از سازنده‌ها و فروشنده‌های مستقل حمایت کن.", { exact: true }).waitFor();
    assert.equal(await page.locator("#buyer-assistant").isVisible(), false, "buyer assistant must remain hidden until V2");
    await page.getByRole("heading", { name: "شمع دست‌ساز" }).waitFor();
    assert.equal(await page.locator("#marketplace-products .product").count(), 6);
    assert.match(await page.locator(".market-art").evaluate(node => getComputedStyle(node).backgroundImage), /rinovyx-marketplace-hero\.svg/,
      "marketplace must render the original RINOVYX hero artwork");
    assert.match(await page.locator("#marketplace-products .product").first().locator(".photo").evaluate(node => getComputedStyle(node).backgroundImage), /rinovyx-product-jam\.svg/,
      "marketplace product cards must use the original category artwork");
    assert.match(await page.locator(".rina .face").evaluate(node => getComputedStyle(node).backgroundImage), /rinovyx-rina-avatar\.svg/,
      "RINA marketing assistant must use the official illustrated avatar");
    const visualAssetResponse = await page.request.get(`${origin}/assets/rinovyx-product-jam.svg`);
    assert.equal(visualAssetResponse.status(), 200, "original marketplace artwork must be served by the browser test host");
    assert.equal(await page.locator("#marketplace-products").evaluate(element => getComputedStyle(element).gridTemplateColumns.split(" ").length), 1,
      "mobile marketplace must keep one product per feed row");
    assert.equal(catalogueRequests.length, 1);
    const saveButton = page.locator("#marketplace-products .product").first().locator("button.save-product");
    await saveButton.click();
    await page.waitForFunction(() => document.querySelector("#marketplace-products button.save-product")?.textContent === "ذخیره شد ✓");
    assert.equal(saveRequests.length, 1);
    assert.equal(saveRequests[0].method, "POST");
    assert.equal(saveRequests[0].headers["x-infinyx-csrf"], "browser-test-csrf");
    assert.ok(saveRequests[0].url.endsWith("/" + productId));
    const followButton = page.locator("#marketplace-shops .shop").first().locator("button.save-seller");
    await followButton.click();
    await page.waitForFunction(() => document.querySelector("#marketplace-shops button.save-seller")?.textContent === "دنبال شد ✓");
    assert.equal(saveRequests.length, 2);
    assert.equal(saveRequests[1].method, "POST");
    assert.equal(saveRequests[1].headers["x-infinyx-csrf"], "browser-test-csrf");
    assert.ok(saveRequests[1].url.endsWith("/atelier"));

    assert.equal(await page.locator("#marketplace-products .product").first().locator("a.more").getAttribute("href"),
      "https://atelier.rinovyx.test/products/" + productId, "product discovery must use the configured marketplace domain");
    assert.equal(await page.locator("#marketplace-shops .shop .shop-link").first().getAttribute("href"),
      "https://atelier.rinovyx.test", "shop discovery must use the configured marketplace domain");
    assert.equal(await page.locator("#marketplace-shops .shop").count(), 6,
      "marketplace discovery must surface distinct sellers, not just the originating storefront");
    assert.equal(await page.locator("#marketplace-shops .shop .shop-link").nth(1).getAttribute("href"),
      "https://mazzehaye-khune.rinovyx.test", "buyers must be able to discover and visit a different seller");
    assert.equal(new URL(catalogueRequests[0].url).searchParams.get("limit"), "12");
    assert.equal(await page.locator("html").getAttribute("lang"), "fa");
    assert.equal(await page.locator("html").getAttribute("dir"), "rtl");
    assert.equal(buyerRequests.length, 0, "V1 must not send buyer-assistant requests");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      "marketplace must not overflow a narrow mobile viewport");
    assert.equal(await page.locator("#marketplace-products .product").count(), 6,
      "marketplace should show a varied bazaar catalogue");
    await page.evaluate(() => { document.documentElement.style.scrollBehavior = "auto"; window.scrollTo({ top: 0, left: 0, behavior: "auto" }); });
    await page.waitForFunction(() => window.scrollY === 0 && [...document.images].every(image => image.complete));
    assert.ok(await page.locator(".brand img").evaluate(image => image.naturalWidth > 0), "official RINOVYX logo should load in the marketplace header");
    await page.screenshot({ path: "artifacts/rinovyx-marketplace-mobile-top.png" });
    await page.locator("#discover").scrollIntoViewIfNeeded();
    await page.screenshot({ path: "artifacts/rinovyx-marketplace-mobile-products.png" });
    await page.setViewportSize({ width: 1440, height: 1000 });
    assert.equal(await page.locator("#marketplace-products").evaluate(element => getComputedStyle(element).gridTemplateColumns.split(" ").length), 1,
      "desktop marketplace must keep one product per feed row");
    assert.equal(await page.locator("#marketplace-products .product").first().evaluate(element => getComputedStyle(element).gridTemplateColumns.split(" ").length), 2,
      "desktop product cards must pair large product photography with full details");
    await page.evaluate(() => { document.documentElement.style.scrollBehavior = "auto"; window.scrollTo({ top: 0, left: 0, behavior: "auto" }); });
    await page.waitForFunction(() => window.scrollY === 0);
    await page.screenshot({ path: "artifacts/rinovyx-marketplace-desktop-top.png" });
    await page.locator("#discover").scrollIntoViewIfNeeded();
    await page.screenshot({ path: "artifacts/rinovyx-marketplace-desktop-products.png" });
    await context.close();
  }

  // Marketplace pagination: real Chromium verifies shop retention and deduplication across product pages.
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    const catalogueOffsets = [];
    const product = (storeSlug, index) => ({
      productId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      storeSlug, storeName: storeSlug.toUpperCase(), name: `محصول ${index}`,
      categoryCode: "handicrafts_art", priceMinorUnits: "1000",
      currencyCode: "EUR", currencyMinorUnitExponent: 2
    });
    await page.route(/\/api\/public\/marketplace\/config(?:\?.*)?$/, route => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ baseDomain: "rinovyx.test" }) }));
    await page.route("**/api/public/marketplace/catalogue**", async route => {
      const url = new URL(route.request().url());
      const offset = Number(url.searchParams.get("offset") ?? "0");
      catalogueOffsets.push(offset);
      const items = offset === 0
        ? Array.from({ length: 12 }, (_, index) => product(index < 6 ? "seller-a" : "seller-b", index + 1))
        : Array.from({ length: 12 }, (_, index) => product(index < 6 ? "seller-b" : "seller-c", index + 13));
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
        items, total: 24, limit: 12, offset, categories: ["handicrafts_art"]
      }) });
    });
    await page.route("**/api/public/marketplace/stores/**/image", route => route.fulfill({ status: 404, body: "" }));
    await page.goto(origin + "/marketplace");
    await page.locator("#marketplace-products .product").nth(11).waitFor();
    await page.locator("#marketplace-pagination").scrollIntoViewIfNeeded();
    await page.waitForFunction(() => document.querySelectorAll("#marketplace-products .product").length === 24);
    await page.waitForFunction(() => document.querySelectorAll("#marketplace-shops .shop").length === 3);
    assert.deepEqual(catalogueOffsets, [0, 12], "browser pagination must request the first and second product pages exactly once");
    assert.deepEqual(await page.locator("#marketplace-shops .shop .shop-link").evaluateAll(links => links.map(link => link.getAttribute("href"))), [
      "https://seller-a.rinovyx.test", "https://seller-b.rinovyx.test", "https://seller-c.rinovyx.test"
    ], "shops from the first page must remain visible and duplicate shops must not be repeated");
    await context.close();
  }

  // Seller assistant is read-only; Rina conversation produces a draft-only response.
  {
    const test = await newPage({ status: 200, body: { workspaces: [
      { tenantId: "tenant-rinovyx-e2e", name: "فروشگاه آزمایشی", role: "owner" }
    ] } });
    const { page } = test;
    const conversations = [];
    await page.route("**/api/marketing/agent/conversation**", async route => {
      const request = route.request();
      const body = request.postDataJSON();
      conversations.push({ url: request.url(), method: request.method(), body, headers: request.headers() });
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
        status: "completed",
        reply: body.assistantRole === "seller"
          ? "فقط پروفایل و کاتالوگ همین فروشگاه را می‌خوانم؛ برای تغییرات از پنل اقدام کن."
          : "پیشنهاد بازاریابی آماده شد؛ این متن فقط پیش‌نویس است و چیزی منتشر نشده."
      }) });
    });
    await page.goto(origin);
    await page.locator("#workspace-select").selectOption("tenant-rinovyx-e2e");
    await openSellerRoom(page, "room-account");
    await page.locator("#seller-profile-status").getByText("اطلاعات فروشگاهت آماده‌ست.").waitFor();
    assert.equal(await page.locator("#seller-assistant").count(), 0, "seller assistant must not be mounted until V2");
    await openSellerRoom(page, "room-growth");
    await page.locator("#rina-chat-input").fill("برای معرفی محصولم یک متن پیشنهاد بده");
    await page.locator("#rina-chat-form button[type=submit]").click();
    await page.getByText("پیشنهاد بازاریابی آماده شد؛ این متن فقط پیش‌نویس است و چیزی منتشر نشده.", { exact: true }).waitFor();
    assert.equal(conversations.length, 1);
    assert.equal(conversations[0].body.assistantRole, undefined);
    assert.ok(conversations.every(item => item.method === "POST" && item.headers["idempotency-key"]),
      "assistant conversations must use POST and an idempotency key");
    assert.ok(conversations.every(item => new URL(item.url).searchParams.get("tenantId") === "tenant-rinovyx-e2e"));
    await test.context.close();
  }

  // Buyer wallet: authenticated balance/history and one-time guest-order claim stay same-origin and CSRF-protected.
  {
    const test = await newPage({ status: 200, body: { workspaces: [] } });
    const { page } = test;
    const claimRequests = [];
    const quoteRequests = [];
    await page.route("**/api/buyer/wallet", route => route.fulfill({
      status: 200, contentType: "application/json",
      body: JSON.stringify({ wallet: {
        currencyCode: "IRR", currencyMinorUnitExponent: 0, status: "active",
        totalGrantedMinorUnits: "12345", totalRedeemedMinorUnits: "0",
        reservedMinorUnits: "0", availableMinorUnits: "12345",
        walletVersion: 1, createdAt: "2026-12-24T10:00:00.000Z"
      } })
    }));
    await page.route("**/api/buyer/wallet/entries**", route => route.fulfill({
      status: 200, contentType: "application/json",
      body: JSON.stringify({ entries: [{
        entryId: "wallet-entry-1", type: "credit_granted", amountMinorUnits: "12345",
        currencyCode: "IRR", sourceType: "platform_fee_refund",
        sourceReference: "wallet-credit-approval:test", createdAt: "2026-12-24T10:00:00.000Z"
      }] })
    }));
    await page.route("**/api/buyer/orders/*/fee-checkout-quote", async route => {
      quoteRequests.push({ method: route.request().method(), url: route.request().url() });
      await route.fulfill({
        status: 200, contentType: "application/json",
        body: JSON.stringify({ quote: {
          grossFeeMinorUnits: "70000",
          maxCreditApplicableMinorUnits: "12345",
          remainingFeeIfAppliedMinorUnits: "57655"
        } })
      });
    });
    await page.route("**/api/buyer/orders/*/claim", async route => {
      const request = route.request();
      claimRequests.push({ method: request.method(), body: request.postDataJSON(), headers: request.headers() });
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ kind: "claimed" }) });
    });
    await page.goto(origin + "/buyer/wallet");
    await page.getByRole("heading", { name: "کیف پول اعتباری" }).waitFor();
    await page.getByText("۱٬۲۳۴.۵", { exact: true }).waitFor();
    await page.getByText("اعتبار کارمزد افزوده شد", { exact: true }).waitFor();
    assert.match(await page.locator(".disclaimer").innerText(), /پول نقد یا سپرده بانکی نیست/u);
    await page.locator("#claim-order-id").fill("00000000-0000-4000-8000-000000000099");
    await page.locator("#claim-token").fill("ab".repeat(32));
    await page.locator("#claim-submit").click();
    await page.getByText("سفارش با موفقیت به حساب شما متصل شد.", { exact: true }).waitFor();
    await page.locator("#fee-quote-panel").waitFor({ state: "visible" });
    assert.match(await page.locator("#fee-quote-status").innerText(), /هنوز رزرو یا مصرف نشده/u);
    assert.match(await page.locator("#fee-quote-gross").innerText(), /تومان/u);
    assert.match(await page.locator("#fee-quote-credit").innerText(), /تومان/u);
    assert.match(await page.locator("#fee-quote-remaining").innerText(), /تومان/u);
    assert.equal(quoteRequests.length, 1);
    assert.equal(quoteRequests[0].method, "GET");
    assert.ok(quoteRequests[0].url.endsWith("/00000000-0000-4000-8000-000000000099/fee-checkout-quote"));

    assert.equal(await page.locator("#claim-token").inputValue(), "", "buyer bearer token must be cleared after use");
    assert.equal(claimRequests.length, 1);
    assert.equal(claimRequests[0].method, "POST");
    assert.equal(claimRequests[0].headers["x-infinyx-csrf"], "browser-test-csrf");
    assert.equal(claimRequests[0].body.deliveryConfirmationToken, "ab".repeat(32));
    assert.equal(await page.evaluate(() => localStorage.length), 0);
    assert.equal(await page.evaluate(() => sessionStorage.length), 0);
    await test.context.close();
  }

  // Buyer saved items: cross-seller references render safely and removal is authenticated and CSRF-protected.
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const productId = "00000000-0000-4000-8000-000000000099";
    const tenantId = "store_alpha";
    const mutations = [];
    const preferenceMutations = [];
    const savedSearchId = "00000000-0000-4000-8000-000000000088";
    let savedSearches = [];
    let preferences = { personalizationEnabled: false, interestCategories: [] };
    let listCalls = 0;
    await page.route("**/auth/session", route => route.fulfill({
      status: 200, contentType: "application/json",
      body: JSON.stringify({ authenticated: true, csrfToken: "browser-test-csrf" })
    }));
    await page.route(/\/api\/public\/marketplace\/config(?:\?.*)?$/, route => route.fulfill({
      status: 200, contentType: "application/json", body: JSON.stringify({ baseDomain: "rinovyx.test" })
    }));
    await page.route("**/api/buyer/saved-searches", async route => {
      if (route.request().method() === "GET") {
        await route.fulfill({
          status: 200, contentType: "application/json",
          body: JSON.stringify({ searches: savedSearches, limit: 50 })
        });
        return;
      }
      const body = route.request().postDataJSON();
      savedSearches = [{
        searchId: savedSearchId, query: body.query,
        categoryCode: body.categoryCode, createdAt: new Date().toISOString()
      }];
      mutations.push({ method: "POST", headers: route.request().headers(), body });
      await route.fulfill({
        status: 200, contentType: "application/json",
        body: JSON.stringify({ kind: "saved", searchId: savedSearchId })
      });
    });
    await page.route("**/api/buyer/saved-searches/*", async route => {
      mutations.push({ method: "DELETE", headers: route.request().headers() });
      savedSearches = [];
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ kind: "removed" }) });
    });
    await page.route("**/api/buyer/preferences", async route => {
      if (route.request().method() === "GET") {
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(preferences) });
        return;
      }
      preferences = route.request().postDataJSON();
      preferenceMutations.push({ method: "PUT", headers: route.request().headers(), body: preferences });
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(preferences) });
    });
    await page.route("**/api/buyer/saved-items", route => {
      listCalls++;
      return route.fulfill({
        status: 200, contentType: "application/json",
        body: JSON.stringify({
          products: listCalls === 1 ? [{
            productId, tenantId, name: "<img src=x onerror=alert(1)>",
            description: "محصول ذخیره‌شده", priceMinorUnits: "12345",
            currencyCode: "IRR", currencyMinorUnitExponent: 0,
            storeSlug: "atelier", storeName: "کارگاه آتلیه"
          }] : [],
          sellers: [{ tenantId, storeSlug: "atelier", storeName: "کارگاه آتلیه" }],
          limit: 50
        })
      });
    });
    await page.route("**/api/buyer/saved-items/products/*", async route => {
      mutations.push({ method: route.request().method(), headers: route.request().headers() });
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ kind: "removed" }) });
    });
    await page.goto(origin + "/buyer/saved-items");
    await page.getByRole("heading", { name: "علاقه‌مندی‌ها و جست‌وجوهای من 💜" }).waitFor();
    await page.getByText("<img src=x onerror=alert(1)>", { exact: true }).waitFor();
    assert.equal(await page.locator("#saved-products img").count(), 0, "saved product text must never be interpreted as HTML");
    assert.equal(await page.locator("#saved-products .open").getAttribute("href"),
      "https://atelier.rinovyx.test/products/" + productId);
    await page.getByRole("button", { name: "حذف از علاقه‌مندی‌ها" }).click();
    await page.getByText("هنوز محصولی ذخیره نکرده‌ای.", { exact: false }).waitFor();
    assert.equal(mutations.length, 1);
    assert.equal(mutations[0].method, "DELETE");
    assert.equal(mutations[0].headers["x-infinyx-csrf"], "browser-test-csrf");

    await page.locator("#saved-search-query").fill("کیف چرمی");
    await page.locator("#saved-search-category").selectOption("apparel_bags_shoes");
    await page.getByRole("button", { name: "ذخیره جست‌وجو" }).click();
    await page.locator("#saved-searches .search-row").waitFor();
    assert.equal(await page.locator("#saved-searches .search-row .open").getAttribute("href"),
      "/marketplace?q=" + encodeURIComponent("کیف چرمی") + "&category=apparel_bags_shoes");
    await page.locator("#saved-searches .remove").click();
    await page.getByText("هنوز جست‌وجویی ذخیره نکرده‌ای.", { exact: false }).waitFor();
    assert.ok(mutations.some(item => item.method === "POST" && item.headers["x-infinyx-csrf"] === "browser-test-csrf"));
    assert.ok(mutations.some(item => item.method === "DELETE" && item.headers["x-infinyx-csrf"] === "browser-test-csrf"));

    await page.locator("#personalization-enabled").check();
    await page.locator('input[name="interestCategories"][value="books_stationery"]').check();
    await page.getByRole("button", { name: "ذخیره ترجیحات" }).click();
    await page.getByText("ترجیحات پیشنهادها ذخیره شد.", { exact: true }).waitFor();
    assert.deepEqual(preferences, {
      personalizationEnabled: true,
      interestCategories: ["books_stationery"]
    });
    assert.equal(preferenceMutations.length, 1);
    assert.equal(preferenceMutations[0].method, "PUT");
    assert.equal(preferenceMutations[0].headers["x-infinyx-csrf"], "browser-test-csrf");
    await context.close();
  }

  console.log("RINOVYX browser E2E passed: marketplace catalogue, buyer saved products and sellers, saved searches and explicit buyer preferences, saved-items page, buyer wallet and secure order claim, public storefront profile editing, Rina-only marketing conversation, companion chat, CSRF, safe text rendering, mobile layout, seller workspace, buyer-deposit checkout disclosures, platform finance controls, MFA step-up, permission-denied and responsive RTL states.");
} finally {
  await browser.close();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}
