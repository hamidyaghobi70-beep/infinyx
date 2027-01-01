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
function grant(id: string, amount: string): RinovyxWalletEvent {
  return event({ type: "buyer_credit_granted", eventId: id, idempotencyKey: id,
    buyerUserId: buyer, currencyCode: currency, amountMinorUnits: amount,
    source: "rinovyx", occurredAt: at });
}

describe("RINOVYX dual-wallet projection core", () => {
  it("keeps RINOVYX buyer credit separate from seller cash and records seller redemption receivable", () => {
    const events: RinovyxWalletEvent[] = [
      grant("grant-1", "200000"),
      event({ type: "buyer_credit_reserved", eventId: "reserve-1", idempotencyKey: "reserve-1",
        buyerUserId: buyer, sellerTenantId: seller, orderId: "order-1", currencyCode: currency,
        amountMinorUnits: "200000", occurredAt: at }),
      event({ type: "buyer_credit_redeemed", eventId: "redeem-1", idempotencyKey: "redeem-1",
        buyerUserId: buyer, sellerTenantId: seller, orderId: "order-1", currencyCode: currency,
        amountMinorUnits: "200000", occurredAt: at }),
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
      event({ type: "buyer_credit_reserved", eventId: "reserve-other", idempotencyKey: "reserve-other",
        buyerUserId: buyer, sellerTenantId: otherSeller, orderId: "order-other", currencyCode: currency,
        amountMinorUnits: "100000", occurredAt: at }),
      event({ type: "buyer_credit_redeemed", eventId: "redeem-other", idempotencyKey: "redeem-other",
        buyerUserId: buyer, sellerTenantId: otherSeller, orderId: "order-other", currencyCode: currency,
        amountMinorUnits: "100000", occurredAt: at })
    ];
    expect(rebuildRinovyxDualWalletSnapshot(events, buyer, seller, currency)).toMatchObject({
      buyerCreditAvailableMinorUnits: "200000",
      buyerCreditReservedMinorUnits: "0",
      sellerCreditRedemptionReceivableMinorUnits: "0"
    });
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
      event({ type: "buyer_credit_reserved", eventId: "reserve-2", idempotencyKey: "reserve-2",
        buyerUserId: buyer, sellerTenantId: seller, orderId: "order-2", currencyCode: currency,
        amountMinorUnits: "30000", occurredAt: at }),
      event({ type: "buyer_credit_released", eventId: "release-2", idempotencyKey: "release-2",
        buyerUserId: buyer, sellerTenantId: seller, orderId: "order-2", currencyCode: currency,
        amountMinorUnits: "30000", occurredAt: at })
    ];
    expect(rebuildRinovyxDualWalletSnapshot(events, buyer, seller, currency)).toMatchObject({
      buyerCreditAvailableMinorUnits: "50000",
      buyerCreditReservedMinorUnits: "0"
    });
  });

  it("settles a seller redemption receivable without changing commission debt", () => {
    const events: RinovyxWalletEvent[] = [
      grant("grant-5", "80000"),
      event({ type: "buyer_credit_reserved", eventId: "reserve-3", idempotencyKey: "reserve-3",
        buyerUserId: buyer, sellerTenantId: seller, orderId: "order-3", currencyCode: currency,
        amountMinorUnits: "80000", occurredAt: at }),
      event({ type: "buyer_credit_redeemed", eventId: "redeem-3", idempotencyKey: "redeem-3",
        buyerUserId: buyer, sellerTenantId: seller, orderId: "order-3", currencyCode: currency,
        amountMinorUnits: "80000", occurredAt: at }),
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
    const duplicate = [grant("grant-6", "100"), event({ type: "buyer_credit_granted", eventId: "grant-7", idempotencyKey: "grant-6", buyerUserId: buyer, currencyCode: currency, amountMinorUnits: "100", source: "rinovyx", occurredAt: at })];
    expect(() => rebuildRinovyxDualWalletSnapshot(duplicate, buyer, seller, currency))
      .toThrowError(new RinovyxDualWalletError("duplicate_idempotency_key"));

    const overdraw: RinovyxWalletEvent[] = [
      grant("grant-8", "100"),
      event({ type: "buyer_credit_reserved", eventId: "reserve-4", idempotencyKey: "reserve-4",
        buyerUserId: buyer, sellerTenantId: seller, orderId: "order-4", currencyCode: currency,
        amountMinorUnits: "100", occurredAt: at }),
      event({ type: "buyer_credit_redeemed", eventId: "redeem-4", idempotencyKey: "redeem-4",
        buyerUserId: buyer, sellerTenantId: seller, orderId: "order-4", currencyCode: currency,
        amountMinorUnits: "101", occurredAt: at })
    ];
    expect(() => rebuildRinovyxDualWalletSnapshot(overdraw, buyer, seller, currency))
      .toThrowError(new RinovyxDualWalletError("buyer_credit_reservation_insufficient"));
  });

  it("rejects a commission reversal larger than its original assessment", () => {
    const events: RinovyxWalletEvent[] = [
      event({ type: "seller_commission_assessed", eventId: "commission-4", idempotencyKey: "commission-4",
        sellerTenantId: seller, orderId: "order-5", currencyCode: currency,
        amountMinorUnits: "7000", occurredAt: at }),
      event({ type: "seller_commission_reversed", eventId: "reverse-4", idempotencyKey: "reverse-4",
        sellerTenantId: seller, orderId: "order-5", currencyCode: currency,
        amountMinorUnits: "7001", originalAssessmentEventId: "commission-4", occurredAt: at })
    ];
    expect(() => rebuildRinovyxDualWalletSnapshot(events, buyer, seller, currency))
      .toThrowError(new RinovyxDualWalletError("seller_commission_reversal_exceeds_assessment"));
  });
  it("rejects redemption when the seller tenant differs from the reservation tenant", () => {
    const events: RinovyxWalletEvent[] = [
      grant("grant-tenant", "50000"),
      event({ type: "buyer_credit_reserved", eventId: "reserve-tenant", idempotencyKey: "reserve-tenant",
        buyerUserId: buyer, sellerTenantId: seller, orderId: "shared-order", currencyCode: currency,
        amountMinorUnits: "30000", occurredAt: at }),
      event({ type: "buyer_credit_redeemed", eventId: "redeem-wrong-tenant", idempotencyKey: "redeem-wrong-tenant",
        buyerUserId: buyer, sellerTenantId: otherSeller, orderId: "shared-order", currencyCode: currency,
        amountMinorUnits: "30000", occurredAt: at })
    ];
    expect(() => rebuildRinovyxDualWalletSnapshot(events, buyer, otherSeller, currency))
      .toThrowError(new RinovyxDualWalletError("buyer_credit_reservation_insufficient"));
  });

  it("rejects a second seller commission assessment for the same tenant order", () => {
    const events: RinovyxWalletEvent[] = [
      event({ type: "seller_commission_assessed", eventId: "commission-dup-1", idempotencyKey: "commission-dup-1",
        sellerTenantId: seller, orderId: "order-dup", currencyCode: currency,
        amountMinorUnits: "7000", occurredAt: at }),
      event({ type: "seller_commission_assessed", eventId: "commission-dup-2", idempotencyKey: "commission-dup-2",
        sellerTenantId: seller, orderId: "order-dup", currencyCode: currency,
        amountMinorUnits: "7000", occurredAt: at })
    ];
    expect(() => rebuildRinovyxDualWalletSnapshot(events, buyer, seller, currency))
      .toThrowError(new RinovyxDualWalletError("seller_commission_assessment_duplicate"));
  });

  it("rejects a commission reversal attributed to a different order", () => {
    const events: RinovyxWalletEvent[] = [
      event({ type: "seller_commission_assessed", eventId: "commission-order-a", idempotencyKey: "commission-order-a",
        sellerTenantId: seller, orderId: "order-a", currencyCode: currency,
        amountMinorUnits: "7000", occurredAt: at }),
      event({ type: "seller_commission_reversed", eventId: "reverse-order-b", idempotencyKey: "reverse-order-b",
        sellerTenantId: seller, orderId: "order-b", currencyCode: currency,
        amountMinorUnits: "1000", originalAssessmentEventId: "commission-order-a", occurredAt: at })
    ];
    expect(() => rebuildRinovyxDualWalletSnapshot(events, buyer, seller, currency))
      .toThrowError(new RinovyxDualWalletError("seller_commission_reversal_identity_mismatch"));
  });

  it("rejects an orphan redemption in a seller projection even when the buyer is outside the selected buyer view", () => {
    const events: RinovyxWalletEvent[] = [
      event({ type: "buyer_credit_redeemed", eventId: "orphan-redeem", idempotencyKey: "orphan-redeem",
        buyerUserId: "buyer-elsewhere", sellerTenantId: seller, orderId: "orphan-order",
        currencyCode: currency, amountMinorUnits: "9000", occurredAt: at })
    ];
    expect(() => rebuildRinovyxDualWalletSnapshot(events, buyer, seller, currency))
      .toThrowError(new RinovyxDualWalletError("buyer_credit_reservation_insufficient"));
  });

  it("rejects events supplied out of chronological order", () => {
    const events: RinovyxWalletEvent[] = [
      event({ type: "buyer_credit_granted", eventId: "grant-later", idempotencyKey: "grant-later",
        buyerUserId: buyer, currencyCode: currency, amountMinorUnits: "10000",
        source: "rinovyx", occurredAt: "2027-01-01T10:02:00.000Z" }),
      event({ type: "buyer_credit_granted", eventId: "grant-earlier", idempotencyKey: "grant-earlier",
        buyerUserId: buyer, currencyCode: currency, amountMinorUnits: "10000",
        source: "rinovyx", occurredAt: "2027-01-01T10:01:00.000Z" })
    ];
    expect(() => rebuildRinovyxDualWalletSnapshot(events, buyer, seller, currency))
      .toThrowError(new RinovyxDualWalletError("invalid_event"));
  });

});
