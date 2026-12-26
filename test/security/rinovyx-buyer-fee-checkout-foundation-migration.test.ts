import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  new URL("../../migrations/181_rinovyx_buyer_fee_checkout_foundation.cjs", import.meta.url),
  "utf8"
);

describe("RINOVYX buyer fee checkout foundation migration", () => {
  it("creates a distinct aggregate bound to an existing claimed-order domain", () => {
    expect(migration).toContain("CREATE TABLE public.rinovyx_buyer_fee_checkouts");
    expect(migration).toContain("CREATE TABLE public.rinovyx_buyer_fee_checkout_events");
    expect(migration).toContain("public.rinovyx_buyer_order_account_links");
    expect(migration).toContain("public.rinovyx_deposit_order_snapshots");
    expect(migration).toContain("FOREIGN KEY (tenant_id, order_id)");
    expect(migration).toContain("buyer_user_id uuid NOT NULL REFERENCES public.users(id)");
  });

  it("freezes the exact IRR fee split and quote identity", () => {
    expect(migration).toContain("gross_fee_minor_units bigint NOT NULL CHECK (gross_fee_minor_units > 0)");
    expect(migration).toContain("wallet_credit_minor_units bigint NOT NULL DEFAULT 0");
    expect(migration).toContain("cash_remainder_minor_units bigint NOT NULL CHECK (cash_remainder_minor_units >= 0)");
    expect(migration).toContain("wallet_credit_minor_units + cash_remainder_minor_units = gross_fee_minor_units");
    expect(migration).toContain("CHECK (currency_code = 'IRR')");
    expect(migration).toContain("CHECK (currency_minor_unit_exponent = 0)");
    expect(migration).toContain("quote_digest bytea NOT NULL CHECK (octet_length(quote_digest) = 32)");
    expect(migration).toContain("buyer-fee-checkout-v1");
    expect(migration).toContain("UNIQUE (buyer_user_id, idempotency_key)");
  });

  it("provides an append-only event stream and immutable financial snapshot", () => {
    expect(migration).toContain("rinovyx_buyer_fee_checkout_events_immutable");
    expect(migration).toContain("BEFORE UPDATE OR DELETE ON public.rinovyx_buyer_fee_checkout_events");
    expect(migration).toContain("rinovyx_buyer_fee_checkout_snapshot_immutable");
    expect(migration).toContain("NEW.gross_fee_minor_units IS DISTINCT FROM OLD.gross_fee_minor_units");
    expect(migration).toContain("NEW.quote_digest IS DISTINCT FROM OLD.quote_digest");
    expect(migration).toContain("UNIQUE (checkout_id, idempotency_key)");
  });

  it("forces buyer-scoped RLS while granting no direct application or wallet-executor access", () => {
    expect(migration.match(/ENABLE ROW LEVEL SECURITY/g)).toHaveLength(2);
    expect(migration.match(/FORCE ROW LEVEL SECURITY/g)).toHaveLength(2);
    expect(migration).toContain("buyer_user_id::text = NULLIF(current_setting('app.user_id', true), '')");
    expect(migration).toContain("FROM PUBLIC, infinyx_app, infinyx_rinovyx_wallet_executor");
    expect(migration).toContain("The dedicated executor receives no table privileges");
    expect(migration).not.toMatch(/GRANT\s+(?:SELECT|INSERT|UPDATE|DELETE|ALL)[^;]*rinovyx_buyer_fee_checkout/iu);
    expect(migration).not.toMatch(/GRANT\s+EXECUTE[^;]*rinovyx_buyer_fee_checkout/iu);
  });

  it("keeps the wallet boundary separate from manual cash collection and external payment systems", () => {
    expect(migration).not.toMatch(/bank_transaction_id|bank_settled_at|destination_account_ref|transfer_reference|psp_transaction|external_wallet_id/iu);
    expect(migration).not.toMatch(/CREATE\s+TABLE[^;]*(?:deposit_payment_declarations|bank_evidence)/iu);
    expect(migration).toContain("separate manual finance collection workflow outside the wallet boundary");
    expect(migration).not.toContain("deposit_verified");
  });

  it("keeps active checkout uniqueness, bounded expiry and forward-only history", () => {
    expect(migration).toContain("rinovyx_buyer_fee_checkout_one_active_order");
    expect(migration).toContain("expires_at <= created_at + interval '1 hour'");
    expect(migration).toContain("state = 'completed' AND completed_at IS NOT NULL");
    expect(migration).toContain("Migration 181 is forward-only");
  });
});
