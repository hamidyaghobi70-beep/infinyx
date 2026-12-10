import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH ?? "playwright");
const html = await readFile(new URL("../public/demo.html", import.meta.url), "utf8");
const server = createServer((request, response) => {
  const pathname = new URL(request.url ?? "/", "http://localhost").pathname;
  const assets = {
    "/demo.webmanifest": JSON.stringify({ name: "RINOVYX Demo", start_url: "/demo" }),
    "/demo-icon.svg": "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 1'></svg>"
  };
  if (pathname === "/demo" || pathname === "/") {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    response.end(html);
  } else if (assets[pathname]) {
    response.writeHead(200, { "content-type": pathname.endsWith(".svg") ? "image/svg+xml" : "application/manifest+json" });
    response.end(assets[pathname]);
  } else {
    response.writeHead(404); response.end();
  }
});
await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
const address = server.address();
if (!address || typeof address === "string") throw new Error("Demo test server failed to bind.");
let browser;
const errors = [];
const externalRequests = [];
try {
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => { if (!request.url().startsWith("http://127.0.0.1:")) externalRequests.push(request.url()); });
  await page.goto(`http://127.0.0.1:${address.port}/demo`);
  await page.locator('[data-target="intelligence-suite"]').click();
  await page.locator("#intelligence-suite").waitFor();
  assert.equal(await page.locator("#intelligence-suite").isVisible(), true);

  await page.locator("#affiliateName").fill("همکار فارسی");
  await page.locator("#affiliateRate").fill("5");
  await page.locator("#affiliateForm button[type=submit]").click();
  assert.match(await page.locator("#affiliateOutput").textContent(), /RINO-HMKARFAR-\d{3}/u);

  await page.locator("#omniMessage").fill("معرفی محصول آزمایشی");
  await page.locator("#omniChannel").selectOption("whatsapp");
  await page.locator("#omniForm button[type=submit]").click();
  assert.match(await page.locator("#omniOutput").textContent(), /پیش‌نویس محلی است/u);

  await page.locator("#customerSegment").selectOption("inactive");
  await page.locator("#customerInsightForm button[type=submit]").click();
  assert.match(await page.locator("#customerInsightOutput").textContent(), /رضایت و مجوز ارتباط/u);

  await page.locator("#riskReviewButton").click();
  assert.match(await page.locator("#riskReviewOutput").textContent(), /نه اثبات تقلب/u);

  await page.locator("#managerRefreshButton").click();
  assert.match(await page.locator("#managerOutput").textContent(), /هیچ اقدامی را اجرا نمی‌کند/u);

  // Verify the store-facing demo workflows remain local and usable.
  await page.locator("#salesCustomerMessage").fill("قیمت این محصول چقدر است؟");
  await page.locator("#salesIntent").selectOption("price");
  await page.locator("#salesAssistantForm button[type=submit]").click();
  assert.match(await page.locator("#salesAssistantOutput").textContent(), /قیمت درج‌شده نمونه/u);
  await page.locator("#agentObjective").selectOption("sales");
  await page.locator("#agentFormat").selectOption("post");
  await page.locator("#agentCampaignName").fill("کمپین آزمایشی");
  await page.locator("#agentForm button[type=submit]").click();
  assert.match(await page.locator("#agentOutput").textContent(), /کمپین آزمایشی/u);
  assert.match(await page.locator("#agentOutput").textContent(), /متن پیشنهادی/u);
  const previousOpportunities = await page.locator("#oppList .listrow").count();
  const untrustedOpportunityName = '<img src=x onerror="document.body.dataset.xss=1">';
  await page.locator('#oppForm input[name="name"]').fill(untrustedOpportunityName);
  await page.locator('#oppForm input[name="interest"]').fill("محصول نمونه");
  await page.locator("#oppForm button[type=submit]").click();
  assert.equal(await page.locator("#oppList .listrow").count(), previousOpportunities + 1);
  assert.equal(await page.locator("#oppList img").count(), 0);
  assert.equal(await page.locator("body").getAttribute("data-xss"), null);
  assert.ok((await page.locator("#oppList").textContent()).includes(untrustedOpportunityName));
  await page.locator("#productSearch").fill("محصولی که وجود ندارد");
  assert.match(await page.locator("#productGrid").textContent(), /محصولی با این مشخصات پیدا نشد/u);
  await page.locator("#productSearch").fill("");

  await page.locator("#language").selectOption("en");
  assert.equal(await page.locator('button[data-target="intelligence-suite"] span').textContent(), "Business Intelligence & Growth");
  assert.equal(await page.locator("#intelligence-suite h2").first().textContent(), "RINOVYX Intelligence & Growth Layer");
  assert.equal(await page.locator("#intelligence-suite .statvalue").first().textContent(), "3 segments");
  assert.equal(await page.locator("#affiliateForm label").first().locator("span").textContent(), "Referrer name");
  await page.locator("#omniMessage").fill("Sample product introduction");
  await page.locator("#omniForm button[type=submit]").click();
  assert.match(await page.locator("#omniOutput").textContent(), /local draft; nothing was sent/i);
  await page.locator("#customerSegment").selectOption("inactive");
  await page.locator("#customerInsightForm button[type=submit]").click();
  assert.match(await page.locator("#customerInsightOutput").textContent(), /Inactive customer/);
  await page.locator("#riskReviewButton").click();
  assert.match(await page.locator("#riskReviewOutput").textContent(), /Two sample signals/);
  await page.locator("#managerRefreshButton").click();
  assert.match(await page.locator("#managerOutput").textContent(), /Follow up on 3 high-priority/);
  await page.locator("#language").selectOption("ar");
  assert.equal(await page.locator('button[data-target="intelligence-suite"] span').textContent(), "ذكاء الأعمال والنمو");
  assert.equal(await page.locator("#intelligence-suite h2").first().textContent(), "طبقة الذكاء والنمو في RINOVYX");
  assert.equal(await page.locator("#intelligence-suite .statvalue").first().textContent(), "٣ مجموعات");
  assert.equal(await page.locator("#affiliateForm label").first().locator("span").textContent(), "اسم المُحيل");
  await page.locator("#omniMessage").fill("تعريف تجريبي بالمنتج");
  await page.locator("#omniForm button[type=submit]").click();
  assert.match(await page.locator("#omniOutput").textContent(), /مسودة محلية/);
  await page.locator("#customerSegment").selectOption("loyal");
  await page.locator("#customerInsightForm button[type=submit]").click();
  assert.match(await page.locator("#customerInsightOutput").textContent(), /العملاء الأوفياء/);
  await page.locator("#riskReviewButton").click();
  assert.match(await page.locator("#riskReviewOutput").textContent(), /علامتين تجريبيتين/);
  await page.locator("#managerRefreshButton").click();
  assert.match(await page.locator("#managerOutput").textContent(), /تابع أولاً/);
  await page.locator("#language").selectOption("fa");
  assert.equal(await page.locator('button[data-target="intelligence-suite"] span').textContent(), "هوش و رشد کسب‌وکار");
  assert.equal(await page.locator("#intelligence-suite h2").first().textContent(), "لایه هوشمندی و رشد RINOVYX");

  // Product capacity and image validation are local-demo controls; no file is uploaded.
  await page.locator('#productForm input[name="name"]').fill("آزمون تصویر");
  await page.locator('#productForm input[name="price"]').fill("120000");
  await page.locator("#productForm button[type=submit]").click();
  assert.equal(await page.locator("#productStatus").textContent(), "ظرفیت پلن انتخابی تکمیل شده است.");
  await page.locator("#demoPlan").selectOption("base");
  const imageInput = page.locator("#productImages");
  await imageInput.setInputFiles(Array.from({ length: 6 }, (_, index) => ({
    name: `extra-${index}.png`, mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgo=", "base64")
  })));
  assert.equal(await page.locator("#productStatus").textContent(), "حداکثر ۵ عکس برای هر محصول قابل انتخاب است.");
  await imageInput.setInputFiles({ name: "invalid.gif", mimeType: "image/gif", buffer: Buffer.from("GIF89a") });
  assert.equal(await page.locator("#productStatus").textContent(), "فرمت تصویر باید PNG، JPG یا WebP باشد.");
  await imageInput.setInputFiles({ name: "oversized.png", mimeType: "image/png", buffer: Buffer.alloc(3 * 1024 * 1024 + 1) });
  assert.equal(await page.locator("#productStatus").textContent(), "حجم تصویر باید کمتر از ۳ مگابایت باشد.");
  await imageInput.setInputFiles({ name: "spoofed.png", mimeType: "image/png", buffer: Buffer.from("not an image") });
  await page.waitForFunction(() => document.querySelector("#productStatus")?.textContent === "خواندن تصویر انجام نشد.");
  assert.equal(await page.locator("#imagePreview img").count(), 0);
  await imageInput.setInputFiles({
    name: "sample.png", mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=", "base64")
  });
  await page.locator("#imagePreview img").waitFor();
  assert.equal(await page.locator("#imagePreview img").count(), 1);
  await page.locator("#imagePreview button").click();
  assert.equal(await page.locator("#imagePreview img").count(), 0);
  await imageInput.setInputFiles({
    name: "sample.png", mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=", "base64")
  });
  await page.locator("#imagePreview img").waitFor();
  assert.equal(await page.locator("#imagePreview img").count(), 1);
  await page.locator('#productForm input[name="name"]').fill("آزمون تصویر");
  await page.locator('#productForm input[name="price"]').fill("120000");
  await page.locator('#productForm button[type=submit]').click();
  assert.equal(await page.locator("#productStatus").textContent(), "محصول به نمونه همین صفحه اضافه شد.");
  assert.equal(await page.locator("#metricProducts").textContent(), "۴");

  await page.setViewportSize({ width: 375, height: 812 });
  const dimensions = await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, content: document.documentElement.scrollWidth }));
  assert.ok(dimensions.content <= dimensions.viewport + 1, "private demo must not create horizontal page overflow on mobile");
  assert.deepEqual(errors, [], "browser must not report uncaught JavaScript errors");
  assert.deepEqual(externalRequests, [], "private demo must not call external services");
  console.log("RINOVYX private demo browser checks passed: navigation, store assistant, campaign draft, opportunities, product search/capacity, image validation/removal, affiliate, omnichannel, customer insight, trust flags, manager report, 3 languages, mobile width and no external requests.");
} finally {
  if (browser) await browser.close();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}
