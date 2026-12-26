import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  new URL("../../migrations/185_rinovyx_fee_checkout_seller_acceptance_bridge.cjs", import.meta.url),
  "utf8"
);
const orderRouter = readFileSync(
  new URL("../../src/api/rinovyx-order-router.ts", import.meta.url),
  "utf8"
);

describe("RINOVYX completed fee checkout seller-acceptance bridge", () => {
  it("keeps a completed checkout active until seller acceptance, preventing a second fee charge", () => {
    expect(migration).toContain("'wallet_captured','completed','exception'");
    expect(migration).toContain("state='completed'");
    expect(migration).toContain("fee checkout active-state guard for completed checkout protection");
    expect(migration).toContain("Multiple active or completed fee checkouts exist");
  });

  it("records seller acceptance only for a draft storefront order with a completed buyer fee checkout", () => {
    expect(migration).toContain("rinovyx_record_seller_fee_checkout_acceptance");
    expect(migration).toContain("order_row.status NOT IN ('draft','confirmed')");
    expect(migration).toContain("checkout_row.state='completed'");
    expect(migration).toContain("checkout_row.completed_at IS NOT NULL");
    expect(migration).toContain("membership.role IN ('owner','admin','manager','editor')");
    expect(migration).toContain("'seller_accepted'");
    expect(migration).toContain("INSERT INTO public.rinovyx_buyer_fee_checkout_events");
    expect(migration).toContain("'seller_accepted','completed','completed'");
    expect(migration).toContain("'seller',actor,now_at");
  });

  it("allows the order confirmation trigger to accept a completed fee checkout without a bank verification event", () => {
    expect(migration).toContain("require_verified_deposit_before_storefront_confirmation()");
    expect(migration).toContain("checkout.state = ''completed''");
    expect(migration).toContain("checkout.completed_at IS NOT NULL");
    expect(migration).toContain("legacy seller confirmation deposit guard");
  });

  it("allows the operational seller acceptance event without creating a synthetic payment or revenue event", () => {
    expect(migration).toContain("validate_rinovyx_deposit_ledger_event()");
    expect(migration).toContain("NOT FOUND AND NOT EXISTS (SELECT 1 FROM public.rinovyx_buyer_fee_checkouts");
    expect(migration).toContain("checkout.state=''completed''");
    expect(migration).toContain("event_type='seller_accepted'");
    expect(migration).not.toContain("INSERT INTO public.rinovyx_deposit_ledger_events(\n    event_id,tenant_id,order_id,event_type,idempotency_key,\n    actor_type,actor_user_id,occurred_at\n  ) VALUES (\n    gen_random_uuid(),tenant_key,requested_order_id,'deposit_verified'");
    expect(migration).not.toContain("bank_transaction_id");
    expect(migration).not.toContain("psp_transaction");
    expect(migration).not.toContain("external_wallet_id");
  });

  it("grants the dedicated trigger owner only the ledger columns required to verify seller acceptance", () => {
    expect(migration).toContain("GRANT SELECT (event_id,tenant_id,order_id,event_type,actor_type,actor_user_id)");
    expect(migration).toContain("ON public.rinovyx_deposit_ledger_events TO infinyx_rinovyx_fee_checkout_executor");
    expect(migration).toContain("GRANT SELECT (tenant_id,internal_user_id,status,role)");
    expect(migration).toContain("ON public.tenant_memberships TO infinyx_rinovyx_fee_checkout_executor");
  });

  it("uses a controlled seller-scoped gate instead of granting direct checkout-table reads to the app", () => {
    expect(migration).toContain("rinovyx_get_fee_checkout_order_gate");
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_get_fee_checkout_order_gate(uuid)");
    expect(migration).toContain("FROM PUBLIC,infinyx_rinovyx_wallet_executor");
    expect(orderRouter).toContain("rinovyx_get_fee_checkout_order_gate");
    expect(orderRouter).toContain("rinovyx_record_seller_fee_checkout_acceptance");
    expect(orderRouter).not.toContain("FROM public.rinovyx_buyer_fee_checkouts");
    const acceptance = orderRouter.indexOf("rinovyx_record_seller_fee_checkout_acceptance");
    const transition = orderRouter.indexOf('transitionOrder(tx, principal, orderId, "confirm")');
    expect(acceptance).toBeGreaterThan(-1);
    expect(transition).toBeGreaterThan(acceptance);
  });

  it("blocks seller cancellation while fee collection or legal refund handling is unresolved", () => {
    const cancelStart = orderRouter.indexOf('if (action === "cancel")');
    const orderLock = orderRouter.indexOf("FOR UPDATE", cancelStart);
    const checkoutGate = orderRouter.indexOf("rinovyx_get_fee_checkout_order_gate", cancelStart);
    expect(cancelStart).toBeGreaterThan(-1);
    expect(orderLock).toBeGreaterThan(cancelStart);
    expect(checkoutGate).toBeGreaterThan(orderLock);
    expect(orderRouter).toContain("fee_checkout_financial_review_required");
    expect(orderRouter).toContain("fee_checkout_refund_required");
    expect(orderRouter).toContain('error: "fee_checkout_refund_required"');
  });
});
