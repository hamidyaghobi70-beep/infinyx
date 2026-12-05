import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE_PATH ?? "playwright";
const { chromium } = require(playwrightModule);

const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
const server = createServer((_request, response) => {
  response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  response.end(html);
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

async function newPage(workspaceResponse) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  let dashboardFailure = null;
  let dashboardRequests = 0;
  await page.route("**/api/workspaces", async route => {
    await route.fulfill({
      status: workspaceResponse.status,
      contentType: "application/json",
      body: JSON.stringify(workspaceResponse.body)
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
  return { context, page, setDashboardFailure: value => { dashboardFailure = value; }, getDashboardRequests: () => dashboardRequests };
}

try {
  // Multiple workspaces require an explicit choice; no dashboard request occurs before selection.
  {
    const test = await newPage({ status: 200, body: { workspaces: [
      { tenantId: "tenant-a", name: "فروشگاه الف" },
      { tenantId: "tenant-b", name: "فروشگاه ب" }
    ] } });
    const { page } = test;
    await page.goto(origin);
    await page.getByText("یک فروشگاه را انتخاب کنید").waitFor();
    assert.equal(await page.locator("#workspace-select").isEnabled(), true);
    assert.equal(test.getDashboardRequests(), 0);
    await page.locator("#workspace-select").selectOption("tenant-b");
    await page.getByText("اطلاعات فروشگاه بارگذاری شد").waitFor();
    assert.equal(await page.locator("#metric-leads").textContent(), "2");
    assert.equal(await page.locator("#metric-customers").textContent(), "5");
    assert.equal(await page.locator("#metric-products").textContent(), "7");
    assert.equal(await page.locator("#metric-followups").textContent(), "4");
    assert.equal(await page.locator("#recorded-totals").textContent(), "USD 1234.56");
    assert.match(await page.locator("#recent-orders").textContent(), /39\.90/u);
    assert.match(await page.locator("#upcoming-followups").textContent(), /مشتری فروشگاه ب/u);
    const localizedDate = await page.locator("#recent-orders tr td").nth(3).textContent();
    assert.ok(localizedDate && localizedDate !== "—", "order timestamps must render in the Store timezone");
    await page.locator("#workspace-select").focus();
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement?.id), "retry-load", "keyboard tab order must reach retry control after workspace selector");
    assert.equal(await page.locator("html").getAttribute("dir"), "rtl");
    assert.equal(await page.locator("html").getAttribute("lang"), "fa");
    assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0]);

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
    await page.getByText("اطلاعات فروشگاه بارگذاری شد").waitFor();
    await page.setViewportSize({ width: 375, height: 812 });
    const dimensions = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      content: document.documentElement.scrollWidth
    }));
    assert.ok(dimensions.content <= dimensions.viewport + 1, "mobile layout must not create page-level horizontal overflow");
    await test.context.close();
  }

  // A single workspace is selected automatically and loaded.
  {
    const test = await newPage({ status: 200, body: { workspaces: [
      { tenantId: "tenant-a", name: "فروشگاه یکتا" }
    ] } });
    await test.page.goto(origin);
    await test.page.getByText("اطلاعات فروشگاه بارگذاری شد").waitFor();
    assert.equal(await test.page.locator("#workspace-select").inputValue(), "tenant-a");
    await test.context.close();
  }

  // Empty workspace list is distinct from an unavailable service.
  {
    const test = await newPage({ status: 200, body: { workspaces: [] } });
    await test.page.goto(origin);
    await test.page.getByText("فروشگاه فعالی برای این حساب پیدا نشد").waitFor();
    assert.equal(await test.page.locator("#workspace-select").isDisabled(), true);
    assert.equal(await test.page.locator("#metric-products").textContent(), "—");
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

  console.log("RINOVYX browser E2E passed: workspace selection, dashboard, retry, stale-data clearing, signed-out, empty and invalid states, RTL and mobile layout.");
} finally {
  await browser.close();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}
