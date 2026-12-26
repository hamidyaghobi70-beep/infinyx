import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  new URL("../../migrations/172_rinovyx_buyer_wallet_foundation.cjs", import.meta.url), "utf8"
);

describe("RINOVYX buyer wallet foundation migration", () => {
  it("creates one platform-wide buyer wallet per registered internal user", () => {
    expect(migration).toContain("buyer_user_id uuid PRIMARY KEY REFERENCES public.users(id)");
    expect(migration).toContain("INSERT INTO public.rinovyx_buyer_wallets (buyer_user_id) VALUES (actor)");
    expect(migration).toContain("ON CONFLICT (buyer_user_id) DO NOTHING");
    expect(migration).toContain("Wallets are provisioned on the first authenticated buyer-wallet access");
    expect(migration).not.toContain("AFTER INSERT ON public.users");
    expect(migration).toContain("CHECK (currency_code = 'IRR')");
    expect(migration).toContain("CHECK (currency_minor_unit_exponent = 0)");
  });

  it("uses append-only ledger evidence and order-bound reservations", () => {
    expect(migration).toContain("CREATE TABLE public.rinovyx_buyer_wallet_ledger_entries");
    expect(migration).toContain("CREATE TABLE public.rinovyx_buyer_wallet_reservations");
    expect(migration).toContain("CREATE TABLE public.rinovyx_buyer_wallet_reservation_events");
    expect(migration).toContain("UNIQUE (buyer_user_id, idempotency_key)");
    expect(migration).toContain("UNIQUE (reservation_id, event_type)");
    expect(migration).toContain("BEFORE UPDATE OR DELETE ON public.rinovyx_buyer_wallet_ledger_entries");
    expect(migration).toContain("BEFORE UPDATE OR DELETE ON public.rinovyx_buyer_wallet_reservation_events");
  });

  it("forces owner-scoped RLS and denies direct application table access", () => {
    expect(migration.match(/ENABLE ROW LEVEL SECURITY/g)).toHaveLength(4);
    expect(migration.match(/FORCE ROW LEVEL SECURITY/g)).toHaveLength(4);
    expect(migration).toContain("buyer_user_id::text = NULLIF(current_setting('app.user_id', true), '')");
    expect(migration).toContain("FROM PUBLIC, infinyx_app");
    expect(migration).toContain("NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS");
  });

  it("returns only the authenticated user's summary and bounded history", () => {
    expect(migration).toContain("rinovyx_get_buyer_wallet_summary()");
    expect(migration).toContain("rinovyx_list_buyer_wallet_entries(requested_limit integer DEFAULT 50)");
    expect(migration).toContain("requested_limit < 1 OR requested_limit > 100");
    expect(migration).toContain("current_setting('app.user_id', true)");
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_get_buyer_wallet_summary() TO infinyx_app");
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_list_buyer_wallet_entries(integer) TO infinyx_app");
  });

  it("does not expose wallet credit grants, redemption or cash withdrawal to the app", () => {
    expect(migration).not.toMatch(/GRANT\s+EXECUTE\s+ON\s+FUNCTION[^;]*(?:grant|redeem|withdraw)/iu);
    expect(migration).not.toContain("cash_withdrawal");
    expect(migration).not.toContain("seller_wallet");
  });

  it("preserves financial evidence and refuses destructive rollback", () => {
    expect(migration).toContain("Migration 172 is forward-only");
  });
});
