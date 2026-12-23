import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE_PATH ?? "playwright";
const { chromium, webkit } = require(playwrightModule);
const engineName = process.env.RINOVYX_BROWSER_ENGINE ?? "chromium";
if (engineName !== "chromium" && engineName !== "webkit") {
  throw new Error(`Unsupported RINOVYX_BROWSER_ENGINE: ${engineName}`);
}
const browserEngine = engineName === "webkit" ? webkit : chromium;

process.env.RINOVYX_BASE_DOMAIN = "rinovyx.test";
process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY = Buffer.alloc(32, 0x5a).toString("base64");

const [{ createApiApp }, { createRinovyxPublicStorefrontRouter }] = await Promise.all([
  import("../dist/api/app.js"),
  import("../dist/api/rinovyx-public-storefront-router.js")
]);

const productId = "00000000-0000-4000-8000-000000000002";
const orderId = "00000000-0000-4000-8000-000000000099";
const referralCode = "A1B2C3D4E5F60718";
const storefront = {
  slug: "atelier",
  name: "Atelier",
  businessDescription: "Handmade products",
  businessCity: "Tehran",
  currencyCode: "IRR",
  currencyMinorUnitExponent: 0,
  products: [{
    productId,
    name: "Handmade item",
    description: "Local craft",
    categoryCode: "home_kitchen_decor",
    priceMinorUnits: "1000000",
    currencyCode: "IRR",
    currencyMinorUnitExponent: 0
  }]
};

const queryCalls = [];
const pool = {
  async query(sql, values = []) {
    queryCalls.push({ sql: String(sql), values });
    if (String(sql).includes("rinovyx_get_public_storefront")) {
      return { rows: [{ storefront }] };
    }
    if (String(sql).includes("rinovyx_issue_storefront_attribution_proof_with_continuity")) {
      return { rows: [{ issued: true }] };
    }
    if (String(sql).includes("rinovyx_submit_storefront_order_intent_with_attribution")) {
      return {
        rows: [{
          result: {
            orderId,
            replayed: false,
            productTotalMinorUnits: 1000000,
            depositMinorUnits: 70000,
            sellerRemainingMinorUnits: 930000,
            currencyCode: "IRR",
            currencyMinorUnitExponent: 0,
            ratePolicyVersion: "rinovyx-flat-7-percent-eight-categories-v1",
            depositLines: [{
              productId,
              productName: "Handmade item",
              quantity: 1,
              lineTotalMinorUnits: 1000000,
              depositMinorUnits: 70000,
              sellerRemainingMinorUnits: 930000
            }]
          }
        }]
      };
    }
    if (String(sql).includes("rinovyx_issue_buyer_delivery_confirmation")) {
      return { rows: [{ issued: true }] };
    }
    throw new Error("Unexpected database query in attribution browser test: " + String(sql));
  }
};

const app = createApiApp({
  publicRouter: createRinovyxPublicStorefrontRouter(pool)
});
const server = createServer(app);
await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(0, "127.0.0.1", resolve);
});
const address = server.address();
if (!address || typeof address === "string") throw new Error("Express test server did not bind.");
const origin = `http://atelier.rinovyx.test:${address.port}`;
const browser = await browserEngine.launch({ headless: true });

try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 }
  });
  // The isolated .test HTTP origin is not a secure context, so Web Crypto's
  // secure-context-only randomUUID() may be unavailable even though production
  // storefronts run behind HTTPS. Provide the standards-compatible UUID v4
  // operation using getRandomValues(), which remains available in this harness.
  await context.addInitScript(() => {
    if (typeof crypto.randomUUID !== "function") {
      Object.defineProperty(crypto, "randomUUID", {
        configurable: true,
        value: () => {
          const bytes = new Uint8Array(16);
          crypto.getRandomValues(bytes);
          bytes[6] = (bytes[6] & 0x0f) | 0x40;
          bytes[8] = (bytes[8] & 0x3f) | 0x80;
          const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
          return hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-" +
            hex.slice(12, 16) + "-" + hex.slice(16, 20) + "-" + hex.slice(20);
        }
      });
    }
  });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));

  const proofResponsePromise = page.waitForResponse(response =>
    response.url().includes("/api/public/storefront/attribution-proof") &&
    response.request().method() === "POST"
  );
  const firstVisit = await page.goto(`${origin}/?rvx_ref=${referralCode}`, { waitUntil: "domcontentloaded" });
  assert.equal(firstVisit?.status(), 200, "the real Express storefront router must serve the referral landing");
  const proofResponse = await proofResponsePromise;
  assert.equal(proofResponse.status(), 201, "a valid seller referral landing must issue its short proof");
  const proofPayload = await proofResponse.json();
  assert.match(proofPayload.proof, /^[A-Za-z0-9_-]{43}$/u);
  const proofDigest = createHash("sha256").update(proofPayload.proof, "utf8").digest("hex");

  const proofResponseHeaders = await proofResponse.allHeaders();
  const issuedCookie = proofResponseHeaders["set-cookie"] ?? "";
  assert.match(issuedCookie, /rvx_attribution_visitor=[A-Za-z0-9_-]{43}/u);
  assert.match(issuedCookie, /Path=\/api\/public\/storefront/u);
  assert.match(issuedCookie, /Max-Age=2592000/u);
  assert.match(issuedCookie, /HttpOnly/u);
  assert.match(issuedCookie, /SameSite=Lax/u);
  const cookiesAfterLanding = await context.cookies();
  const visitorCookie = cookiesAfterLanding.find(cookie => cookie.name === "rvx_attribution_visitor");
  assert.ok(visitorCookie, "the browser must retain the host-only continuity cookie");
  assert.equal(visitorCookie.httpOnly, true);
  assert.equal(visitorCookie.sameSite, "Lax");
  assert.equal(visitorCookie.path, "/api/public/storefront");
  assert.equal(visitorCookie.secure, false, "the local HTTP harness must not claim HTTPS Secure behavior");

  const initialStorage = await page.evaluate(() => ({
    cookieVisibleToJavaScript: document.cookie,
    values: Object.keys(localStorage).map(key => localStorage.getItem(key) ?? "")
  }));
  assert.equal(initialStorage.cookieVisibleToJavaScript.includes("rvx_attribution_visitor"), false);
  assert.equal(initialStorage.values.includes(proofPayload.proof), false, "the raw proof must not be persisted in localStorage");

  // A later visit intentionally has no referral parameter and a fresh page
  // context in memory. The original HttpOnly cookie is the only continuity input.
  const revisit = await page.goto(origin + "/", { waitUntil: "domcontentloaded" });
  assert.equal(revisit?.status(), 200);
  assert.equal(new URL(page.url()).searchParams.has("rvx_ref"), false);
  await page.locator(".order-product").check();
  await page.locator('input[name="name"]').fill("Browser Test Buyer");
  await page.locator('input[name="phone"]').fill("+491234567890");
  await page.locator('textarea[name="address"]').fill("Test Street 12, Hamburg");
  await page.locator("#direct-terms").check();
  await page.locator("#contact-share").check();

  const orderRequestPromise = page.waitForRequest(request =>
    request.url().endsWith("/api/public/storefront/orders") &&
    request.method() === "POST"
  );
  const orderResponsePromise = page.waitForResponse(response =>
    response.url().endsWith("/api/public/storefront/orders") &&
    response.request().method() === "POST"
  );
  await page.locator('#order-intent-form button[type="submit"]').click();
  const [orderRequest, orderResponse] = await Promise.all([orderRequestPromise, orderResponsePromise]);
  assert.equal(orderResponse.status(), 201, "a valid order must proceed on the later visit");
  const orderBody = orderRequest.postDataJSON();
  assert.equal(Object.hasOwn(orderBody, "attributionProof"), false,
    "the later visit must not depend on the first page's in-memory short proof");
  assert.equal((await orderRequest.allHeaders()).cookie?.includes("rvx_attribution_visitor="), true,
    "the same-origin order request must carry the HttpOnly continuity cookie");

  const orderDbCall = queryCalls.find(call =>
    call.sql.includes("rinovyx_submit_storefront_order_intent_with_attribution")
  );
  const issueDbCall = queryCalls.find(call =>
    call.sql.includes("rinovyx_issue_storefront_attribution_proof_with_continuity")
  );
  assert.ok(issueDbCall, "the landing must reach the real attribution issuance API and database call");
  assert.ok(orderDbCall, "the later order must reach the real order-intent database writer");
  const rawVisitorKey = visitorCookie.value;
  const visitorDigest = createHash("sha256").update(rawVisitorKey, "utf8").digest("hex");
  assert.equal(issueDbCall.values[1], referralCode);
  assert.equal(issueDbCall.values[2], proofDigest, "only the SHA-256 proof digest reaches the database");
  assert.equal(issueDbCall.values[3], visitorDigest, "only the SHA-256 visitor digest reaches the database");
  assert.equal(orderDbCall.values[12], "", "no fresh short proof is sent on the later visit");
  assert.equal(orderDbCall.values[13], visitorDigest, "the later order reuses the same visitor digest");
  assert.equal(JSON.stringify(queryCalls).includes(rawVisitorKey), false,
    "the raw visitor cookie must never reach database arguments");
  assert.equal(JSON.stringify(orderBody).includes(rawVisitorKey), false,
    "the raw visitor cookie must never appear in the order payload");
  const nonCookieOrderHeaders = Object.fromEntries(
    Object.entries(orderResponse.headers).filter(([name]) => name.toLowerCase() !== "set-cookie")
  );
  assert.equal(JSON.stringify(nonCookieOrderHeaders).includes(rawVisitorKey), false,
    "the raw visitor cookie must never appear in order response headers");
  assert.equal(JSON.stringify(orderBody).includes(proofPayload.proof), false,
    "the raw proof must never appear in the later order payload");

  const orderResult = await orderResponse.json();
  assert.equal(orderResult.orderId, orderId);
  assert.ok(pageErrors.length === 0, "the storefront page must not raise browser errors: " + pageErrors.join("; "));
  await context.close();
  process.stdout.write("RINOVYX real-router 30-day attribution continuity browser E2E passed (" + engineName + ").\n");
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
