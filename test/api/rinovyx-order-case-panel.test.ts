import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const panel = readFileSync(new URL("../../public/index.html", import.meta.url), "utf8");

describe("RINOVYX simple V1 buyer-seller agreement", () => {
  it("does not expose buyer dispute or ordinary return case-management UI", () => {
    expect(panel).not.toContain('id="order-case-panel"');
    expect(panel).not.toContain('id="order-case-list"');
    expect(panel).not.toContain("loadOrderCases");
    expect(panel).not.toContain("/customer-cases?tenantId=");
    expect(panel).not.toContain("پرونده‌های خریدار");
  });

  it("does not collect free-form buyer contact or present RINOVYX as an ordinary-dispute mediator", () => {
    expect(panel).not.toContain("ثبت شکایت");
    expect(panel).not.toContain("رسیدگی به اختلاف خریدار و فروشنده");
    expect(panel).not.toContain("buyerEmail");
    expect(panel).not.toContain("buyerPhone");
  });
});
