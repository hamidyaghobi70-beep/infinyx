import { describe, expect, it } from "vitest";
import {
  createRinovyxOrderAttributionSnapshot,
  createRinovyxReferralAttribution,
  isRinovyxOrderWithinAttributionWindow,
  RinovyxAttributionError,
  RINOVYX_ATTRIBUTION_WINDOW_MS
} from "../../src/core/rinovyx-attribution.js";

const start = Date.UTC(2026, 0, 1, 12);
const referral = () => createRinovyxReferralAttribution({
  attributionId: "attr-1", tenantId: "store-1", customerId: "customer-1",
  referralId: "referral-1", referredAtEpochMs: start
});

describe("RINOVYX 30-day referral attribution", () => {
  it("sets an exact 30 elapsed-day window from the verified referral time", () => {
    expect(referral()).toMatchObject({
      attributedAtEpochMs: start,
      expiresAtEpochMs: start + RINOVYX_ATTRIBUTION_WINDOW_MS
    });
  });

  it("includes the referral instant and excludes the exact expiry instant", () => {
    const attribution = referral();
    expect(isRinovyxOrderWithinAttributionWindow(attribution, start)).toBe(true);
    expect(isRinovyxOrderWithinAttributionWindow(
      attribution, attribution.expiresAtEpochMs - 1
    )).toBe(true);
    expect(isRinovyxOrderWithinAttributionWindow(
      attribution, attribution.expiresAtEpochMs
    )).toBe(false);
  });

  it("does not attribute orders before referral or after expiry", () => {
    const attribution = referral();
    expect(isRinovyxOrderWithinAttributionWindow(attribution, start - 1)).toBe(false);
    expect(isRinovyxOrderWithinAttributionWindow(
      attribution, attribution.expiresAtEpochMs + 1
    )).toBe(false);
  });

  it("freezes referral provenance and the order timestamp into an immutable snapshot", () => {
    const snapshot = createRinovyxOrderAttributionSnapshot({
      attribution: referral(), orderCreatedAtEpochMs: start + 60_000
    });
    expect(snapshot).toMatchObject({
      attributionId: "attr-1", tenantId: "store-1", customerId: "customer-1",
      referralId: "referral-1", orderCreatedAtEpochMs: start + 60_000,
      attributionExpiresAtEpochMs: start + RINOVYX_ATTRIBUTION_WINDOW_MS
    });
    expect(Object.isFrozen(snapshot)).toBe(true);
  });

  it("does not create an order snapshot outside the referral window", () => {
    const attribution = referral();
    expect(createRinovyxOrderAttributionSnapshot({
      attribution, orderCreatedAtEpochMs: attribution.expiresAtEpochMs
    })).toBeNull();
  });

  it("allows a genuinely new referral to create a separate window without mutating history", () => {
    const original = referral();
    const renewed = createRinovyxReferralAttribution({
      attributionId: "attr-2", tenantId: "store-1", customerId: "customer-1",
      referralId: "referral-2", referredAtEpochMs: start + 45 * 24 * 60 * 60 * 1000
    });
    expect(original.expiresAtEpochMs).toBe(start + RINOVYX_ATTRIBUTION_WINDOW_MS);
    expect(renewed.attributedAtEpochMs).toBeGreaterThan(original.expiresAtEpochMs);
    expect(renewed.attributionId).not.toBe(original.attributionId);
  });

  it("rejects malformed or tampered attribution records", () => {
    const invalid = { ...referral(), expiresAtEpochMs: start + 31 * 24 * 60 * 60 * 1000 };
    expect(() => isRinovyxOrderWithinAttributionWindow(invalid, start + 1))
      .toThrowError(RinovyxAttributionError);
  });

  it("rejects invalid identities and timestamps", () => {
    expect(() => createRinovyxReferralAttribution({
      attributionId: "", tenantId: "store-1", customerId: "customer-1",
      referralId: "referral-1", referredAtEpochMs: start
    })).toThrowError(RinovyxAttributionError);
    expect(() => isRinovyxOrderWithinAttributionWindow(referral(), Number.NaN))
      .toThrowError(RinovyxAttributionError);
  });
});
