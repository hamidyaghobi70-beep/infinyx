import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const migration = await readFile(
  new URL("../../migrations/150_rinovyx_retire_legacy_delivery_settlement.cjs", import.meta.url),
  "utf8"
);

// Current V1 uses direct buyer-seller delivery terms and seller-confirmed deposit refunds.
describe("RINOVYX simple V1 retires the legacy delivery settlement workflow", () => {
  it("revokes application access to the old delivery notice, buyer response and timeout worker", () => {
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.rinovyx_record_delivery_notice(uuid, text)");
    expect(migration).toContain("FROM PUBLIC, infinyx_app");
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.rinovyx_submit_buyer_delivery_response(bytea, text, text)");
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.rinovyx_auto_confirm_expired_delivery_windows(integer)");
    expect(migration).toContain("REVOKE EXECUTE ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer)");
    expect(migration).toContain("FROM PUBLIC, rinovyx_financial_worker");
  });

  it("makes any remaining legacy commission-settlement trigger path a fail-closed no-op", () => {
    expect(migration).toContain("CREATE OR REPLACE FUNCTION public.rinovyx_try_settle_commission");
    expect(migration).toContain("RETURNS boolean");
    expect(migration).toContain("RETURN false;");
    expect(migration).toContain("Retired for current RINOVYX V1");
    expect(migration).toContain("forward-only");
  });

  it("preserves historical database records and does not drop old tables", () => {
    expect(migration).not.toMatch(/DROP TABLE|TRUNCATE|DELETE FROM public\.rinovyx_/i);
  });
});
