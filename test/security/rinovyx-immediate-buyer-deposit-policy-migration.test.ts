import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  RINOVYX_COMMISSION_POLICY_V7_TERMS,
  RINOVYX_COMMISSION_POLICY_V7_TERMS_DIGEST,
  RINOVYX_COMMISSION_POLICY_V7_VERSION
} from "../../src/core/rinovyx-commission-terms.js";

const migration = await readFile(
  new URL("../../migrations/149_rinovyx_immediate_buyer_deposit_revenue.cjs", import.meta.url),
  "utf8"
);

const categories = [
  "apparel_bags_shoes",
  "jewelry_accessories",
  "home_kitchen_decor",
  "handicrafts_art",
  "beauty_personal_care",
  "food_grocery",
  "toys_children",
  "books_stationery"
];

describe("RINOVYX simple immediate buyer-deposit policy V7", () => {
  it("publishes the exact new terms version and fingerprint", () => {
    expect(RINOVYX_COMMISSION_POLICY_V7_VERSION).toBe("rinovyx-buyer-deposit-immediate-revenue-v1");
    expect(RINOVYX_COMMISSION_POLICY_V7_TERMS_DIGEST).toBe(
      "322047a9aa94a331719a53303f8d4526500df899ddbb7e8d69c65a81cefdfdcc"
    );
    expect(RINOVYX_COMMISSION_POLICY_V7_TERMS).toContain("پس از دریافت و تأیید پرداخت، این مبلغ همان موقع درآمد RINOVYX است");
  });

  it("states the simple buyer-seller agreement and seller-confirmed deposit refund", () => {
    expect(RINOVYX_COMMISSION_POLICY_V7_TERMS).toContain("خریدار و فروشنده خودشان");
    expect(RINOVYX_COMMISSION_POLICY_V7_TERMS).toContain("فروشنده دریافت کالای مرجوعی را تأیید کند");
    expect(RINOVYX_COMMISSION_POLICY_V7_TERMS).toContain("بیعانه ۷٪ را به خریدار بازمی‌گرداند");
    expect(RINOVYX_COMMISSION_POLICY_V7_TERMS).not.toContain("۲ ساعت");
    expect(RINOVYX_COMMISSION_POLICY_V7_TERMS).not.toContain("۷۲ ساعت");
    expect(RINOVYX_COMMISSION_POLICY_V7_TERMS).not.toContain("تسویه کمیسیون");
    expect(RINOVYX_COMMISSION_POLICY_V7_TERMS).not.toContain("داوری اختلاف");
  });

  it("publishes exactly eight uniform 7% policy rates without changing old policies", () => {
    for (const category of categories) {
      expect(migration).toContain(`('rinovyx-buyer-deposit-immediate-revenue-v1', '${category}', 700)`);
    }
    expect(migration.match(/'rinovyx-buyer-deposit-immediate-revenue-v1', '[a-z_]+', 700/g)).toHaveLength(8);
    expect(migration).toContain("INSERT INTO public.rinovyx_commission_policy_versions");
    expect(migration).toContain("INSERT INTO public.rinovyx_deposit_contract_versions");
    const contractSnapshot = migration.match(/\$terms\$([\s\S]*?)\$terms\$/u)?.[1];
    expect(contractSnapshot).toBe(RINOVYX_COMMISSION_POLICY_V7_TERMS);
    expect(createHash("sha256").update(contractSnapshot ?? "", "utf8").digest("hex"))
      .toBe(RINOVYX_COMMISSION_POLICY_V7_TERMS_DIGEST);
    expect(migration).toContain("'rinovyx-seller-deposit-immediate-v1'");
    expect(migration).toContain("'322047a9aa94a331719a53303f8d4526500df899ddbb7e8d69c65a81cefdfdcc'");
    expect(migration).not.toMatch(/UPDATE public\.rinovyx_commission_policy_versions|DELETE FROM public\.rinovyx_commission_policy_versions/);
    expect(migration).toContain("forward-only");
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.rinovyx_record_delivery_notice(uuid, text)");
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.rinovyx_submit_buyer_delivery_response(bytea, text, text)");
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.rinovyx_auto_confirm_expired_delivery_windows(integer)");
    expect(migration).toContain("REVOKE EXECUTE ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer)");
  });
});
