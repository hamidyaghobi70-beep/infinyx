import { readFileSync } from "node:fs";
import { Script } from "node:vm";
import { describe, expect, it } from "vitest";

const panel = readFileSync(new URL("../../public/seller-panel.html", import.meta.url), "utf8");

describe("RINOVYX seller buyer-case panel", () => {
  it("shows structured buyer cases only for storefront orders", () => {
    expect(panel).toContain('id="order-case-panel"');
    expect(panel).toContain('id="order-case-list"');
    expect(panel).toContain('item.orderOrigin==="storefront"');
    expect(panel).toContain('/customer-cases?tenantId=');
    expect(panel).toContain('/customer-cases/"+encodeURIComponent(item.caseId)+"/respond');
  });

  it("keeps the modified inline panel script syntactically valid JavaScript", () => {
    const script = [...panel.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/giu)]
      .map(match => match[1] ?? "")
      .find(source => source.includes("loadOrderCases"));
    expect(script).toBeTruthy();
    expect(() => new Script(script!)).not.toThrow();
  });

  it("does not collect free-form buyer contact or claim that case closure changes order or money", () => {
    expect(panel).toContain("اطلاعات تماس، نشانی یا پیام آزاد خریدار نمایش داده نمی‌شود");
    expect(panel).toContain("بستن پرونده به‌معنی لغو سفارش یا بازپرداخت وجه نیست");
    expect(panel).toContain("closed_no_order_change");
    expect(panel).not.toContain("buyerEmail");
    expect(panel).not.toContain("buyerPhone");
  });
});
