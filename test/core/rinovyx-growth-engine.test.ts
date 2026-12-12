import { describe, expect, it } from "vitest";
import {
  buildRinovyxGrowthUrl, buildRinovyxShareText, createRinovyxGrowthCode,
  createRinovyxQrPayload, createRinovyxQrSvg, hashRinovyxVisitorKey, isRinovyxReferralEligible,
  parseRinovyxGrowthTouch, recordRinovyxAttribution
} from "../../src/core/rinovyx-growth-engine.js";

const tenantId = "00000000-0000-4000-8000-000000000001";
const buyerId = "00000000-0000-4000-8000-000000000002";
const referrerId = "00000000-0000-4000-8000-000000000003";
const visitorKey = "a".repeat(64);
const eventId = "00000000-0000-4000-8000-000000000005";
const code = "ABCDEFGHJKLMNPQR";

describe("RINOVYX Growth Engine primitives", () => {
  it("creates high-entropy URL-safe codes and hashes visitor keys", () => {
    expect(createRinovyxGrowthCode()).toMatch(/^[A-F0-9]{24}$/u);
    expect(createRinovyxGrowthCode()).not.toBe(createRinovyxGrowthCode());
    expect(hashRinovyxVisitorKey(visitorKey)).toMatch(/^[a-f0-9]{64}$/u);
    expect(() => hashRinovyxVisitorKey("short")).toThrow(/visitor key/i);
    expect(() => createRinovyxGrowthCode(13)).toThrow(/random bytes/i);
  });

  it("builds storefront-host-aware public store, product and invitation links only on HTTPS", () => {
    const common = { tenantId, storeSlug: "blue-house", channel: "seller_social" as const };
    expect(buildRinovyxGrowthUrl({ ...common, kind: "store" }, "https://rinovyx.ir", code))
      .toContain("https://blue-house.rinovyx.ir/?rvx_ref=");
    expect(buildRinovyxGrowthUrl({ ...common, kind: "customer_invite", channel: "customer_referral" }, "https://rinovyx.ir", code))
      .toContain("https://blue-house.rinovyx.ir/?rvx_ref=");
    expect(buildRinovyxGrowthUrl({ ...common, kind: "seller_invite", channel: "seller_referral" }, "https://rinovyx.ir", code))
      .toContain("https://rinovyx.ir/seller/invite?rvx_store=blue-house&rvx_ref=");
    expect(buildRinovyxGrowthUrl({ ...common, kind: "seller_invite", channel: "seller_referral" }, "https://rinovyx.ir", code)).not.toContain("rvx_by=");
    expect(() => buildRinovyxGrowthUrl({ ...common, kind: "customer_invite" }, "https://rinovyx.ir", code))
      .toThrow(/Invalid growth-link input/u);
    expect(() => buildRinovyxGrowthUrl({ ...common, kind: "seller_invite" }, "https://rinovyx.ir", code))
      .toThrow(/Invalid growth-link input/u);
    expect(() => buildRinovyxGrowthUrl({ ...common, kind: "store" }, "http://rinovyx.ir", code)).toThrow(/HTTPS/u);
    expect(buildRinovyxGrowthUrl({ ...common, kind: "product", productId: buyerId }, "https://rinovyx.ir", code))
      .toContain("#product-00000000-0000-4000-8000-000000000002");
  });

  it("returns a safe QR payload and share copy without exposing visitor data", () => {
    const url = buildRinovyxGrowthUrl({
      tenantId, storeSlug: "blue-house", kind: "store", channel: "offline_qr"
    }, "https://rinovyx.ir", code);
    expect(createRinovyxQrPayload(url)).toEqual({ format: "url", value: url });
    const svg = createRinovyxQrSvg(url);
    expect(svg).toContain("<svg xmlns=\"http://www.w3.org/2000/svg\"");
    expect(svg).toContain("shape-rendering=\"crispEdges\"");
    expect(svg).toMatch(/<path d="M[0-9 ]/u);
    expect(svg).not.toContain(url);
    expect(buildRinovyxShareText("خانه آبی", url)).toContain("خانه آبی");
    expect(() => createRinovyxQrPayload("javascript:alert(1)")).toThrow();
  });

  it("keeps first touch, updates last eligible touch, and deduplicates events", () => {
    const first = parseRinovyxGrowthTouch({
      eventId, visitorKey, tenantId, channel: "seller_social", referralCode: code,
      referrerId, occurredAt: new Date("2026-12-12T10:00:00Z")
    });
    const second = parseRinovyxGrowthTouch({
      eventId: "00000000-0000-4000-8000-000000000006", visitorKey, tenantId,
      channel: "customer_referral", occurredAt: new Date("2026-12-12T11:00:00Z")
    });
    const state = recordRinovyxAttribution(null, first);
    const updated = recordRinovyxAttribution(state, second);
    const direct = parseRinovyxGrowthTouch({
      eventId: "00000000-0000-4000-8000-000000000007", visitorKey, tenantId,
      channel: "direct", occurredAt: new Date("2026-12-12T12:00:00Z")
    });
    const afterDirect = recordRinovyxAttribution(updated, direct);
    expect(updated.firstTouch).toEqual(first);
    expect(updated.lastNonDirectTouch).toEqual(second);
    expect(afterDirect.lastNonDirectTouch).toEqual(second);
    const directFirst = recordRinovyxAttribution(null, direct);
    expect(directFirst.lastNonDirectTouch).toBeNull();
    expect(recordRinovyxAttribution(updated, second)).toBe(updated);
    expect(() => recordRinovyxAttribution(updated, { ...second, tenantId: buyerId }))
      .toThrow(/tenant or visitor boundaries/i);
  });

  it("does not award referral credit for self-referrals, unpaid, pending or refunded orders", () => {
    const base = { referrerId, buyerId, orderStatus: "completed", paymentVerified: true, refunded: false };
    expect(isRinovyxReferralEligible(base)).toBe(true);
    expect(isRinovyxReferralEligible({ ...base, buyerId: referrerId })).toBe(false);
    expect(isRinovyxReferralEligible({ ...base, paymentVerified: false })).toBe(false);
    expect(isRinovyxReferralEligible({ ...base, refunded: true })).toBe(false);
    expect(isRinovyxReferralEligible({ ...base, orderStatus: "pending" })).toBe(false);
  });
});
