import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  new URL("../../migrations/183_rinovyx_buyer_fee_cash_remainder_declarations.cjs", import.meta.url),
  "utf8"
);
const normalizedMigration = migration.replace(/\r\n/gu, "\n");

describe("RINOVYX buyer fee cash-remainder declaration migration", () => {
  it("binds the declaration amount to the immutable checkout remainder", () => {
    expect(migration).toContain("checkout_row.cash_remainder_minor_units");
    expect(migration).toContain("checkout_row.currency_code");
    expect(migration).toContain("checkout_row.currency_minor_unit_exponent");
    expect(migration).not.toMatch(/requested_amount|client_amount|declared_amount/iu);
    expect(migration).toContain("requested_checkout_id");
    expect(migration).toContain("buyer_user_id=actor");
  });

  it("records separate append-only declaration and checkout lifecycle evidence", () => {
    expect(migration).toContain("rinovyx_buyer_fee_cash_declarations");
    expect(migration).toContain("rinovyx_buyer_fee_cash_declaration_events");
    expect(migration).toContain("CREATE TRIGGER rinovyx_fee_cash_declaration_events_immutable");
    expect(migration).toContain("CREATE TRIGGER rinovyx_fee_cash_declaration_identity_immutable");
    expect(migration).toContain("'cash_fee_declared'");
    expect(migration).toContain("'cash_fee_verified'");
    expect(migration).toContain("'rejected'");
    expect(migration).toContain("attempt_number");
    expect(migration).toContain("idempotency_key");
  });

  it("supports rejection followed by a new declaration attempt without rewriting history", () => {
    expect(migration).toContain("status IN ('pending','verified')");
    expect(migration).toContain("COALESCE(max(attempt_number),0)+1");
    expect(migration).toContain("rejection_reason=btrim(requested_reason)");
    expect(migration).toContain("next_checkout_state := CASE WHEN checkout_row.reservation_id IS NULL THEN 'created' ELSE 'wallet_reserved' END");
    expect(migration).toContain("BEFORE UPDATE ON public.rinovyx_buyer_fee_cash_declarations");
    expect(migration).toContain("OLD.status <> 'pending'");
  });

  it("resolves idempotent declaration replays before the checkout state gate", () => {
    const idempotencyLookup = migration.indexOf("WHERE checkout_id=requested_checkout_id AND idempotency_key=requested_idempotency_key");
    const stateGate = migration.indexOf("IF checkout_row.state NOT IN ('created','wallet_reserved')");
    expect(idempotencyLookup).toBeGreaterThan(-1);
    expect(stateGate).toBeGreaterThan(idempotencyLookup);
  });

  it("serializes buyer declarations and takes finance locks in checkout-before-declaration order", () => {
    expect(migration).toContain("pg_catalog.pg_advisory_xact_lock");
    const checkoutLock = normalizedMigration.indexOf("FROM public.rinovyx_buyer_fee_checkouts\n   WHERE checkout_id=declaration_identity.checkout_id\n   FOR UPDATE");
    const declarationLock = normalizedMigration.indexOf("FROM public.rinovyx_buyer_fee_cash_declarations\n   WHERE declaration_id=requested_declaration_id\n   FOR UPDATE");
    expect(checkoutLock).toBeGreaterThan(-1);
    expect(declarationLock).toBeGreaterThan(checkoutLock);
  });

  it("locks order before checkout during finance review and refuses verification for an ineligible order", () => {
    const reviewStart = migration.indexOf("CREATE FUNCTION public.platform_review_buyer_fee_cash_declaration");
    const orderLock = migration.indexOf("FROM public.orders", reviewStart);
    const checkoutLock = migration.indexOf("FROM public.rinovyx_buyer_fee_checkouts", orderLock);
    const declarationLock = migration.indexOf("FROM public.rinovyx_buyer_fee_cash_declarations", checkoutLock);
    expect(reviewStart).toBeGreaterThan(-1);
    expect(orderLock).toBeGreaterThan(reviewStart);
    expect(checkoutLock).toBeGreaterThan(orderLock);
    expect(declarationLock).toBeGreaterThan(checkoutLock);
    expect(migration).toContain("order_row.order_origin IS DISTINCT FROM 'storefront'");
    expect(migration).toContain("order_row.status IS DISTINCT FROM 'draft'");
    expect(migration).toContain("order_row.cancelled_at IS NOT NULL");
    expect(migration).toContain("jsonb_build_object('kind','order_not_eligible')");
  });

  it("requires a different finance actor, active platform permissions and a recorded review reason", () => {
    expect(migration).toContain("public.platform_check_permission(actor,'platform.finance.payment.read')");
    expect(migration).toContain("platform.finance.payment.verify");
    expect(migration).toContain("platform.finance.payment.reject");
    expect(migration).toContain("actor=declaration_row.buyer_user_id");
    expect(migration).toContain("Buyer cannot review own fee cash declaration");
    expect(migration).toContain("review_reason=btrim(requested_reason)");
    expect(migration).toContain("reviewer_user_id=actor");
    expect(migration).toContain("requested_reason IS NULL");
  });

  it("keeps the cash declaration path separate from wallet and legacy deposit accounting", () => {
    expect(migration).not.toContain("INSERT INTO public.rinovyx_buyer_wallet_ledger_entries");
    expect(migration).not.toContain("rinovyx_post_platform_wallet_journal");
    expect(migration).not.toContain("INSERT INTO public.rinovyx_deposit_ledger_events");
    expect(migration).not.toContain("'deposit_verified'");
    expect(migration).not.toContain("'platform_share_recognized'");
    expect(migration).not.toContain("bank_transaction_id");
    expect(migration).not.toContain("psp_transaction");
    expect(migration).not.toContain("external_wallet_id");
  });

  it("denies direct app table access and keeps API mutation behind controlled functions", () => {
    expect(migration).toContain("FROM PUBLIC,infinyx_app,infinyx_rinovyx_wallet_executor");
    expect(migration).toContain("ALTER FUNCTION public.rinovyx_declare_buyer_fee_cash_remainder");
    expect(migration).toContain("ALTER FUNCTION public.platform_review_buyer_fee_cash_declaration");
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_declare_buyer_fee_cash_remainder");
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION public.platform_review_buyer_fee_cash_declaration");
    expect(migration).toContain("feature-gated until capture");
    expect(migration).toContain("Migration 183 is forward-only");
  });
});
