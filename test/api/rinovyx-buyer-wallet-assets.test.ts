import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const html = readFileSync(new URL("../../public/buyer-wallet.html", import.meta.url), "utf8");
const script = readFileSync(new URL("../../public/buyer-wallet.js", import.meta.url), "utf8");

describe("RINOVYX buyer wallet read-only credit offer UI", () => {
  it("explains that approved offers are not issued credit or buyer consent", () => {
    expect(html).toContain('id="offers-panel"');
    expect(html).toContain("مشاهده آن‌ها به‌معنی صدور اعتبار یا پذیرش شما نیست");
    expect(html).toContain("حق بازپرداخت به روش اصلی پرداخت محفوظ می‌ماند");
  });

  it("loads only the authenticated buyer's read-only offers endpoint", () => {
    expect(script).toContain('api("/buyer/wallet/credit-offers")');
    expect(script).toContain("renderOffers(offersData.offers)");
  });

  it("renders untrusted offer fields using textContent, never HTML injection", () => {
    expect(script).toContain('title.textContent = "پیشنهاد بازپرداخت کارمزد به‌صورت اعتبار داخلی"');
    expect(script).toContain('order.textContent = "شناسه سفارش: " + String(offer.orderId)');
    expect(script).toContain('amount.textContent = rialToToman(String(offer.amountMinorUnits))');
    expect(script).not.toContain("innerHTML");
  });

  it("shows a read-only fee quote preview and explicitly states that no credit is reserved or consumed", () => {
    expect(html).toContain('id="fee-quote-panel"');
    expect(html).toContain("هیچ اعتباری رزرو یا مصرف نمی‌شود");
    expect(script).toContain('api("/buyer/orders/" + encodeURIComponent(orderId) + "/fee-checkout-quote")');
    expect(script).toContain('fee-quote-gross');
    expect(script).toContain('fee-quote-credit');
    expect(script).toContain('fee-quote-remaining');
    expect(script).toContain("این اعتبار هنوز رزرو یا مصرف نشده است");
  });

  it("does not expose a credit election or wallet mutation action in the browser", () => {
    expect(script).not.toMatch(/credit-offers["']\s*,\s*["']POST|wallet\/credit["']\s*,\s*["']POST/u);
    expect(script).not.toContain("rinovyx_elect_buyer_wallet_credit");
  });
});
