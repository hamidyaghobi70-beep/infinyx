import { describe, expect, it } from "vitest";
import {
  BuyerWalletLedgerError,
  emptyBuyerWallet,
  reduceBuyerWallet,
  type BuyerWalletEvent
} from "../../src/wallet/buyer-wallet-ledger.js";

const grant: BuyerWalletEvent = {
  type: "credit_granted", eventId: "evt-grant-00000001",
  idempotencyKey: "grant-key-00000001", amountMinorUnits: "70000",
  currencyCode: "IRR", currencyMinorUnitExponent: 0,
  sourceType: "platform_fee_refund", sourceReference: "refund-case-0001",
  policyVersion: "buyer-remedy-v1", occurredAt: "2026-12-24T10:00:00.000Z"
};
const reserve: BuyerWalletEvent = {
  type: "credit_reserved", eventId: "evt-reserve-000001",
  idempotencyKey: "reserve-key-000001", reservationId: "reservation-0001",
  orderId: "order-0001", amountMinorUnits: "30000",
  feeQuoteMinorUnits: "50000", quoteDigest: "a".repeat(64),
  occurredAt: "2026-12-24T10:01:00.000Z"
};

describe("RINOVYX buyer wallet ledger", () => {
  it("starts with zero available IRR credit", () => {
    expect(emptyBuyerWallet()).toMatchObject({
      currencyCode: "IRR", currencyMinorUnitExponent: 0,
      totalGrantedMinorUnits: "0", totalRedeemedMinorUnits: "0",
      reservedMinorUnits: "0", availableMinorUnits: "0"
    });
  });

  it("grants only source-linked, non-expiring platform fee refund credit", () => {
    expect(reduceBuyerWallet([grant])).toMatchObject({
      totalGrantedMinorUnits: "70000", availableMinorUnits: "70000",
      totalRedeemedMinorUnits: "0"
    });
  });

  it("reserves credit and prevents concurrent double spending", () => {
    expect(reduceBuyerWallet([grant, reserve])).toMatchObject({
      reservedMinorUnits: "30000", availableMinorUnits: "40000",
      activeReservations: 1
    });
    const second: BuyerWalletEvent = {
      ...reserve, eventId: "evt-reserve-000002",
      idempotencyKey: "reserve-key-000002",
      reservationId: "reservation-0002", orderId: "order-0002",
      amountMinorUnits: "50000"
    };
    expect(() => reduceBuyerWallet([grant, reserve, second])).toThrow(
      expect.objectContaining({ code: "insufficient_available_credit" })
    );
  });

  it("releases an unused reservation without changing granted credit", () => {
    const released: BuyerWalletEvent = {
      type: "credit_reservation_released", eventId: "evt-release-0001",
      idempotencyKey: "release-key-00001", reservationId: "reservation-0001",
      amountMinorUnits: "30000", occurredAt: "2026-12-24T10:02:00.000Z"
    };
    expect(reduceBuyerWallet([grant, reserve, released])).toMatchObject({
      totalGrantedMinorUnits: "70000", reservedMinorUnits: "0",
      availableMinorUnits: "70000", activeReservations: 0
    });
  });

  it("captures a reservation only for the same order and exact reserved amount", () => {
    const redeemed: BuyerWalletEvent = {
      type: "credit_redeemed", eventId: "evt-redeem-0001",
      idempotencyKey: "redeem-key-00001", reservationId: "reservation-0001",
      orderId: "order-0001", amountMinorUnits: "30000",
      occurredAt: "2026-12-24T10:03:00.000Z"
    };
    expect(reduceBuyerWallet([grant, reserve, redeemed])).toMatchObject({
      totalGrantedMinorUnits: "70000", totalRedeemedMinorUnits: "30000",
      reservedMinorUnits: "0", availableMinorUnits: "40000"
    });
    const wrongOrder = { ...redeemed, eventId: "evt-redeem-0002",
      idempotencyKey: "redeem-key-00002", orderId: "order-0002" };
    expect(() => reduceBuyerWallet([grant, reserve, wrongOrder])).toThrow(
      expect.objectContaining({ code: "reservation_order_mismatch" })
    );
  });

  it("rejects duplicate grant sources and idempotency keys", () => {
    const duplicateGrant = { ...grant, eventId: "evt-grant-00000002",
      idempotencyKey: "grant-key-00000002" };
    expect(() => reduceBuyerWallet([grant, duplicateGrant])).toThrow(
      expect.objectContaining({ code: "duplicate_grant_source" })
    );
    const duplicateKey = { ...reserve, eventId: "evt-reserve-000002",
      idempotencyKey: grant.idempotencyKey };
    expect(() => reduceBuyerWallet([grant, duplicateKey])).toThrow(
      expect.objectContaining({ code: "duplicate_idempotency_key" })
    );
  });

  it("rejects malformed, non-IRR, expired or unlinked grants", () => {
    expect(() => reduceBuyerWallet([{ ...grant, amountMinorUnits: "0" }])).toThrow(BuyerWalletLedgerError);
    expect(() => reduceBuyerWallet([{ ...grant, currencyCode: "USD" } as BuyerWalletEvent])).toThrow(BuyerWalletLedgerError);
    expect(() => reduceBuyerWallet([{ ...grant, sourceType: "wallet_topup" } as BuyerWalletEvent])).toThrow(BuyerWalletLedgerError);
    expect(() => reduceBuyerWallet([{ ...grant, occurredAt: "not-a-date" }])).toThrow(BuyerWalletLedgerError);
  });

  it("does not allow redemption to exceed the fee quote or consume a reservation twice", () => {
    const tooMuch = { ...reserve, amountMinorUnits: "60000" };
    expect(() => reduceBuyerWallet([grant, tooMuch])).toThrow(BuyerWalletLedgerError);
    const redeemed: BuyerWalletEvent = {
      type: "credit_redeemed", eventId: "evt-redeem-0001",
      idempotencyKey: "redeem-key-00001", reservationId: "reservation-0001",
      orderId: "order-0001", amountMinorUnits: "30000",
      occurredAt: "2026-12-24T10:03:00.000Z"
    };
    const duplicate = { ...redeemed, eventId: "evt-redeem-0002",
      idempotencyKey: "redeem-key-00002" };
    expect(() => reduceBuyerWallet([grant, reserve, redeemed, duplicate])).toThrow(
      expect.objectContaining({ code: "reservation_already_resolved" })
    );
  });
});
