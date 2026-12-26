import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  new URL("../../migrations/186_rinovyx_fee_cash_declaration_reconciliation_timeout.cjs", import.meta.url),
  "utf8"
);
const worker = readFileSync(
  new URL("../../src/core/rinovyx-wallet-reservation-expiry-worker.ts", import.meta.url),
  "utf8"
);

describe("RINOVYX stale fee cash declaration reconciliation", () => {
  it("moves only pending cash declarations older than 24 hours into finance exception", () => {
    expect(migration).toContain("declaration.status='pending'");
    expect(migration).toContain("declaration.declared_at<=now_at-interval '24 hours'");
    expect(migration).toContain("checkout.state='cash_fee_declared'");
    expect(migration).toContain("SET state='exception'");
    expect(migration).toContain("'exception','cash_fee_declared','exception'");
    expect(migration).toContain("'system',candidate.declaration_id::text,now_at");
  });

  it("retains wallet reservations and never auto-verifies, rejects, refunds or releases money", () => {
    expect(migration).toContain("retains any wallet reservation");
    expect(migration).not.toContain("UPDATE public.rinovyx_buyer_wallet_reservations");
    expect(migration).not.toContain("rinovyx_post_platform_wallet_journal");
    expect(migration).not.toContain("refund_initiated");
    expect(migration).not.toContain("cash_fee_verified");
    expect(migration).toContain("FROM PUBLIC,infinyx_app,infinyx_rinovyx_wallet_executor");
    expect(migration).toContain("TO rinovyx_financial_worker");
  });

  it("allows finance to resolve a stale exception while preserving the actual previous state", () => {
    expect(migration).toContain("new_guard text :=");
    expect(migration).toContain("checkout_row.state NOT IN");
    expect(migration).toContain("new_event_state text :=");
    expect(migration).toContain("checkout_row.state,next_checkout_state");
  });

  it("runs through the dedicated non-superuser financial worker", () => {
    expect(worker).toContain("rinovyx_flag_stale_buyer_fee_cash_checkouts");
    expect(worker).toContain("can_flag_stale_cash_checkouts");
    expect(worker).toContain("cash_timeout_function_available");
  });
  it("revises the existing finance review function and applies ACLs as its dedicated owner", () => {
    const grantAt = migration.indexOf("GRANT infinyx_rinovyx_fee_checkout_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE");
    const roleAt = migration.indexOf("SET LOCAL ROLE infinyx_rinovyx_fee_checkout_executor");
    const reviewAt = migration.indexOf("DO $review_function$");
    const reviewResetAt = migration.indexOf("RESET ROLE", reviewAt);
    const workerFunctionAt = migration.indexOf("CREATE FUNCTION public.rinovyx_flag_stale_buyer_fee_cash_checkouts");
    expect(grantAt).toBeGreaterThanOrEqual(0);
    expect(roleAt).toBeGreaterThan(grantAt);
    expect(reviewAt).toBeGreaterThan(roleAt);
    expect(reviewResetAt).toBeGreaterThan(reviewAt);
    expect(workerFunctionAt).toBeGreaterThan(reviewResetAt);

    const ownerTransferAt = migration.indexOf("OWNER TO infinyx_rinovyx_fee_checkout_executor", workerFunctionAt);
    const aclAt = migration.indexOf("REVOKE ALL ON FUNCTION public.rinovyx_flag_stale_buyer_fee_cash_checkouts", ownerTransferAt);
    const aclRoleAt = migration.lastIndexOf("SET LOCAL ROLE infinyx_rinovyx_fee_checkout_executor", aclAt);
    const reviewCommentAt = migration.indexOf("COMMENT ON FUNCTION public.platform_review_buyer_fee_cash_declaration", aclAt);
    const finalResetAt = migration.indexOf("RESET ROLE", reviewCommentAt);
    expect(ownerTransferAt).toBeGreaterThan(workerFunctionAt);
    expect(aclRoleAt).toBeGreaterThan(ownerTransferAt);
    expect(aclAt).toBeGreaterThan(aclRoleAt);
    expect(reviewCommentAt).toBeGreaterThan(aclAt);
    expect(finalResetAt).toBeGreaterThan(reviewCommentAt);
    expect(migration).toContain("REVOKE SET OPTION FOR infinyx_rinovyx_fee_checkout_executor FROM CURRENT_USER");
  });

});
