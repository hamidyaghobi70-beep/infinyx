import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  new URL("../../migrations/184_rinovyx_buyer_fee_checkout_atomic_capture.cjs", import.meta.url),
  "utf8"
);
const normalizedMigration = migration.replace(/\r\n/gu, "\n");

describe("RINOVYX buyer fee checkout atomic capture migration", () => {
  it("posts the cash remainder to a separate platform-global balanced journal", () => {
    expect(migration).toContain("PLATFORM_FEE_CASH_CLEARING");
    expect(migration).toContain("'asset','debit','IRR'");
    expect(migration).toContain("rinovyx_platform_fee_cash_journal_batches");
    expect(migration).toContain("rinovyx_platform_fee_cash_journal_lines");
    expect(migration).toContain("'PLATFORM_FEE_CASH_CLEARING','debit'");
    expect(migration).toContain("'PLATFORM_FEE_REVENUE','credit'");
    expect(migration).toContain("debit_total<>expected_amount");
    expect(migration).toContain("credit_total<>expected_amount");
    expect(migration).toContain("DEFERRABLE INITIALLY DEFERRED");
  });

  it("captures only the immutable checkout split and requires verified cash for a positive remainder", () => {
    expect(migration).toContain("checkout_row.wallet_credit_minor_units");
    expect(migration).toContain("checkout_row.cash_remainder_minor_units");
    expect(migration).toContain("checkout_row.gross_fee_minor_units");
    expect(migration).toContain("checkout_row.state<>'cash_fee_verified'");
    expect(migration).toContain("status='verified'");
    expect(migration).toContain("declaration_row.amount_minor_units<>checkout_row.cash_remainder_minor_units");
    expect(migration).toContain("NEW.wallet_credit_minor_units+NEW.cash_remainder_minor_units<>NEW.gross_fee_minor_units");
    expect(migration).not.toMatch(/requested_(?:wallet|cash|gross)_amount/iu);
  });

  it("keeps fee-checkout reservations out of the generic expiry worker", () => {
    expect(migration).toContain("Fee-checkout reservations are expired only by the checkout-aware worker");
    expect(migration).toContain("NOT EXISTS (");
    expect(migration).toContain("FROM public.rinovyx_buyer_fee_checkouts checkout");
    expect(migration).toContain("WHERE checkout.reservation_id=reservation.reservation_id");
    expect(migration).toContain("TO rinovyx_financial_worker");
  });

  it("redeems the reserved wallet amount once and captures the reservation atomically", () => {
    expect(migration).toContain("'credit_redeem'");
    expect(migration).toContain("'wallet_redemption'");
    expect(migration).toContain("'credit_redeemed'");
    expect(migration).toContain("SET status='captured',resolved_at=now_at");
    expect(migration).toContain("checkout_row.reservation_id,'captured'");
    expect(migration).toContain("SET version=version+1,updated_at=now_at");
    expect(migration).toContain("fee-checkout-wallet-capture:");
  });

  it("rechecks claimed storefront order eligibility and prevents legacy double collection", () => {
    expect(migration).toContain("order_row.order_origin IS DISTINCT FROM 'storefront'");
    expect(migration).toContain("order_row.status IS DISTINCT FROM 'draft'");
    expect(migration).toContain("order_row.cancelled_at IS NOT NULL");
    expect(migration).toContain("rinovyx_buyer_order_account_links");
    expect(migration).toContain("event.event_type='deposit_verified'");
    expect(migration).toContain("RETURN jsonb_build_object('kind','already_paid')");
  });

  it("requires complete split accounting before a checkout can remain completed", () => {
    expect(migration).toContain("validate_rinovyx_fee_checkout_completion");
    expect(migration).toContain("rinovyx_fee_checkout_completion_financial_link");
    expect(migration).toContain("Completed fee checkout is missing its exact wallet redemption");
    expect(migration).toContain("Completed fee checkout is missing its exact cash journal");
    expect(migration).toContain("Completed fee checkout is missing its buyer completion event");
    expect(migration).toContain("cash_remainder_minor_units>0");
  });

  it("keeps declaration, finance review and capture primitives inaccessible to the app role until the complete vertical slice is ready", () => {
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.rinovyx_declare_buyer_fee_cash_remainder(uuid,text,text)");
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.platform_list_buyer_fee_cash_declarations(integer)");
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.platform_review_buyer_fee_cash_declaration(uuid,text,text)");
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.rinovyx_capture_buyer_fee_checkout(uuid)");
    expect(migration).toContain("FROM PUBLIC,infinyx_app,infinyx_rinovyx_wallet_executor");
    expect(migration).toContain("Do not grant application EXECUTE");
    expect(migration).not.toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_capture_buyer_fee_checkout(uuid)");
  });

  it("does not create legacy deposit events or external payment integrations", () => {
    expect(migration).not.toContain("INSERT INTO public.rinovyx_deposit_ledger_events");
    expect(migration).toContain("event.event_type='deposit_verified'");
    expect(migration).not.toContain("'platform_share_recognized'");
    expect(migration).not.toContain("bank_transaction_id");
    expect(migration).not.toContain("psp_transaction");
    expect(migration).not.toContain("external_wallet_id");
    expect(normalizedMigration).toContain("rinovyx_post_platform_wallet_journal");
  });
});
