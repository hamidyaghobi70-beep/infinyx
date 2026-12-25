import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  new URL("../../migrations/175_rinovyx_wallet_legal_refund_safety_gate.cjs", import.meta.url), "utf8"
);

describe("RINOVYX wallet legal-refund safety gate migration", () => {
  it("fails closed if wallet remedy history already exists", () => {
    expect(migration).toContain("EXISTS (SELECT 1 FROM public.rinovyx_buyer_wallet_remedy_elections)");
    expect(migration).toContain("EXISTS (SELECT 1 FROM public.rinovyx_buyer_wallet_ledger_entries)");
    expect(migration).toContain("manual audited remediation is required");
  });

  it("disables application access to buyer credit election", () => {
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.rinovyx_elect_buyer_wallet_credit(uuid)");
    expect(migration).toContain("FROM PUBLIC, infinyx_app");
    expect(migration).not.toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_elect_buyer_wallet_credit");
  });

  it("does not allow voluntary wallet credit to block a later cash refund", () => {
    expect(migration).toContain("DROP TRIGGER IF EXISTS a_rinovyx_wallet_credit_cash_refund_guard");
    expect(migration).toContain("DROP FUNCTION public.guard_rinovyx_cash_refund_after_wallet_credit()");
    expect(migration).toContain("statutory/original-payment refund path");
  });

  it("preserves forward-only financial evidence and requires a separately reviewed re-enable", () => {
    expect(migration).toContain("Migration 175 is forward-only");
    expect(migration).toContain("Do not grant execution until that workflow is implemented and audited");
  });

  it("does not introduce any external payment or banking dependency", () => {
    expect(migration).not.toMatch(/stripe|paypal|gateway|psp|bank_transfer|cash_withdrawal/iu);
  });
});
