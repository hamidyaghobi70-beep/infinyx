import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE_PATH ?? "playwright";
const { chromium } = require(playwrightModule);

const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
const financeHtml = await readFile(new URL("../public/platform-finance.html", import.meta.url), "utf8");
const sellerPanelCss = await readFile(new URL("../public/rinovyx-seller-panel.css", import.meta.url), "utf8");
const sellerNavigationJs = await readFile(new URL("../public/rinovyx-seller-navigation.js", import.meta.url), "utf8");
const server = createServer((request, response) => {
  const pathname = new URL(request.url ?? "/", "http://localhost").pathname;
  if (pathname === "/rinovyx-seller-panel.css") {
    response.writeHead(200, { "content-type": "text/css; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
    response.end(sellerPanelCss);
    return;
  }
  if (pathname === "/rinovyx-seller-navigation.js") {
    response.writeHead(200, { "content-type": "application/javascript; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
    response.end(sellerNavigationJs);
    return;
  }
  const content = pathname === "/platform/finance" ? financeHtml : html;
  response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  response.end(content);
});
await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(0, "127.0.0.1", resolve);
});
const address = server.address();
if (!address || typeof address === "string") throw new Error("Browser test server did not bind.");
const origin = `http://127.0.0.1:${address.port}`;
const browser = await chromium.launch({ headless: true });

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
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    ...contextOptions
  });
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
  const apiState = {
    csrfToken: "browser-test-csrf",
    sessionRequests: 0,
    rejectNextStoreWriteAsUnauthenticated: false,
    holdNextProfilePatch: false,
    profilePatchStarted,
    releaseProfilePatch: () => releaseProfilePatch(),
    products: [], inventoryUpdates: [], customers: [], followUps: [], orders: [], mutationHeaders: [],
    salesSuggestionHeaders: [], salesSuggestions: [], commissionSubmissions: [], onboardingRequests: [],
    storeProfile: { name: "فروشگاه آزمایشی", businessDescription: "توضیح آزمایشی", publicBusinessEmail: "hello@example.com", publicBusinessPhone: "+491234567", websiteUrl: "https://example.com", timezone: "Asia/Tehran", currencyCode: "USD" },
    storeProfileUpdates: [],
    members: [
      { role: "admin", status: "active" },
      { role: "editor", status: "active" }
    ],
    financeQueue: [
      { paymentSubmissionId: "10000000-0000-4000-8000-000000000101", tenantId: "tenant-finance-a", statementId: "statement-a", amountMinorUnits: "125000", currencyCode: "IRR", paymentReference: "BANK-REF-1", evidenceNote: "رسید آزمایشی اول", submittedByUserId: "seller-a", submittedAt: "2026-12-08T08:00:00.000Z", state: "submitted" },
      { paymentSubmissionId: "10000000-0000-4000-8000-000000000102", tenantId: "tenant-finance-b", statementId: "statement-b", amountMinorUnits: "7800", currencyCode: "IRR", paymentReference: null, evidenceNote: "رسید آزمایشی دوم", submittedByUserId: "seller-b", submittedAt: "2026-12-08T08:30:00.000Z", state: "submitted" }
    ],
    financeDetails: {}, financeMutations: [], financeMfaRequired: false, financeAccessDenied: false, financeCapabilities: { canVerify: true, canReject: true }
  };
  for (const item of apiState.financeQueue) apiState.financeDetails[item.paymentSubmissionId] = { ...item };
  await page.route("**/auth/session", async route => {
    apiState.sessionRequests++;
    await route.fulfill({ status: 200, contentType: "application/json",
      body: JSON.stringify({ authenticated: true, csrfToken: apiState.csrfToken }) });
  });
  await page.route("**/api/platform/finance/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const suffix = path.replace("/api/platform/finance", "");
    if (apiState.financeAccessDenied) {
      await route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "platform_resource_not_found" }) });
      return;
    }
    if (request.method() === "GET" && suffix === "/capabilities") {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(apiState.financeCapabilities) });
      return;
    }
    if (request.method() === "GET" && suffix === "/payment-submissions") {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ submissions: apiState.financeQueue }) });
      return;
    }
    const detailMatch = suffix.match(/^\/payment-submissions\/([0-9a-f-]+)$/u);
    if (request.method() === "GET" && detailMatch) {
      const detail = apiState.financeDetails[detailMatch[1]];
      await route.fulfill({ status: detail ? 200 : 404, contentType: "application/json", body: JSON.stringify(detail ? { submission: detail } : { error: "payment_submission_not_found" }) });
      return;
    }
    const mutationMatch = suffix.match(/^\/payment-submissions\/([0-9a-f-]+)\/(verify|reject)$/u);
    if (request.method() === "POST" && mutationMatch) {
      const csrf = request.headers()["x-infinyx-csrf"] ?? "";
      const body = request.postDataJSON();
      apiState.financeMutations.push({ path: suffix, body, csrf });
      if (csrf !== "browser-test-csrf") {
        await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "csrf_rejected" }) });
        return;
      }
      if (apiState.financeMfaRequired) {
        await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "mfa_step_up_required", stepUpPath: "/auth/login?step_up=platform-finance" }) });
        return;
      }
      const detail = apiState.financeDetails[mutationMatch[1]];
      if (!detail || detail.state !== "submitted") {
        await route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "payment_submission_not_verifiable" }) });
        return;
      }
      if (mutationMatch[2] === "verify") {
        detail.state = "verified";
        apiState.financeQueue = apiState.financeQueue.filter(item => item.paymentSubmissionId !== mutationMatch[1]);
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ verified: true, idempotent: false, statementId: detail.statementId }) });
      } else {
        detail.state = "rejected"; detail.rejectionReason = body.reason;
        apiState.financeQueue = apiState.financeQueue.filter(item => item.paymentSubmissionId !== mutationMatch[1]);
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
      statements: [{
        statement_id: "statement-test-1", settlement_date: "2026-12-07", currency_code: "IRR",
        currency_minor_unit_exponent: 0, gross_commission_minor_units: "125000",
        amount_due_minor_units: "125000", payable_amount_minor_units: "125000",
        has_pending_payment_submission: false, state: "closed"
      }]
    }) });
  });
  await page.route("**/api/store/**", async route => {
    const request = route.request();
    const method = request.method();
    const path = new URL(request.url()).pathname;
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
    if (status === 200 && path === "/api/store/profile") {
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
        const product = {
          productId: "product-" + (apiState.products.length + 1), ...body,
          currencyCode: "USD", archivedAt: null,
          availabilityStatus: body.stockQuantity === 0 ? "out_of_stock" : "active",
          stockTrackingEnabled: body.stockQuantity !== null
        };
        apiState.products.push(product); status = 201; payload = { productId: product.productId };
      } else { status = 405; }
    } else if (status === 200 && path.startsWith("/api/store/products/") && path.endsWith("/inventory") && method === "PATCH") {
      const productId = path.split("/")[4];
      const product = apiState.products.find(item => item.productId === productId);
      if (!product) { status = 404; payload = { error: "product_not_found" }; }
      else {
        const body = request.postDataJSON();
        Object.assign(product, body, { stockTrackingEnabled: body.stockQuantity !== null });
        apiState.inventoryUpdates.push({ productId, body, csrf: request.headers()["x-infinyx-csrf"] ?? "" });
        payload = { inventory: { stockQuantity: product.stockQuantity, availabilityStatus: product.availabilityStatus, stockTrackingEnabled: product.stockTrackingEnabled } };
      }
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
        const next = { not_started: "preparing", preparing: "dispatched", dispatched: "completed" }[item.fulfillmentStatus || "not_started"];
        if (!next) { status = 409; payload = { error: "fulfillment_transition_not_allowed" }; }
        else {
          item.fulfillmentStatus = next;
          if (next === "completed") item.status = "fulfilled";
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
  await page.route("**/api/workspaces", async route => {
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

try {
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
    await page.locator("#notice-title").getByText("اطلاعات فروشگاه بارگذاری شد", { exact: true }).waitFor();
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
    await page.locator("#commission-statement-list").getByText("در انتظار تسویه").waitFor();
    assert.match(await page.locator("#commission-statement-list").textContent(), /125000 IRR/u);
    await page.locator("#commission-statement-list").getByRole("button", { name: "ثبت درخواست بررسی واریز" }).click();
    await page.locator("#commission-payment-form-container").getByText(/مبلغ دقیق قابل پرداخت/u).waitFor();
    await page.locator("#commission-payment-form [name=paymentReference]").fill("BANK-REF-TEST");
    await page.locator("#commission-payment-form [name=evidenceNote]").fill("واریز از حساب فروشگاه");
    await page.locator("#commission-payment-form button[type=submit]").click();
    await page.getByText("درخواست ثبت شد و در انتظار بررسی مسئول مالی مستقل است. ثبت درخواست به معنی تأیید واریز نیست.").waitFor();
    assert.equal(test.apiState.commissionSubmissions.length, 1);
    assert.equal(test.apiState.commissionSubmissions[0].body.amountMinorUnits, "125000");
    assert.equal(test.apiState.commissionSubmissions[0].body.currencyCode, "IRR");
    assert.equal(test.apiState.commissionSubmissions[0].body.paymentReference, "BANK-REF-TEST");
    assert.equal(test.apiState.commissionSubmissions[0].body.evidenceNote, "واریز از حساب فروشگاه");
    assert.ok(test.apiState.commissionSubmissions[0].body.idempotencyKey);

    // Dashboard loading and the permission-derived button state are asynchronous.
    await page.waitForFunction(() => {
      const button = document.querySelector("#product-submit");
      return button instanceof HTMLButtonElement && !button.disabled;
    });
    // Required-field and malformed-email validation must stop browser submissions before any API write.
    const invalidProductForm = page.locator("#product-form");
    const invalidCustomerForm = page.locator("#customer-form");
    const invalidFollowUpForm = page.locator("#followup-form");
    const invalidOrderForm = page.locator("#order-form");
    const invalidSalesForm = page.locator("#sales-assistant-form");
    assert.equal(await invalidProductForm.evaluate(form => form.checkValidity()), false);
    assert.equal(await invalidCustomerForm.evaluate(form => form.checkValidity()), false);
    assert.equal(await invalidFollowUpForm.evaluate(form => form.checkValidity()), false);
    assert.equal(await invalidOrderForm.evaluate(form => form.checkValidity()), false);
    assert.equal(await invalidSalesForm.evaluate(form => form.checkValidity()), false);
    await invalidProductForm.evaluate(form => form.requestSubmit());
    await invalidCustomerForm.locator("[name=name]").fill("مشتری نامعتبر");
    await invalidCustomerForm.locator("[name=email]").fill("not-an-email");
    await invalidCustomerForm.evaluate(form => form.requestSubmit());
    await invalidFollowUpForm.evaluate(form => form.requestSubmit());
    await invalidOrderForm.evaluate(form => form.requestSubmit());
    await invalidSalesForm.evaluate(form => form.requestSubmit());
    assert.equal(test.apiState.products.length, 0, "invalid product form must not create a product");
    assert.equal(test.apiState.customers.length, 0, "invalid customer email must not create a customer");
    assert.equal(test.apiState.followUps.length, 0, "invalid follow-up form must not create a reminder");
    assert.equal(test.apiState.orders.length, 0, "invalid order form must not create an order");
    assert.equal(test.apiState.salesSuggestions.length, 0, "invalid sales-assistant form must not request a suggestion");

    // The seller workflow uses authenticated API calls and CSRF for every write.
    const optionalProductFields=page.locator("#product-form .seller-product-optional-fields");
    assert.equal(await optionalProductFields.getAttribute("open"), null, "optional product fields must be collapsed on first view");
    await optionalProductFields.locator("summary").click();
    await page.locator("#product-form [name=name]").fill("محصول آزمایشی");
    await page.locator("#product-form [name=sku]").fill("SKU-TEST");
    await page.locator("#product-form [name=price]").fill("19.95");
    await page.locator("#product-form [name=categoryCode]").selectOption("apparel");
    await page.locator("#product-form button[type=submit]").click();
    await page.getByText("با موفقیت ثبت شد.").first().waitFor();
    await page.locator("#product-list").getByText("محصول آزمایشی").waitFor();
    assert.equal(test.apiState.products.length, 1);
    const productCard=page.locator("#product-list .seller-product-card").first();
    assert.equal(await productCard.locator(".seller-product-edit").getAttribute("open"), null, "product edit controls must be collapsed by default");
    assert.equal(await productCard.locator(".seller-product-manage").getAttribute("open"), null, "inventory controls must be collapsed by default");
    await productCard.locator(".seller-product-manage summary").click();
    await productCard.getByRole("spinbutton", { name: "موجودی محصول آزمایشی" }).fill("7");
    await productCard.getByRole("button", { name: "ذخیره موجودی" }).click();
    await page.getByText("موجودی و وضعیت محصول ذخیره شد.", { exact: true }).waitFor();
    assert.equal(test.apiState.inventoryUpdates.length, 1);
    assert.equal(test.apiState.inventoryUpdates[0].productId, test.apiState.products[0].productId);
    assert.equal(test.apiState.inventoryUpdates[0].body.stockQuantity, 7);
    assert.equal(test.apiState.inventoryUpdates[0].body.availabilityStatus, "active");
    assert.equal(test.apiState.inventoryUpdates[0].csrf, "browser-test-csrf");
    assert.equal(test.apiState.products[0].stockQuantity, 7);
    await page.setViewportSize({width:375,height:812});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth), "seller product cards must not create horizontal overflow on mobile");
    await page.setViewportSize({width:1280,height:900});

    await page.locator("#sales-assistant-form [name=productId]").selectOption(test.apiState.products[0].productId);
    await page.locator("#sales-assistant-form [name=customerMessage]").fill("سلام، درباره محصول توضیح می‌خواهم.");
    await page.locator("#sales-assistant-form [name=tone]").selectOption("friendly");
    await page.locator("#sales-assistant-form button[type=submit]").click();
    await page.getByText("پیش‌نویس آماده شد؛ بررسی و تأیید فروشنده الزامی است. هیچ پیامی ارسال نشده است.").waitFor();
    await page.locator("#sales-reply-output").getByText("سلام، درباره محصول آزمایشی خوشحالیم راهنمایی‌تان کنیم.").waitFor();
    assert.equal(test.apiState.salesSuggestions.length, 1);
    assert.equal(test.apiState.salesSuggestions[0].productId, test.apiState.products[0].productId);
    assert.deepEqual(test.apiState.salesSuggestionHeaders, ["browser-test-csrf"]);

    await page.locator("#customer-form [name=email]").fill("");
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

    await page.locator("#order-form [name=customerId]").selectOption(test.apiState.customers[0].customerId);
    await page.locator("#order-form [name=productId]").selectOption(test.apiState.products[0].productId);
    await page.locator("#order-form [name=quantity]").fill("2");
    await page.locator("#order-form button[type=submit]").click();
    await page.locator("#order-list").getByText("پیش‌نویس").waitFor();
    await page.locator("#order-list").getByRole("button", { name: "تأیید سفارش" }).click();
    await page.locator("#order-list").getByText("تأییدشده").waitFor();
    assert.equal(test.apiState.orders[0].status, "confirmed");
    assert.equal(test.apiState.mutationHeaders.length, 6);
    assert.ok(test.apiState.mutationHeaders.every(value => value === "browser-test-csrf"));
    const localizedDate = await page.locator("#recent-orders tr td").nth(3).textContent();
    assert.ok(localizedDate && localizedDate !== "—", "order timestamps must render in the Store timezone");
    await page.locator("#workspace-select").focus();
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement?.id), "retry-load", "keyboard tab order must reach retry control after workspace selector");
    assert.equal(await page.locator("html").getAttribute("dir"), "rtl");
    assert.equal(await page.locator("html").getAttribute("lang"), "fa");
    assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0]);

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
    assert.equal(test.apiState.mutationHeaders.length, 7);
    assert.ok(test.apiState.mutationHeaders.every(value => value === "browser-test-csrf"));


    // A failed workspace switch clears the previous Store's sensitive dashboard values.
    test.setDashboardFailure("tenant-a");
    await page.locator("#workspace-select").selectOption("tenant-a");
    await page.getByText("دریافت داشبورد انجام نشد").waitFor();
    assert.equal(await page.locator("#metric-customers").textContent(), "—");
    assert.doesNotMatch(await page.locator("#upcoming-followups").textContent(), /مشتری فروشگاه ب/u);
    assert.equal(await page.locator("#recent-orders").locator("tr").count(), 1);

    // Retry reloads the workspace list; the selected Store must be chosen again.
    test.setDashboardFailure(null);
    await page.locator("#retry-load").click();
    await page.getByText("یک فروشگاه را انتخاب کنید").waitFor();
    await page.locator("#workspace-select").selectOption("tenant-a");
    await page.locator("#notice-title").getByText("اطلاعات فروشگاه بارگذاری شد", { exact: true }).waitFor();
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
    await test.page.locator("#notice-title").getByText("اطلاعات فروشگاه بارگذاری شد", { exact: true }).waitFor();
    assert.equal(await test.page.locator("#workspace-select").inputValue(), "tenant-a");
    assert.equal(await test.page.locator("#seller-quickstart").isHidden(), true);
    assert.equal(await test.page.locator("#storefront-form [name=slug]").inputValue(), "frushgah-yekta");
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
    await page.locator("#notice-title").getByText("اطلاعات فروشگاه بارگذاری شد", { exact: true }).waitFor();
    await page.locator("#product-list").getByText("محصول آزمایشی").waitFor();

    const productManagement=page.locator("#product-list .seller-product-manage").first();
    assert.equal(await productManagement.getAttribute("open"), null, "product management controls must be collapsed by default");
    await productManagement.locator("summary").click();
    await page.waitForFunction(() => document.querySelector("#product-list .seller-product-manage")?.open === true);
    const archiveButton=productManagement.locator("button").filter({hasText:"بایگانی"});
    assert.equal(await archiveButton.count(), 1, "archive action must be present inside the opened product-management disclosure");
    await archiveButton.waitFor({ state: "visible" });
    await archiveButton.click();
    await page.locator("#product-list").getByText("محصولی ثبت نشده است").waitFor();
    assert.equal(apiState.products.length, 0);

    await page.locator("#customer-list").getByRole("button", { name: "تبدیل به مشتری" }).click();
    await page.locator("#customer-list").getByText("سرنخ آزمایشی").waitFor();
    assert.equal(apiState.customers[0].recordType, "customer");
    await page.locator("#customer-list").getByRole("button", { name: "بایگانی" }).click();
    await page.locator("#customer-list").getByText("فرصت خرید و فروش یا مشتری ثبت نشده است").waitFor();
    assert.equal(apiState.customers.length, 0);

    await page.locator("#followup-list").getByRole("button", { name: "انجام شد" }).first().click();
    await page.locator("#followup-list").getByText("پیگیری تکمیل").waitFor({ state: "detached" });
    await page.locator("#followup-list").getByText("پیگیری لغو").waitFor();
    assert.equal(apiState.followUps[0].status, "completed");
    await page.locator("#followup-list").getByRole("button", { name: "لغو پیگیری" }).first().click();
    await page.getByText("پیگیری بازی وجود ندارد").waitFor();
    assert.equal(apiState.followUps[1].status, "cancelled");

    await page.locator("#order-list").getByRole("button", { name: "تأیید سفارش" }).first().click();
    await page.locator("#order-list").getByRole("button", { name: "شروع آماده‌سازی" }).waitFor();
    assert.equal(apiState.orders[0].status, "confirmed");
    await page.locator("#order-list").getByRole("button", { name: "شروع آماده‌سازی" }).click();
    await page.locator("#order-list").getByRole("button", { name: "ثبت ارسال" }).waitFor();
    assert.equal(apiState.orders[0].fulfillmentStatus, "preparing");
    await page.locator("#order-list").getByRole("button", { name: "ثبت ارسال" }).click();
    await page.locator("#order-list").getByRole("button", { name: "تکمیل سفارش" }).waitFor();
    assert.equal(apiState.orders[0].fulfillmentStatus, "dispatched");
    await page.locator("#order-list").getByRole("button", { name: "تکمیل سفارش" }).click();
    await page.locator("#order-list").getByText("تحویل تکمیل شده").waitFor();
    await page.locator("#order-list").getByText("تکمیل‌شده").waitFor();
    assert.equal(apiState.orders[0].status, "fulfilled");
    assert.equal(apiState.orders[0].fulfillmentStatus, "completed");
    await page.locator("#order-list").getByRole("button", { name: "لغو سفارش" }).first().click();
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
    await test.page.locator("#notice-title").getByText("اطلاعات فروشگاه بارگذاری شد", { exact: true }).waitFor();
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
    await page.locator("#notice-title").getByText("اطلاعات فروشگاه بارگذاری شد", { exact: true }).waitFor();
    await page.locator("#product-list").getByText("محصول آزمایشی").waitFor();

    const productManagement=page.locator("#product-list .seller-product-manage").first();
    assert.equal(await productManagement.getAttribute("open"), null, "product management controls must be collapsed before use");
    await productManagement.locator("summary").click();
    await page.waitForFunction(() => document.querySelector("#product-list .seller-product-manage")?.open === true);
    const archiveButton=productManagement.locator("button").filter({hasText:"بایگانی"});
    await archiveButton.waitFor({state:"visible"});
    await archiveButton.click();
    await page.getByText("محصولی ثبت نشده است").waitFor();
    assert.equal(apiState.products.length, 0);

    await page.locator("#customer-list").getByRole("button", { name: "تبدیل به مشتری" }).click();
    await page.locator("#customer-list").getByText("سرنخ آزمایشی").waitFor();
    assert.equal(apiState.customers[0].recordType, "customer");
    await page.locator("#customer-list").getByRole("button", { name: "بایگانی" }).click();
    await page.getByText("فرصت خرید و فروش یا مشتری ثبت نشده است").waitFor();
    assert.equal(apiState.customers.length, 0);

    await page.locator("#followup-list").getByRole("button", { name: "انجام شد" }).first().click();
    await page.locator("#followup-list").getByText("پیگیری تکمیل").waitFor({ state: "detached" });
    await page.locator("#followup-list").getByText("پیگیری لغو").waitFor();
    assert.equal(apiState.followUps[0].status, "completed");
    await page.locator("#followup-list").getByRole("button", { name: "لغو پیگیری" }).first().click();
    await page.getByText("پیگیری بازی وجود ندارد").waitFor();
    assert.equal(apiState.followUps[1].status, "cancelled");

    await page.locator("#order-list").getByRole("button", { name: "تأیید سفارش" }).first().click();
    await page.locator("#order-list").getByRole("button", { name: "شروع آماده‌سازی" }).waitFor();
    assert.equal(apiState.orders[0].status, "confirmed");
    await page.locator("#order-list").getByRole("button", { name: "شروع آماده‌سازی" }).click();
    await page.locator("#order-list").getByRole("button", { name: "ثبت ارسال" }).waitFor();
    assert.equal(apiState.orders[0].fulfillmentStatus, "preparing");
    await page.locator("#order-list").getByRole("button", { name: "ثبت ارسال" }).click();
    await page.locator("#order-list").getByRole("button", { name: "تکمیل سفارش" }).waitFor();
    assert.equal(apiState.orders[0].fulfillmentStatus, "dispatched");
    await page.locator("#order-list").getByRole("button", { name: "تکمیل سفارش" }).click();
    await page.locator("#order-list").getByText("تحویل تکمیل شده").waitFor();
    await page.locator("#order-list").getByText("تکمیل‌شده").waitFor();
    assert.equal(apiState.orders[0].fulfillmentStatus, "completed");
    assert.equal(apiState.orders[0].status, "fulfilled");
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
    await test.page.locator("#workspace-create-form [name=currencyCode]").fill("IRR");
    assert.equal(await test.page.locator("#workspace-create-form [name=timezone]").isHidden(), true);
    const browserTimezone = await test.page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
    await test.page.locator("#workspace-create-form button[type=submit]").click();
    await test.page.locator("#notice-title").getByText("اطلاعات فروشگاه بارگذاری شد", { exact: true }).waitFor();
    assert.equal(await test.page.locator("#workspace-select").inputValue(), "tenant-created");
    assert.equal(await test.page.locator("#workspace-onboarding").isHidden(), true);
    assert.equal(await test.page.locator("#storefront-form [name=slug]").inputValue(), "frushgah-tazh");
    assert.equal(await test.page.locator("#product-form [name=price]").getAttribute("inputmode"), "decimal");
    assert.equal(await test.page.locator("#product-form [name=price]").getAttribute("aria-describedby"), "product-price-help");
    assert.match(await test.page.locator("#product-price-help").innerText(), /واحد پول همین فروشگاه/u);
    assert.equal(await test.page.locator("#product-form [name=name]").evaluate(node => node === document.activeElement), true,
      "after store creation, the seller must land directly on the first-product name field");
    await test.page.locator("#product-status").getByText("فروشگاه آماده است؛ اولین محصولت را از همین‌جا اضافه کن.", { exact: true }).waitFor();
    assert.deepEqual(test.apiState.onboardingRequests, [{
      body: { name: "فروشگاه تازه", timezone: browserTimezone, currencyCode: "IRR" },
      csrf: "browser-test-csrf"
    }]);
    await test.context.close();
  }

  // Finance staff use a dedicated page; it is never linked or embedded in the seller workspace.
  {
    const seller = await newPage({ status: 200, body: { workspaces: [{ tenantId: "tenant-seller", name: "فروشگاه فروشنده", role: "owner" }] } });
    await seller.page.goto(origin);
    await seller.page.locator("#notice-title").getByText("اطلاعات فروشگاه بارگذاری شد", { exact: true }).waitFor();
    assert.equal(await seller.page.locator('a[href="/platform/finance"]').count(), 0);
    assert.equal(await seller.page.locator("#platform-finance").count(), 0);
    await seller.context.close();

    const test = await newPage({ status: 200, body: { workspaces: [] } });
    const { page, apiState } = test;
    await page.goto(origin + "/platform/finance");
    await page.getByText("صف درخواست‌های در انتظار بررسی").waitFor();
    await page.getByText("125000 IRR").waitFor();
    await page.locator("#queue").getByRole("button").first().click();
    await page.getByText("رسید آزمایشی اول").waitFor();
    page.once("dialog", dialog => dialog.accept());
    await page.getByRole("button", { name: "تأیید و ثبت در دفتر مالی" }).click();
    await page.getByText("1 درخواست در صف بررسی است.").waitFor();
    await page.locator("#queue").getByRole("button").first().click();
    await page.getByRole("button", { name: "رد درخواست" }).click();
    await page.locator("#rejection-reason").fill("رسید بانکی با مبلغ صورتحساب تطبیق ندارد");
    page.once("dialog", dialog => dialog.accept());
    await page.getByRole("button", { name: "ثبت رد درخواست" }).click();
    await page.getByText("0 درخواست در صف بررسی است.").waitFor();
    assert.deepEqual(apiState.financeMutations.map(item => item.path.split("/").at(-1)), ["verify", "reject"]);
    assert.equal(apiState.financeMutations[0].csrf, "browser-test-csrf");
    assert.equal(apiState.financeMutations[1].csrf, "browser-test-csrf");
    assert.deepEqual(apiState.financeMutations[0].body, {});
    assert.equal(apiState.financeMutations[1].body.reason, "رسید بانکی با مبلغ صورتحساب تطبیق ندارد");
    await test.context.close();
  }

  // Read-only platform finance roles see the queue but never receive action controls.
  {
    const test = await newPage({ status: 200, body: { workspaces: [] } });
    test.apiState.financeCapabilities = { canVerify: false, canReject: false };
    await test.page.goto(origin + "/platform/finance");
    await test.page.locator("#queue").getByRole("button").first().click();
    await test.page.getByText("این حساب فقط مجوز مشاهده دارد").waitFor();
    assert.equal(await test.page.getByRole("button", { name: "تأیید و ثبت در دفتر مالی" }).count(), 0);
    assert.equal(await test.page.getByRole("button", { name: "رد درخواست" }).count(), 0);
    await test.context.close();
  }

  // The finance API's step-up response sends the operator through fresh MFA before a mutation can proceed.
  {
    const test = await newPage({ status: 200, body: { workspaces: [] } });
    test.apiState.financeMfaRequired = true;
    await test.page.goto(origin + "/platform/finance");
    await test.page.getByText("125000 IRR").waitFor();
    await test.page.locator("#queue").getByRole("button").first().click();
    await test.page.getByRole("button", { name: "تأیید و ثبت در دفتر مالی" }).waitFor();
    test.page.once("dialog", dialog => dialog.accept());
    await test.page.getByRole("button", { name: "تأیید و ثبت در دفتر مالی" }).click();
    await test.page.waitForURL("**/auth/login?step_up=platform-finance");
    assert.equal(test.apiState.financeMutations.length, 1);
    await test.context.close();
  }

  // Platform staff without finance-read permission fail closed and receive no queue data.
  {
    const test = await newPage({ status: 200, body: { workspaces: [] } });
    test.apiState.financeAccessDenied = true;
    await test.page.goto(origin + "/platform/finance");
    await test.page.getByText("دسترسی به پنل مالی برای این حساب مجاز نیست.").waitFor();
    assert.equal(await test.page.locator("#queue .item").count(), 0);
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
    await page.locator("#notice-title").getByText("اطلاعات فروشگاه بارگذاری شد", { exact: true }).waitFor();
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
    const { page } = test;
    await page.goto(origin);
    await page.locator("#notice-title").getByText("اطلاعات فروشگاه بارگذاری شد", { exact: true }).waitFor();
    await page.locator(".seller-nav-group").first().waitFor();
    assert.equal(await page.locator(".seller-nav-group").count(), 5);
    await page.locator("#seller-account-settings").waitFor();
    assert.equal(await page.locator("#seller-profile-form").count(), 1);
    assert.equal(await page.locator("#seller-members-list").count(), 1);
    assert.ok(await page.getByRole("navigation", { name: "مسیرهای پنل فروشندگان" }).getByRole("link", { name: /محصولات/ }).count());
    assert.ok(await page.getByRole("navigation", { name: "مسیرهای پنل فروشندگان" }).getByRole("link", { name: /تنظیمات حساب/ }).count());
    await page.getByRole("navigation", { name: "مسیرهای پنل فروشندگان" }).getByRole("link", { name: /محصولات/ }).click();
    await page.waitForURL("**/#product-workflow");
    assert.equal(await page.getByRole("navigation", { name: "مسیرهای پنل فروشندگان" }).locator('a[href="#product-workflow"]').getAttribute("aria-current"), "location");
    await page.setViewportSize({ width: 375, height: 812 });
    const menu = page.locator(".seller-mobile-menu");
    await menu.waitFor({ state: "visible" });
    await menu.click();
    assert.equal(await menu.getAttribute("aria-expanded"), "true");
    await page.locator("#seller-primary-nav.is-open").waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await menu.getAttribute("aria-expanded"), "false",
      "Escape must close the mobile seller navigation");
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains("seller-mobile-menu")), true,
      "closing the mobile seller navigation must restore focus to its toggle");
    await menu.click();
    assert.equal(await menu.getAttribute("aria-expanded"), "true");
    await page.getByRole("navigation", { name: "مسیرهای پنل فروشندگان" }).getByRole("link", { name: /سفارش‌ها/ }).click();
    assert.equal(await page.locator("#seller-primary-nav").evaluate(node => node.classList.contains("is-open")), false);
    assert.equal(await page.locator('#seller-primary-nav a[href="#order-workflow"]').getAttribute("aria-current"), "location");
    await test.context.close();
  }

  // Seller account settings are tenant-scoped and use CSRF-protected mutations.
  {
    const test = await newPage({ status: 200, body: { workspaces: [
      { tenantId: "tenant-settings", name: "فروشگاه تنظیمات", role: "admin",
        capabilities: { canManageStoreSettings: true, canReadMembers: true, canManageMembers: true } }
    ] } });
    const { page, apiState } = test;
    await page.goto(origin);
    await page.locator("#notice-title").getByText("اطلاعات فروشگاه بارگذاری شد", { exact: true }).waitFor();
    await page.locator("#seller-profile-form [name=name]").waitFor();
    assert.equal(await page.locator("#seller-profile-form [name=name]").inputValue(), "فروشگاه آزمایشی");
    assert.equal(await page.locator("#seller-profile-form [name=currencyCode]").inputValue(), "USD");
    await page.locator("#seller-profile-form [name=name]").fill("فروشگاه به‌روزشده");
    await page.locator("#seller-profile-form [name=businessDescription]").fill("معرفی جدید");
    await page.locator("#seller-profile-form button[type=submit]").click();
    await page.getByText("اطلاعات فروشگاه با موفقیت ذخیره شد.").waitFor();
    assert.equal(apiState.storeProfileUpdates.length, 1);
    assert.equal(apiState.storeProfileUpdates[0].name, "فروشگاه به‌روزشده");
    assert.equal(apiState.storeProfileUpdates[0].businessDescription, "معرفی جدید");
    assert.equal(await page.locator("#seller-members-list").getByText(/ویرایشگر.*فعال/u).count(), 1);
    const memberListText = await page.locator("#seller-members-list").textContent();
    assert.doesNotMatch(memberListText, /شناسه عضو|نسل عضویت|bbbbbbbb|10000000-0000-4000-8000-000000000101/u);
    assert.equal(await page.locator("#seller-members-list .seller-member-row").first().getByRole("button").count(), 0);
    assert.equal(await page.locator("#seller-members-list .seller-member-row").nth(1).getByRole("button").count(), 0,
      "member lifecycle actions must remain hidden until every member has a verified seller-facing identity");
    assert.match(await page.locator("#seller-members-status").textContent(), /نام معتبر هر عضو/u);
    apiState.members.push({ role: "__proto__", status: "unexpected" });
    await page.reload();
    await page.locator("#seller-members-list .seller-member-row").nth(2).waitFor();
    assert.equal(
      await page.locator("#seller-members-list .seller-member-row").nth(2).textContent(),
      "عضو · نامشخص",
      "unknown role and status values must render safe fallback labels"
    );
    await test.context.close();
  }

  // A missing stored timezone defaults to the browser's validated IANA timezone.
  {
    const test = await newPage({ status: 200, body: { workspaces: [
      { tenantId: "tenant-timezone", name: "فروشگاه منطقه زمانی", role: "owner" }
    ] } }, { timezoneId: "Europe/Berlin" });
    test.apiState.storeProfile.timezone = null;
    await test.page.goto(origin);
    await test.page.locator("#seller-profile-status").getByText("اطلاعات فروشگاه بارگذاری شد").waitFor();
    assert.equal(
      await test.page.locator("#seller-profile-form [name=timezone]").inputValue(),
      "Europe/Berlin",
      "a new store profile must default to the browser timezone when no saved timezone exists"
    );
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
    await page.locator("#seller-profile-status").getByText("اطلاعات فروشگاه بارگذاری شد").waitFor();
    apiState.rejectNextStoreWriteAsUnauthenticated = true;
    await page.locator("#seller-profile-form [name=name]").fill("تلاش اول");
    await page.locator("#seller-profile-form button[type=submit]").click();
    await page.locator("#seller-profile-status").getByText("ذخیره انجام نشد", { exact: false }).waitFor();
    assert.equal(apiState.sessionRequests, 1);
    await page.locator("#seller-profile-form [name=name]").fill("تلاش دوم");
    await page.locator("#seller-profile-form button[type=submit]").click();
    await page.locator("#seller-profile-status").getByText("اطلاعات فروشگاه با موفقیت ذخیره شد.").waitFor();
    assert.equal(apiState.sessionRequests, 2,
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
    await page.locator("#seller-profile-status").getByText("اطلاعات فروشگاه بارگذاری شد").waitFor();
    apiState.holdNextProfilePatch = true;
    await page.locator("#seller-profile-form [name=name]").fill("تغییر فروشگاه الف");
    await page.locator("#seller-profile-form button[type=submit]").click();
    await apiState.profilePatchStarted;
    await page.locator("#workspace-select").selectOption("tenant-b");
    await page.locator("#seller-profile-status").getByText("فقط برای مشاهده").waitFor();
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
    await page.locator("#notice-title").getByText("اطلاعات فروشگاه بارگذاری شد", { exact: true }).waitFor();
    assert.equal(await page.locator("#seller-profile-form [name=name]").isDisabled(), true);
    assert.equal(await page.locator("#seller-profile-form button[type=submit]").isDisabled(), true);
    assert.equal(await page.locator("#seller-members-list .seller-member-row").count(), 2);
    assert.equal(await page.locator("#seller-members-list button").count(), 0);
    assert.match(await page.locator("#seller-members-status").textContent(), /فقط برای مشاهده/u);
    await test.context.close();
  }

  // Manager and editor affordances follow the exact operation permissions, not broad role labels.
  {
    const manager = await newPage({ status: 200, body: { workspaces: [
      { tenantId: "tenant-manager", name: "فروشگاه مدیر", role: "manager" }
    ] } });
    manager.apiState.products = [{ productId: "manager-product", name: "محصول مدیر", currencyCode: "USD", price: "10.00" }];
    manager.apiState.customers = [{ customerId: "manager-customer", recordType: "lead", name: "مشتری مدیر" }];
    manager.apiState.followUps = [{ followUpId: "manager-follow", customerId: "manager-customer", title: "پیگیری مدیر", dueAt: "2026-12-10T10:00:00Z", status: "open" }];
    manager.apiState.orders = [{ orderId: "manager-order", status: "draft", currencyCode: "USD", total: "10.00" }];
    await manager.page.goto(origin);
    await manager.page.locator("#notice-title").getByText("اطلاعات فروشگاه بارگذاری شد", { exact: true }).waitFor();
    assert.equal(await manager.page.locator("#followup-list").getByRole("button").count(), 0);
    assert.equal(await manager.page.locator("#order-list").getByRole("button", { name: "لغو سفارش" }).count(), 1);
    assert.equal(await manager.page.locator("#sales-suggest-button").isDisabled(), false);
    await manager.context.close();

    const editor = await newPage({ status: 200, body: { workspaces: [
      { tenantId: "tenant-editor", name: "فروشگاه ویرایشگر", role: "editor" }
    ] } });
    editor.apiState.products = [{ productId: "editor-product", name: "محصول ویرایشگر", currencyCode: "USD", price: "10.00" }];
    editor.apiState.customers = [{ customerId: "editor-customer", recordType: "lead", name: "مشتری ویرایشگر" }];
    editor.apiState.followUps = [{ followUpId: "editor-follow", customerId: "editor-customer", title: "پیگیری ویرایشگر", dueAt: "2026-12-10T10:00:00Z", status: "open" }];
    editor.apiState.orders = [{ orderId: "editor-order", status: "draft", currencyCode: "USD", total: "10.00" }];
    await editor.page.goto(origin);
    await editor.page.locator("#notice-title").getByText("اطلاعات فروشگاه بارگذاری شد", { exact: true }).waitFor();
    assert.equal(await editor.page.locator("#followup-list").getByRole("button", { name: "انجام شد" }).count(), 1);
    assert.equal(await editor.page.locator("#order-list").getByRole("button", { name: "لغو سفارش" }).count(), 0);
    assert.equal(await editor.page.locator("#sales-suggest-button").isDisabled(), true);
    await editor.context.close();
  }

  // Reduced-motion preferences must disable smooth scrolling and animated transitions.
  {
    const test = await newPage({ status: 200, body: { workspaces: [
      { tenantId: "tenant-reduced-motion", name: "فروشگاه دسترس‌پذیری", role: "owner" }
    ] } }, { reducedMotion: "reduce" });
    await test.page.goto(origin);
    await test.page.locator("#notice-title").getByText("اطلاعات فروشگاه بارگذاری شد", { exact: true }).waitFor();
    const motion = await test.page.evaluate(() => ({
      preference: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
      scrollBehavior: getComputedStyle(document.documentElement).scrollBehavior,
      transitionDuration: getComputedStyle(document.querySelector("#seller-primary-nav a")).transitionDuration,
      animationDuration: getComputedStyle(document.querySelector("#seller-primary-nav a")).animationDuration
    }));
    assert.equal(motion.preference, true, "the browser context must expose the reduced-motion preference");
    assert.equal(motion.scrollBehavior, "auto", "reduced motion must disable smooth page scrolling");
    assert.ok(parseFloat(motion.transitionDuration) <= 0.00001,
      "reduced motion must minimize navigation transitions");
    assert.ok(parseFloat(motion.animationDuration) <= 0.00001,
      "reduced motion must minimize navigation animations");
    await test.context.close();
  }

  console.log("RINOVYX browser E2E passed: seller workspace, sales assistant, commission workflow, isolated platform finance queue, verify/reject UI, CSRF, MFA step-up, permission-denied and responsive RTL states.");
} finally {
  await browser.close();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}
