import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const migration = await readFile(
  new URL("../../migrations/150_rinovyx_immediate_deposit_recognition_and_return_refund.cjs", import.meta.url),
  "utf8"
);

describe("RINOVYX immediate buyer-deposit accounting migration", () => {
  it("recognizes the verified V7 deposit as platform revenue immediately", () => {
    expect(migration).toContain("'deposit_verified'");
    expect(migration).toContain("'deposit_revenue_recognized'");
    expect(migration).toContain("'4110', 'RINOVYX buyer deposit revenue', 'revenue'");
    expect(migration).toContain("rinovyx-buyer-deposit-immediate-revenue-v1");
    expect(migration).toContain("NEW.amount_minor_units, NULL");
    expect(migration).toContain("No historical journal or ledger rows are rewritten.");
  });

  it("does not run the old delivery settlement for V7 deposits", () => {
    expect(migration).toContain("RENAME TO rinovyx_try_settle_commission_legacy_v1");
    expect(migration).toContain("IF policy_version = 'rinovyx-buyer-deposit-immediate-revenue-v1' THEN");
    expect(migration).toContain("RETURN false;");
    expect(migration).toContain("RETURN public.rinovyx_try_settle_commission_legacy_v1");
  });

  it("requires seller-confirmed actual return before an authorized full refund", () => {
    expect(migration).toContain("'seller_return_confirmed'");
    expect(migration).toContain("rinovyx_confirm_seller_return");
    expect(migration).toContain("Only an active seller owner, admin or manager may confirm a returned order");
    expect(migration).toContain("V1 deposit refund requires seller-confirmed return and a full authorized refund");
    expect(migration).toContain("platform_record_rinovyx_deposit_refund");
    expect(migration).toContain("'deposit_revenue_refund'");
    expect(migration).toContain("'4191', 'RINOVYX buyer deposit refunds', 'contra_revenue'");
  });

  it("keeps historical policy accounting and all ledger/journal evidence forward-only", () => {
    expect(migration).toContain("Legacy policy snapshots retain their historical accounting path");
    expect(migration).toContain("Migration 150 is forward-only");
    expect(migration).not.toMatch(/UPDATE public\.rinovyx_deposit_ledger_events|DELETE FROM public\.rinovyx_deposit_ledger_events/);
    expect(migration).not.toMatch(/UPDATE public\.rinovyx_financial_journal_batches|DELETE FROM public\.rinovyx_financial_journal_batches/);
  });
});
