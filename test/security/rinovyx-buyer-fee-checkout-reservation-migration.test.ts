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
    expect(migration).toContain("pg_catalog.sha256(convert_to(concat_ws(");
    expect(migration).toContain("pg_catalog.pg_advisory_xact_lock");
    expect(migration).toContain("hashtextextended(actor::text || ':' || requested_idempotency_key, 0)");
    expect(migration).toContain("expected_digest IS DISTINCT FROM requested_quote_digest");
    expect(migration).toContain("requested_wallet_credit::numeric > applicable_amount");
  });

  it("uses a deadlock-safe checkout, reservation, then wallet lock order", () => {
    const activeCheckoutLock = migration.indexOf("SELECT checkout_id,state INTO active_checkout");
    const reservationLocks = migration.indexOf("PERFORM 1");
    const walletLock = migration.indexOf("SELECT buyer_user_id,currency_code,currency_minor_unit_exponent,status");
    expect(activeCheckoutLock).toBeGreaterThan(-1);
    expect(reservationLocks).toBeGreaterThan(activeCheckoutLock);
    expect(walletLock).toBeGreaterThan(reservationLocks);
    expect(migration).toContain("ORDER BY reservation_id");
    expect(migration).toContain("FOR UPDATE");
  });

  it("refreshes the reservation timestamp immediately before deriving the expiry window", () => {
    const refresh = migration.indexOf("now_at := clock_timestamp();", migration.indexOf("requested_wallet_credit::numeric > applicable_amount"));
    const expiry = migration.indexOf("expires_at_value := now_at+interval '15 minutes';");
    const reservationInsert = migration.indexOf("INSERT INTO public.rinovyx_buyer_wallet_reservations");
    expect(refresh).toBeGreaterThan(-1);
    expect(expiry).toBeGreaterThan(refresh);
    expect(reservationInsert).toBeGreaterThan(expiry);
    expect(migration).toContain("created_at,expires_at");
  });

  it("reserves only internal fee credit without writing a wallet ledger or revenue journal", () => {
    expect(migration).toContain("INSERT INTO public.rinovyx_buyer_wallet_reservations");
    expect(migration).toContain("INSERT INTO public.rinovyx_buyer_wallet_reservation_events");
    expect(migration).toContain("UPDATE public.rinovyx_buyer_wallets SET version=version+1");
    expect(migration).not.toContain("INSERT INTO public.rinovyx_buyer_wallet_ledger_entries");
    expect(migration).not.toMatch(/rinovyx_post_platform_wallet_journal/iu);
    expect(migration).not.toContain("INSERT INTO public.rinovyx_deposit_ledger_events");
    expect(migration).toContain("event_type='deposit_verified'");
    expect(migration).not.toContain("bank_transaction_id");
    expect(migration).not.toContain("bank_settled_at");
    expect(migration).not.toContain("psp_transaction");
    expect(migration).not.toContain("external_wallet_id");
  });

  it("freezes the full fee split and records checkout lifecycle evidence atomically", () => {
    expect(migration).toContain("gross_fee_minor_units");
    expect(migration).toContain("wallet_credit_minor_units");
    expect(migration).toContain("cash_remainder_minor_units");
    expect(migration).toContain("'buyer-fee-checkout-v1'");
    expect(migration).toContain("'fee-checkout-created:'");
    expect(migration).toContain("'fee-checkout-wallet-reserved:'");
    expect(migration).toContain("state IN ('created','wallet_reserved','cash_fee_declared'");
  });

  it("limits the executor to required columns and exposes no direct table grants to the app", () => {
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.rinovyx_create_buyer_fee_checkout");
    expect(migration).toContain("Deliberately do not grant the application role EXECUTE yet");
    expect(migration).toContain("GRANT SELECT (reservation_id,buyer_user_id,order_id,amount_minor_units,status,expires_at)");
    expect(migration).toContain("GRANT UPDATE (status,resolved_at)");
    expect(migration).toContain("GRANT UPDATE (version,updated_at)");
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_expire_buyer_fee_checkouts(integer)");
    expect(migration).toContain("TO rinovyx_financial_worker");
    expect(migration).not.toContain("GRANT SELECT ON public.rinovyx_buyer_wallets TO infinyx_app");
    expect(migration).not.toContain("GRANT INSERT ON public.rinovyx_buyer_wallet_reservations TO infinyx_app");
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
