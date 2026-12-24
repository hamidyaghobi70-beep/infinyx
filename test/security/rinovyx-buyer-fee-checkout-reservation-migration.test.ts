import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  new URL("../../migrations/182_rinovyx_buyer_fee_checkout_reservation.cjs", import.meta.url),
  "utf8"
);

describe("RINOVYX buyer fee checkout reservation migration", () => {
  it("binds checkout creation to the authenticated claimed buyer and eligible storefront order", () => {
    expect(migration).toContain("current_setting('app.user_id', true)");
    expect(migration).toContain("link.buyer_user_id=actor");
    expect(migration).toContain("FOR UPDATE OF o");
    expect(migration).toContain("order_row.order_origin <> 'storefront'");
    expect(migration).toContain("order_row.status <> 'draft'");
    expect(migration).toContain("order_row.cancelled_at IS NOT NULL");
  });

  it("recomputes the quote fingerprint inside the transaction and serializes idempotency", () => {
    expect(migration).toContain("pg_catalog.sha256(convert_to(concat_ws(E'\\n'");
    expect(migration).toContain("pg_catalog.pg_advisory_xact_lock");
    expect(migration).toContain("hashtextextended(actor::text || ':' || requested_idempotency_key, 0)");
    expect(migration).toContain("expected_digest IS DISTINCT FROM requested_quote_digest");
    expect(migration).toContain("requested_wallet_credit::numeric > applicable_amount");
  });

  it("reserves only internal fee credit without writing a wallet ledger or revenue journal", () => {
    expect(migration).toContain("INSERT INTO public.rinovyx_buyer_wallet_reservations");
    expect(migration).toContain("INSERT INTO public.rinovyx_buyer_wallet_reservation_events");
    expect(migration).toContain("UPDATE public.rinovyx_buyer_wallets SET version=version+1");
    expect(migration).not.toMatch(/INSERT\\s+INTO\\s+public\\.rinovyx_buyer_wallet_ledger_entries/iu);
    expect(migration).not.toMatch(/rinovyx_post_platform_wallet_journal/iu);
    expect(migration).not.toMatch(/INSERT\\s+INTO\\s+public\\.rinovyx_deposit_ledger_events/iu);
    expect(migration).toContain("event_type='deposit_verified'");
    expect(migration).not.toMatch(/INSERT\\s+INTO\\s+public\\.rinovyx_deposit_ledger_events[\\s\\S]{0,300}deposit_verified/iu);
    expect(migration).not.toMatch(/bank_transaction_id|bank_settled_at|psp_transaction|external_wallet_id/iu);
  });

  it("freezes the full fee split and records checkout lifecycle evidence atomically", () => {
    expect(migration).toContain("gross_fee_minor_units");
    expect(migration).toContain("wallet_credit_minor_units");
    expect(migration).toContain("cash_remainder_minor_units");
    expect(migration).toContain("'buyer-fee-checkout-v1'");
    expect(migration).toContain("'fee-checkout-created:'");
    expect(migration).toContain("'fee-checkout-wallet-reserved:'");
    expect(migration).toContain("UNIQUE (buyer_user_id,order_id)");
  });

  it("limits the executor to required columns and exposes no direct table grants to the app", () => {
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_create_buyer_fee_checkout");
    expect(migration).toContain("TO infinyx_app");
    expect(migration).toContain("GRANT SELECT (reservation_id,buyer_user_id,order_id,amount_minor_units,status,expires_at)");
    expect(migration).toContain("GRANT UPDATE (status,resolved_at)");
    expect(migration).toContain("GRANT UPDATE (version,updated_at)");
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_expire_buyer_fee_checkouts(integer)");
    expect(migration).toContain("TO rinovyx_financial_worker");
    expect(migration).not.toMatch(/GRANT\\s+(?:SELECT|INSERT|UPDATE|DELETE|ALL)[^;]*TO\\s+infinyx_app/iu);
  });

  it("expires abandoned checkouts through the isolated financial worker and releases reservations once", () => {
    expect(migration).toContain("FOR UPDATE SKIP LOCKED");
    expect(migration).toContain("status='released'");
    expect(migration).toContain("'wallet-reservation-expiry:'");
    expect(migration).toContain("state='expired'");
    expect(migration).toContain("'fee-checkout-expired:'");
    expect(migration).toContain("requested_limit NOT BETWEEN 1 AND 500");
    expect(migration).toContain("Migration 182 is forward-only");
  });
});
