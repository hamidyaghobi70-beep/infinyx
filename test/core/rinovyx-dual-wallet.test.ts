import { describe, expect, it } from "vitest";
import {
  rebuildRinovyxDualWalletSnapshot,
  RinovyxDualWalletError,
  type RinovyxWalletEvent
} from "../../src/core/rinovyx-dual-wallet.js";

const buyer = "buyer-1";
const seller = "seller-1";
const otherSeller = "seller-2";
const currency = "IRR";
const at = "2027-01-01T10:00:00.000Z";

function event<T extends RinovyxWalletEvent>(value: T): T { return value; }
function grant(id: string, amount: string, sourceReference = `grant-source-${id}`): RinovyxWalletEvent {
  return event({ type: "buyer_credit_granted", eventId: id, idempotencyKey: id,
    buyerUserId: buyer, currencyCode: currency, amountMinorUnits: amount,
    source: "rinovyx", sourceReference, occurredAt: at });
}
function reserve(id: string, reservationId: string, orderId: string, amount: string,
  sellerTenantId = seller, buyerUserId = buyer): RinovyxWalletEvent {
  return event({ type: "buyer_credit_reserved", eventId: id, idempotencyKey: id,
    reservationId, buyerUserId, sellerTenantId, orderId, currencyCode: currency,
    amountMinorUnits: amount, occurredAt: at });
}
function redeem(id: string, reservationId: string, orderId: string, amount: string,
  sellerTenantId = seller, buyerUserId = buyer): RinovyxWalletEvent {
  return event({ type: "buyer_credit_redeemed", eventId: id, idempotencyKey: id,
    reservationId, buyerUserId, sellerTenantId, orderId, currencyCode: currency,
    amountMinorUnits: amount, occurredAt: at });
}
function release(id: string, reservationId: string, orderId: string, amount: string,
  sellerTenantId = seller, buyerUserId = buyer): RinovyxWalletEvent {
  return event({ type: "buyer_credit_released", eventId: id, idempotencyKey: id,
    reservationId, buyerUserId, sellerTenantId, orderId, currencyCode: currency,
    amountMinorUnits: amount, occurredAt: at });
}

describe("RINOVYX dual-wallet projection core", () => {
  it("keeps RINOVYX buyer credit separate from seller cash and records seller redemption receivable", () => {
    const events: RinovyxWalletEvent[] = [
      grant("grant-1", "200000"),
      reserve("reserve-1", "reservation-1", "order-1", "200000"),
      redeem("redeem-1", "reservation-1", "order-1", "200000"),
      event({ type: "seller_commission_assessed", eventId: "commission-1", idempotencyKey: "commission-1",
        sellerTenantId: seller, orderId: "order-1", currencyCode: currency,
        amountMinorUnits: "140000", occurredAt: at })
    ];
    expect(rebuildRinovyxDualWalletSnapshot(events, buyer, seller, currency)).toMatchObject({
      buyerCreditAvailableMinorUnits: "0",
      buyerCreditReservedMinorUnits: "0",
      buyerAssessedDebtMinorUnits: "0",
      sellerCommissionDebtMinorUnits: "140000",
      sellerCreditRedemptionReceivableMinorUnits: "200000",
      newOrdersBlocked: false,
      lastEventId: "commission-1"
    });
  });

  it("treats buyer credit as global across sellers while keeping each seller receivable isolated", () => {
    const events: RinovyxWalletEvent[] = [
      grant("grant-2", "300000"),
      reserve("reserve-other", "reservation-other", "order-other", "100000", otherSeller),
      redeem("redeem-other", "reservation-other", "order-other", "100000", otherSeller)
    ];
    expect(rebuildRinovyxDualWalletSnapshot(events, buyer, seller, currency)).toMatchObject({
      buyerCreditAvailableMinorUnits: "200000",
      buyerCreditReservedMinorUnits: "0",
      sellerCreditRedemptionReceivableMinorUnits: "0"
    });
    expect(rebuildRinovyxDualWalletSnapshot(events, buyer, otherSeller, currency))
      .toMatchObject({ sellerCreditRedemptionReceivableMinorUnits: "100000" });
  });

  it("applies only explicitly authorized credit to assessed buyer debt and blocks new orders on residual debt", () => {
    const events: RinovyxWalletEvent[] = [
      grant("grant-3", "100000"),
      event({ type: "buyer_debt_assessed", eventId: "debt-1", idempotencyKey: "debt-1",
        buyerUserId: buyer, currencyCode: currency, amountMinorUnits: "250000",
        creditAppliedMinorUnits: "100000", caseId: "case-1", occurredAt: at })
    ];
    expect(rebuildRinovyxDualWalletSnapshot(events, buyer, seller, currency)).toMatchObject({
      buyerCreditAvailableMinorUnits: "0",
      buyerAssessedDebtMinorUnits: "150000",
      newOrdersBlocked: true
    });
  });

  it("allows a zero credit application without converting it into a wallet debit", () => {
    const events: RinovyxWalletEvent[] = [
      event({ type: "buyer_debt_assessed", eventId: "debt-2", idempotencyKey: "debt-2",
        buyerUserId: buyer, currencyCode: currency, amountMinorUnits: "10000",
        creditAppliedMinorUnits: "0", caseId: "case-2", occurredAt: at })
    ];
    expect(rebuildRinovyxDualWalletSnapshot(events, buyer, seller, currency).buyerAssessedDebtMinorUnits).toBe("10000");
  });

  it("releases unredeemed reservations back to buyer credit", () => {
    const events: RinovyxWalletEvent[] = [
      grant("grant-4", "50000"),
      reserve("reserve-2", "reservation-2", "order-2", "30000"),
      release("release-2", "reservation-2", "order-2", "30000")
    ];
    expect(rebuildRinovyxDualWalletSnapshot(events, buyer, seller, currency)).toMatchObject({
      buyerCreditAvailableMinorUnits: "50000",
      buyerCreditReservedMinorUnits: "0"
    });
  });

  it("settles a seller redemption receivable without changing commission debt", () => {
    const events: RinovyxWalletEvent[] = [
      grant("grant-5", "80000"),
      reserve("reserve-3", "reservation-3", "order-3", "80000"),
      redeem("redeem-3", "reservation-3", "order-3", "80000"),
      event({ type: "seller_commission_assessed", eventId: "commission-3", idempotencyKey: "commission-3",
        sellerTenantId: seller, orderId: "order-3", currencyCode: currency,
        amountMinorUnits: "140000", occurredAt: at }),
      event({ type: "seller_redemption_settled", eventId: "payout-3", idempotencyKey: "payout-3",
        sellerTenantId: seller, orderId: "order-3", currencyCode: currency,
        amountMinorUnits: "80000", settlementReference: "manual-ref-3", occurredAt: at })
    ];
    expect(rebuildRinovyxDualWalletSnapshot(events, buyer, seller, currency)).toMatchObject({
      sellerCommissionDebtMinorUnits: "140000",
      sellerCreditRedemptionReceivableMinorUnits: "0"
    });
  });

  it("rejects duplicate idempotency keys and over-redemption", () => {
    const duplicate = [grant("grant-6", "100"), event({
      type: "buyer_credit_granted", eventId: "grant-7", idempotencyKey: "grant-6",
      buyerUserId: buyer, currencyCode: currency, amountMinorUnits: "100",
      source: "rinovyx", sourceReference: "grant-source-7", occurredAt: at
    })];
    expect(() => rebuildRinovyxDualWalletSnapshot(duplicate, buyer, seller, currency))
      .toThrowError(new RinovyxDualWalletError("duplicate_idempotency_key"));

    const overdraw: RinovyxWalletEvent[] = [
      grant("grant-8", "100"),
      reserve("reserve-4", "reservation-4", "order-4", "100"),
      redeem("redeem-4", "reservation-4", "order-4", "101")
    ];
    expect(() => rebuildRinovyxDualWalletSnapshot(overdraw, buyer, seller, currency))
      .toThrowError(new RinovyxDualWalletError("buyer_credit_reservation_insufficient"));
  });

  it("rejects duplicate grants for the same buyer and source reference", () => {
    const events = [grant("grant-9", "100", "remedy-case-9"), grant("grant-10", "100", "remedy-case-9")];
    expect(() => rebuildRinovyxDualWalletSnapshot(events, buyer, seller, currency))
      .toThrowError(new RinovyxDualWalletError("duplicate_grant_source"));
  });

  it("binds every redemption and release to one exact reservation identity", () => {
    const wrongTenant: RinovyxWalletEvent[] = [
      grant("grant-11", "100"),
      reserve("reserve-5", "reservation-5", "order-5", "100", seller),
      redeem("redeem-5", "reservation-5", "order-5", "100", otherSeller)
    ];
    expect(() => rebuildRinovyxDualWalletSnapshot(wrongTenant, buyer, seller, currency))
      .toThrowError(new RinovyxDualWalletError("reservation_identity_mismatch"));

    const missing: RinovyxWalletEvent[] = [
      redeem("redeem-orphan", "missing-reservation", "order-orphan", "1")
    ];
    expect(() => rebuildRinovyxDualWalletSnapshot(missing, buyer, seller, currency))
      .toThrowError(new RinovyxDualWalletError("reservation_not_found"));
  });

  it("rejects duplicate reservation IDs and release identity mismatches", () => {
    const duplicateReservation: RinovyxWalletEvent[] = [
      grant("grant-reservation-duplicate", "100"),
      reserve("reserve-duplicate-a", "reservation-duplicate", "order-duplicate", "40"),
      reserve("reserve-duplicate-b", "reservation-duplicate", "order-duplicate", "60")
    ];
    expect(() => rebuildRinovyxDualWalletSnapshot(duplicateReservation, buyer, seller, currency))
      .toThrowError(new RinovyxDualWalletError("duplicate_reservation"));

    const wrongRelease: RinovyxWalletEvent[] = [
      grant("grant-release-mismatch", "100"),
      reserve("reserve-release-mismatch", "reservation-release-mismatch", "order-release", "100"),
      release("release-mismatch", "reservation-release-mismatch", "order-release", "100", otherSeller)
    ];
    expect(() => rebuildRinovyxDualWalletSnapshot(wrongRelease, buyer, seller, currency))
      .toThrowError(new RinovyxDualWalletError("reservation_identity_mismatch"));
  });

  it("supports multiple reservations for one order without cross-consuming them", () => {
    const events: RinovyxWalletEvent[] = [
      grant("grant-12", "100"),
      reserve("reserve-a", "reservation-a", "order-6", "40"),
      reserve("reserve-b", "reservation-b", "order-6", "60"),
      redeem("redeem-a", "reservation-a", "order-6", "40"),
      release("release-b", "reservation-b", "order-6", "60")
    ];
    expect(rebuildRinovyxDualWalletSnapshot(events, buyer, seller, currency)).toMatchObject({
      buyerCreditAvailableMinorUnits: "60",
      buyerCreditReservedMinorUnits: "0",
      sellerCreditRedemptionReceivableMinorUnits: "40"
    });
  });

  it("rejects duplicate buyer debt cases and settlement references", () => {
    const duplicateCase: RinovyxWalletEvent[] = [
      event({ type: "buyer_debt_assessed", eventId: "debt-a", idempotencyKey: "debt-a",
        buyerUserId: buyer, currencyCode: currency, amountMinorUnits: "10",
        creditAppliedMinorUnits: "0", caseId: "case-duplicate", occurredAt: at }),
      event({ type: "buyer_debt_assessed", eventId: "debt-b", idempotencyKey: "debt-b",
        buyerUserId: buyer, currencyCode: currency, amountMinorUnits: "10",
        creditAppliedMinorUnits: "0", caseId: "case-duplicate", occurredAt: at })
    ];
    expect(() => rebuildRinovyxDualWalletSnapshot(duplicateCase, buyer, seller, currency))
      .toThrowError(new RinovyxDualWalletError("duplicate_buyer_debt_case"));

    const duplicateSettlement: RinovyxWalletEvent[] = [
      event({ type: "buyer_debt_assessed", eventId: "debt-c", idempotencyKey: "debt-c",
        buyerUserId: buyer, currencyCode: currency, amountMinorUnits: "20",
        creditAppliedMinorUnits: "0", caseId: "case-settle", occurredAt: at }),
      event({ type: "buyer_debt_settled", eventId: "debt-settle-a", idempotencyKey: "debt-settle-a",
        buyerUserId: buyer, currencyCode: currency, amountMinorUnits: "10",
        settlementReference: "buyer-settlement-1", occurredAt: at }),
      event({ type: "buyer_debt_settled", eventId: "debt-settle-b", idempotencyKey: "debt-settle-b",
        buyerUserId: buyer, currencyCode: currency, amountMinorUnits: "10",
        settlementReference: "buyer-settlement-1", occurredAt: at })
    ];
    expect(() => rebuildRinovyxDualWalletSnapshot(duplicateSettlement, buyer, seller, currency))
      .toThrowError(new RinovyxDualWalletError("duplicate_buyer_debt_settlement"));
  });

  it("rejects duplicate seller redemption settlement references", () => {
    const events: RinovyxWalletEvent[] = [
      grant("grant-13", "100"),
      reserve("reserve-13", "reservation-13", "order-13", "100"),
      redeem("redeem-13", "reservation-13", "order-13", "100"),
      event({ type: "seller_redemption_settled", eventId: "settle-a", idempotencyKey: "settle-a",
        sellerTenantId: seller, orderId: "order-13", currencyCode: currency,
        amountMinorUnits: "50", settlementReference: "seller-settlement-13", occurredAt: at }),
      event({ type: "seller_redemption_settled", eventId: "settle-b", idempotencyKey: "settle-b",
        sellerTenantId: seller, orderId: "order-13", currencyCode: currency,
        amountMinorUnits: "50", settlementReference: "seller-settlement-13", occurredAt: at })
    ];
    expect(() => rebuildRinovyxDualWalletSnapshot(events, buyer, seller, currency))
      .toThrowError(new RinovyxDualWalletError("duplicate_seller_redemption_settlement"));
  });

  it("rejects duplicate commission assessment and cross-order reversal", () => {
    const duplicateAssessment: RinovyxWalletEvent[] = [
      event({ type: "seller_commission_assessed", eventId: "commission-a", idempotencyKey: "commission-a",
        sellerTenantId: seller, orderId: "order-14", currencyCode: currency,
        amountMinorUnits: "7", occurredAt: at }),
      event({ type: "seller_commission_assessed", eventId: "commission-b", idempotencyKey: "commission-b",
        sellerTenantId: seller, orderId: "order-14", currencyCode: currency,
        amountMinorUnits: "7", occurredAt: at })
    ];
    expect(() => rebuildRinovyxDualWalletSnapshot(duplicateAssessment, buyer, seller, currency))
      .toThrowError(new RinovyxDualWalletError("seller_commission_assessment_duplicate"));

    const mismatchedReversal: RinovyxWalletEvent[] = [
      event({ type: "seller_commission_assessed", eventId: "commission-c", idempotencyKey: "commission-c",
        sellerTenantId: seller, orderId: "order-15", currencyCode: currency,
        amountMinorUnits: "70", occurredAt: at }),
      event({ type: "seller_commission_reversed", eventId: "reverse-c", idempotencyKey: "reverse-c",
        sellerTenantId: seller, orderId: "order-other", currencyCode: currency,
        amountMinorUnits: "10", originalAssessmentEventId: "commission-c", reversalReference: "return-case-15", occurredAt: at })
    ];
    expect(() => rebuildRinovyxDualWalletSnapshot(mismatchedReversal, buyer, seller, currency))
      .toThrowError(new RinovyxDualWalletError("seller_commission_reversal_identity_mismatch"));
  });

  it("rejects duplicate commission reversal references", () => {
    const events: RinovyxWalletEvent[] = [
      event({ type: "seller_commission_assessed", eventId: "commission-reversal-base", idempotencyKey: "commission-reversal-base",
        sellerTenantId: seller, orderId: "order-reversal", currencyCode: currency,
        amountMinorUnits: "100", occurredAt: at }),
      event({ type: "seller_commission_reversed", eventId: "commission-reversal-a", idempotencyKey: "commission-reversal-a",
        sellerTenantId: seller, orderId: "order-reversal", currencyCode: currency,
        amountMinorUnits: "20", originalAssessmentEventId: "commission-reversal-base",
        reversalReference: "return-case-reversal", occurredAt: at }),
      event({ type: "seller_commission_reversed", eventId: "commission-reversal-b", idempotencyKey: "commission-reversal-b",
        sellerTenantId: seller, orderId: "order-reversal", currencyCode: currency,
        amountMinorUnits: "20", originalAssessmentEventId: "commission-reversal-base",
        reversalReference: "return-case-reversal", occurredAt: at })
    ];
    expect(() => rebuildRinovyxDualWalletSnapshot(events, buyer, seller, currency))
      .toThrowError(new RinovyxDualWalletError("duplicate_commission_reversal"));
  });

  it("rejects malformed runtime payloads and unknown event types", () => {
    const malformed = [
      null,
      { type: "unknown_event", eventId: "unknown", idempotencyKey: "unknown",
        currencyCode: currency, amountMinorUnits: "1", occurredAt: at },
      { type: "buyer_credit_granted", eventId: "bad-date", idempotencyKey: "bad-date",
        buyerUserId: buyer, currencyCode: currency, amountMinorUnits: "1",
        source: "rinovyx", sourceReference: "bad-date", occurredAt: 123 },
      { type: "buyer_credit_granted", eventId: "bad-source", idempotencyKey: "bad-source",
        buyerUserId: "another-buyer", currencyCode: currency, amountMinorUnits: "1",
        source: "seller", sourceReference: "bad-source", occurredAt: at }
    ] as unknown as RinovyxWalletEvent[];
    malformed.push({
      type: "buyer_credit_granted", eventId: "foreign-invalid-source", idempotencyKey: "foreign-invalid-source",
      buyerUserId: "another-buyer", currencyCode: currency, amountMinorUnits: "1",
      source: "seller", sourceReference: "invalid-source", occurredAt: at
    } as unknown as RinovyxWalletEvent);
    for (const item of malformed) {
      expect(() => rebuildRinovyxDualWalletSnapshot([item], buyer, seller, currency))
        .toThrowError(new RinovyxDualWalletError("invalid_event"));
    }
  });

  it("rejects invalid money and currency payloads", () => {
    const malformed = [
      { type: "buyer_credit_granted", eventId: "zero-amount", idempotencyKey: "zero-amount",
        buyerUserId: buyer, currencyCode: currency, amountMinorUnits: "0",
        source: "rinovyx", sourceReference: "zero-amount", occurredAt: at },
      { type: "buyer_credit_granted", eventId: "bad-currency", idempotencyKey: "bad-currency",
        buyerUserId: buyer, currencyCode: "IR", amountMinorUnits: "10",
        source: "rinovyx", sourceReference: "bad-currency", occurredAt: at },
      { type: "buyer_credit_reserved", eventId: "blank-reservation", idempotencyKey: "blank-reservation",
        reservationId: "", buyerUserId: buyer, sellerTenantId: seller, orderId: "order-invalid",
        currencyCode: currency, amountMinorUnits: "10", occurredAt: at }
    ] as unknown as RinovyxWalletEvent[];
    for (const item of malformed) {
      expect(() => rebuildRinovyxDualWalletSnapshot([item], buyer, seller, currency))
        .toThrowError(new RinovyxDualWalletError("invalid_event"));
    }
  });

  it("keeps same order IDs isolated across seller tenants", () => {
    const events: RinovyxWalletEvent[] = [
      grant("grant-tenant-isolation", "200"),
      reserve("reserve-tenant-a", "reservation-tenant-a", "shared-order-id", "100", seller),
      reserve("reserve-tenant-b", "reservation-tenant-b", "shared-order-id", "100", otherSeller),
      redeem("redeem-tenant-a", "reservation-tenant-a", "shared-order-id", "100", seller),
      redeem("redeem-tenant-b", "reservation-tenant-b", "shared-order-id", "100", otherSeller),
      event({ type: "seller_redemption_settled", eventId: "settle-tenant-b", idempotencyKey: "settle-tenant-b",
        sellerTenantId: otherSeller, orderId: "shared-order-id", currencyCode: currency,
        amountMinorUnits: "100", settlementReference: "tenant-b-proof", occurredAt: at }),
      event({ type: "seller_redemption_settled", eventId: "settle-tenant-a", idempotencyKey: "settle-tenant-a",
        sellerTenantId: seller, orderId: "shared-order-id", currencyCode: currency,
        amountMinorUnits: "100", settlementReference: "tenant-a-proof", occurredAt: at })
    ];
    expect(rebuildRinovyxDualWalletSnapshot(events, buyer, seller, currency)).toMatchObject({
      sellerCreditRedemptionReceivableMinorUnits: "0"
    });
    expect(rebuildRinovyxDualWalletSnapshot(events, buyer, otherSeller, currency)).toMatchObject({
      sellerCreditRedemptionReceivableMinorUnits: "0"
    });
  });

  it("rejects a decreasing event timestamp", () => {
    const events: RinovyxWalletEvent[] = [
      grant("grant-14", "100"),
      event({ type: "buyer_debt_assessed", eventId: "debt-early", idempotencyKey: "debt-early",
        buyerUserId: buyer, currencyCode: currency, amountMinorUnits: "10",
        creditAppliedMinorUnits: "0", caseId: "case-early", occurredAt: "2027-01-01T09:59:59.000Z" })
    ];
    expect(() => rebuildRinovyxDualWalletSnapshot(events, buyer, seller, currency))
      .toThrowError(new RinovyxDualWalletError("invalid_event"));
  });

  it("rejects reuse of one seller settlement reference across different orders", () => {
    const events: RinovyxWalletEvent[] = [
      grant("grant-global-settlement", "200"),
      reserve("reserve-global-a", "reservation-global-a", "order-global-a", "100"),
      reserve("reserve-global-b", "reservation-global-b", "order-global-b", "100"),
      redeem("redeem-global-a", "reservation-global-a", "order-global-a", "100"),
      redeem("redeem-global-b", "reservation-global-b", "order-global-b", "100"),
      event({ type: "seller_redemption_settled", eventId: "settle-global-a", idempotencyKey: "settle-global-a",
        sellerTenantId: seller, orderId: "order-global-a", currencyCode: currency,
        amountMinorUnits: "50", settlementReference: "same-bank-proof", occurredAt: at }),
      event({ type: "seller_redemption_settled", eventId: "settle-global-b", idempotencyKey: "settle-global-b",
        sellerTenantId: seller, orderId: "order-global-b", currencyCode: currency,
        amountMinorUnits: "50", settlementReference: "same-bank-proof", occurredAt: at })
    ];
    expect(() => rebuildRinovyxDualWalletSnapshot(events, buyer, seller, currency))
      .toThrowError(new RinovyxDualWalletError("duplicate_seller_redemption_settlement"));
  });

  it("rejects reuse of one seller reversal reference across different assessments", () => {
    const events: RinovyxWalletEvent[] = [
      event({ type: "seller_commission_assessed", eventId: "assessment-global-a", idempotencyKey: "assessment-global-a",
        sellerTenantId: seller, orderId: "order-global-a", currencyCode: currency,
        amountMinorUnits: "100", occurredAt: at }),
      event({ type: "seller_commission_assessed", eventId: "assessment-global-b", idempotencyKey: "assessment-global-b",
        sellerTenantId: seller, orderId: "order-global-b", currencyCode: currency,
        amountMinorUnits: "100", occurredAt: at }),
      event({ type: "seller_commission_reversed", eventId: "reversal-global-a", idempotencyKey: "reversal-global-a",
        sellerTenantId: seller, orderId: "order-global-a", currencyCode: currency,
        amountMinorUnits: "10", originalAssessmentEventId: "assessment-global-a",
        reversalReference: "same-return-case", occurredAt: at }),
      event({ type: "seller_commission_reversed", eventId: "reversal-global-b", idempotencyKey: "reversal-global-b",
        sellerTenantId: seller, orderId: "order-global-b", currencyCode: currency,
        amountMinorUnits: "10", originalAssessmentEventId: "assessment-global-b",
        reversalReference: "same-return-case", occurredAt: at })
    ];
    expect(() => rebuildRinovyxDualWalletSnapshot(events, buyer, seller, currency))
      .toThrowError(new RinovyxDualWalletError("duplicate_commission_reversal"));
  });
});
