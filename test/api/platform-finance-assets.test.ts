import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("RINOVYX platform finance manual deposit review UI", () => {
  const page = readFileSync(new URL("../../public/platform-finance.html", import.meta.url), "utf8");

  it("renders a distinct buyer deposit declaration queue and detail workspace", () => {
    expect(page).toContain('id="deposit-queue"');
    expect(page).toContain('id="deposit-detail"');
    expect(page).toContain('id="refresh-deposits"');
    expect(page).toContain("اعلام واریز بیعانه خریداران");
    expect(page).toContain("شماره پیگیری اعلام‌شده");
  });

  it("calls the dedicated declaration read, verify and reject endpoints", () => {
    expect(page).toContain('api("/deposit-declarations")');
    expect(page).toContain('api("/deposit-declarations/"+encodeURIComponent(id))');
    expect(page).toContain('api("/deposit-declarations/"+encodeURIComponent(id)+"/verify","POST",{})');
    expect(page).toContain('api("/deposit-declarations/"+encodeURIComponent(id)+"/reject","POST",{reason})');
  });

  it("warns that a buyer declaration or receipt is not payment proof", () => {
    expect(page).toContain("رسید یا شماره پیگیری به‌تنهایی تأیید پرداخت نیست");
    expect(page).toContain("تطبیق واریز واقعی در حساب مقصد");
    expect(page).toContain("هیچ عملیات مالی خودکار انجام نمی‌شود");
  });
  it("offers a manual deposit refund record only after seller-confirmed return", () => {
    expect(page).toContain('id="deposit-refund-form"');
    expect(page).toContain('id="deposit-refund-order-id"');
    expect(page).toContain('id="deposit-refund-reference"');
    expect(page).toContain('api("/deposit-refunds/"+encodeURIComponent(orderId)+"/record","POST",{refundReference})');
    expect(page).toContain("فروشنده باید دریافت واقعی کالای مرجوعی را در پنل تأیید کرده باشد");
    expect(page).toContain("این فرم خودش پولی جابه‌جا نمی‌کند");
    expect(page).toContain('<section class="grid" hidden>');
  });

});
