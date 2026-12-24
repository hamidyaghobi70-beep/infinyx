import { readFileSync } from "node:fs";
import { Script } from "node:vm";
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

  it("does not render the retired seller-paid commission and remittance queue", () => {
    expect(page).not.toContain('id="queue-title"');
    expect(page).not.toContain("/payment-submissions");
    expect(page).not.toContain("loadQueue();");
    expect(page).not.toContain("صف درخواست‌های در انتظار بررسی");
  });

  it("keeps the inline finance and review moderation script syntactically valid", () => {
    const script = page.match(/<script>([\\s\\S]*?)<\\/script>/u)?.[1];
    expect(script).toBeTruthy();
    expect(() => new Script(script ?? "")).not.toThrow();
    expect(script).toContain("async function reviewApi");
    expect(script).toContain("loadReviewModerationQueue();");
  });

  it("renders a permission-gated, append-only customer review moderation queue", () => {
    expect(page).toContain('id="review-moderation-queue"');
    expect(page).toContain('id="refresh-review-queue"');
    expect(page).toContain('reviewApi("/customer-reviews?limit=100")');
    expect(page).toContain('reviewApi("/customer-reviews/"+encodeURIComponent(String(review.reviewId))+"/moderate","POST"');
    expect(page).toContain("علت تصمیم (حداقل ۸ نویسه)");
    expect(page).toContain("تصمیم‌ها در سابقه ممیزی باقی می‌مانند");
    expect(page).not.toContain('method:"DELETE"');
  });

  it("warns that a buyer declaration or receipt is not payment proof", () => {
    expect(page).toContain("رسید یا شماره پیگیری به‌تنهایی تأیید پرداخت نیست");
    expect(page).toContain("تطبیق واریز واقعی در حساب مقصد");
    expect(page).toContain("هیچ عملیات مالی خودکار انجام نمی‌شود");
  });
});

describe("RINOVYX manual refund operator workspace",()=>{const page=readFileSync(new URL("../../public/platform-finance.html",import.meta.url),"utf8");
it("renders a separate refund queue and detail workspace",()=>{expect(page).toContain('id="refund-queue"');expect(page).toContain('id="refund-detail"');expect(page).toContain('id="refresh-refunds"');expect(page).toContain("صف بازپرداخت‌های دستی")});
it("uses restricted refund endpoints and does not expose private object keys",()=>{expect(page).toContain('api("/refunds?limit=100")');expect(page).toContain('api("/refunds/"+encodeURIComponent(item.orderId)+"/"+encodeURIComponent(item.refundReference))');expect(page).toContain("/api/platform/finance/refunds/");expect(page).toContain("x-rinovyx-bank-transaction-id");expect(page).not.toContain("objectKey")});
it("requires independent bank-side review before recording completion",()=>{expect(page).toContain("گردش واقعی حساب مقصد را مستقل بررسی");expect(page).toContain("فایل بارگذاری‌شده به‌تنهایی اثبات پرداخت نیست");expect(page).toContain("crypto.randomUUID()")});});
