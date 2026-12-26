import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  new URL("../../migrations/177_rinovyx_wallet_reservation_expiry.cjs", import.meta.url), "utf8"
);

describe("RINOVYX buyer wallet reservation expiry migration", () => {
  it("bounds each checkout reservation to a short expiry window", () => {
    expect(migration).toContain("ADD COLUMN expires_at timestamptz");
    expect(migration).toContain("created_at + interval '15 minutes'");
    expect(migration).toContain("expires_at <= created_at + interval '1 hour'");
    expect(migration).toContain("rinovyx_buyer_wallet_one_active_order_reservation");
    expect(migration).toContain("WHERE status='reserved'");
    expect(migration).toContain("rinovyx_buyer_wallet_expired_reservations_idx");
  });

  it("releases expired reservations with immutable, idempotent evidence", () => {
    expect(migration).toContain("FOR UPDATE SKIP LOCKED");
    expect(migration).toContain("status='released',resolved_at=now_at");
    expect(migration).toContain("'wallet-reservation-expiry:' || reservation_row.reservation_id::text");
    expect(migration).toContain("INSERT INTO public.rinovyx_buyer_wallet_reservation_events");
    expect(migration).toContain("SET version=version+1,updated_at=now_at");
  });

  it("exposes expiry processing only to the isolated financial worker", () => {
    expect(migration).toContain("OWNER TO infinyx_rinovyx_wallet_executor");
    expect(migration).toContain("FROM PUBLIC,infinyx_app");
    expect(migration).toContain("TO rinovyx_financial_worker");
    expect(migration).not.toContain("TO infinyx_app");
  });

  it("does not expire underlying credit or add external payment dependencies", () => {
    expect(migration).toContain("reservation expiry only; the underlying buyer fee credit never expires");
    expect(migration).not.toMatch(/stripe|paypal|gateway|psp|bank_transfer|cash_withdrawal|external_wallet/iu);
  });

  it("preserves forward-only reservation and release evidence", () => {
    expect(migration).toContain("Migration 177 is forward-only");
  });
});
