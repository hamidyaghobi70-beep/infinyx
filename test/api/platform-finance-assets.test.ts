import { readFileSync } from "node:fs";
import { Script, runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

describe("RINOVYX platform finance manual commission review UI", () => {
  const page = readFileSync(new URL("../../public/platform-finance.html", import.meta.url), "utf8");

  it("renders a distinct buyer deposit declaration queue and detail workspace", () => {
    expect(page).toContain('id="deposit-queue"');
    expect(page).toContain('id="deposit-detail"');
    expect(page).toContain('id="refresh-deposits"');
    expect(page).toContain("اعلام واریز کارمزد رینوویکس خریداران");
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
    const script = page.match(/<script>([\s\S]*?)<\/script>/u)?.[1];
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


describe("RINOVYX manual refund retry idempotency", () => {
  const page = readFileSync(new URL("../../public/platform-finance.html", import.meta.url), "utf8");

  it("persists one operation key per refund and reuses it only for an identical payload fingerprint", () => {
    expect(page).toContain("function refundIdempotencyKey(kind,orderId,refundReference,fingerprint)");
    expect(page).toContain("sessionStorage.getItem(slot)");
    expect(page).toContain("saved.fingerprint===fingerprint");
    expect(page).toContain("sessionStorage.setItem(slot,JSON.stringify({fingerprint,key}))");
    expect(page).toContain("function clearRefundIdempotencyKey(kind,orderId,refundReference)");
    expect(page).toContain("sessionStorage.removeItem(slot)");
  });

  it("fingerprints completion with the exact evidence bytes and reuses the same key on retry", () => {
    expect(page).toContain('crypto.subtle.digest("SHA-256",await blob.arrayBuffer())');
    expect(page).toContain('refundIdempotencyKey("completion",r.orderId,r.refundReference,completionFingerprint)');
    expect(page).toContain('"idempotency-key":completionIdempotencyKey');
  });

  it("clears the completion key only after the server confirms a successful response", () => {
    const rejected = page.indexOf('if(!res.ok)throw new Error("refund_completion_failed")');
    const cleared = page.indexOf('clearRefundIdempotencyKey("completion",r.orderId,r.refundReference)');
    expect(rejected).toBeGreaterThan(-1);
    expect(cleared).toBeGreaterThan(rejected);
  });

  it("uses a stable payload-bound key for buyer beneficiary confirmation", () => {
    expect(page).toContain('refundIdempotencyKey("beneficiary",r.orderId,r.refundReference,JSON.stringify(confirmationPayload))');
    expect(page).toContain('clearRefundIdempotencyKey("beneficiary",r.orderId,r.refundReference)');
  });
});


describe("RINOVYX refund idempotency key runtime behavior", () => {
  const page = readFileSync(new URL("../../public/platform-finance.html", import.meta.url), "utf8");

  it("reuses keys across page contexts for identical payloads and rotates only for changed payloads", () => {
    const start = page.indexOf("const refundIdempotencyFallback=new Map();");
    const end = page.indexOf('function status(id,value,kind="")', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const helper = page.slice(start, end);
    const storage = new Map<string, string>();
    let serial = 0;
    const context = () => ({
      sessionStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => { storage.set(key, value); },
        removeItem: (key: string) => { storage.delete(key); }
      },
      crypto: { randomUUID: () => `test-uuid-${++serial}` }
    });

    const first = runInNewContext(
      `${helper}\nrefundIdempotencyKey("completion","order-1","refund-1","payload-a")`,
      context()
    ) as string;
    const replay = runInNewContext(
      `${helper}\nrefundIdempotencyKey("completion","order-1","refund-1","payload-a")`,
      context()
    ) as string;
    const changed = runInNewContext(
      `${helper}\nrefundIdempotencyKey("completion","order-1","refund-1","payload-b")`,
      context()
    ) as string;

    expect(replay).toBe(first);
    expect(changed).not.toBe(first);

    runInNewContext(
      `${helper}\nclearRefundIdempotencyKey("completion","order-1","refund-1")`,
      context()
    );
    const afterClear = runInNewContext(
      `${helper}\nrefundIdempotencyKey("completion","order-1","refund-1","payload-a")`,
      context()
    ) as string;
    expect(afterClear).not.toBe(first);
  });
});
