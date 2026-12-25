import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  new URL("../../migrations/174_rinovyx_buyer_wallet_credit_remedy.cjs", import.meta.url), "utf8"
);
const platformAccountingMigration = readFileSync(
  new URL("../../migrations/173_rinovyx_platform_wallet_accounting_and_order_claim.cjs", import.meta.url), "utf8"
);

describe("RINOVYX buyer wallet credit remedy migration", () => {
  it("requires a claimed buyer order, an active case and an exactly verified recognized platform fee", () => {
    expect(migration).toContain("rinovyx_buyer_order_account_links");
    expect(migration).toMatch(/buyer wallet credit requires an order claimed by its authenticated buyer/iu);
    expect(migration).toContain("state IN ('open','responded')");
    expect(migration).toContain("event_type = 'deposit_verified'");
    expect(migration).toContain("event_type = 'platform_share_recognized'");
    expect(migration).toContain("deposit_event.amount_minor_units <> snapshot_row.deposit_minor_units");
    expect(migration).toContain("UNIQUE (tenant_id, order_id)");
  });

  it("requires platform finance permission for approval and buyer identity for election", () => {
    expect(migration).toContain("platform.finance.refund.complete");
    expect(migration).toContain("platform_staff_role_assignments");
    expect(migration).toContain("user_account_security");
    expect(migration).toContain("current_setting('app.user_id', true)");
    expect(migration).toContain("rinovyx_elect_buyer_wallet_credit(requested_order_id uuid)");
    expect(migration).toContain("Order is not linked to the authenticated buyer");
  });

  it("posts wallet credit and the central accounting journal atomically", () => {
    expect(migration).toContain("rinovyx_post_platform_wallet_journal");
    expect(migration).toContain("'credit_grant'");
    expect(platformAccountingMigration).toContain("'BUYER_WALLET_CREDIT_LIABILITY'");
    expect(platformAccountingMigration).toContain("'PLATFORM_FEE_REMEDY_EXPENSE'");
    expect(migration).toContain("journal_batch_id");
    expect(migration).toContain("INSERT INTO public.rinovyx_buyer_wallet_ledger_entries");
    expect(migration).toContain("SET version = version + 1, updated_at = clock_timestamp()");
    expect(migration).not.toContain("SET wallet_version = wallet_version + 1");
  });

  it("keeps buyer consent and financial approval append-only and idempotent", () => {
    expect(migration).toContain("UNIQUE (tenant_id, idempotency_key)");
    expect(migration).toContain("UNIQUE (buyer_user_id, idempotency_key)");
    expect(migration).toContain("BEFORE UPDATE OR DELETE ON public.rinovyx_buyer_wallet_credit_approvals");
    expect(migration).toContain("BEFORE UPDATE OR DELETE ON public.rinovyx_buyer_wallet_remedy_elections");
    expect(migration).toContain("already_approved");
    expect(migration).toContain("already_elected");
  });

  it("bounds the buyer's pending credit-offer history", () => {
    expect(migration).toContain("LIMIT 50");
    expect(migration).toContain("ORDER BY approval.created_at DESC, approval.approval_id DESC");
  });

  it("does not grant wallet credit when a cash refund is already pending or completed", () => {
    expect(migration).toContain("event_type IN ('refund_initiated','refund_completed')");
    expect(migration).toContain("Cash refund is already in progress or completed for this order");
  });

  it("does not integrate with a bank or external payment provider", () => {
    expect(migration).not.toMatch(/stripe|paypal|gateway|psp|bank_transfer|cash_withdrawal/iu);
  });

  it("preserves forward-only financial evidence", () => {
    expect(migration).toContain("Migration 174 is forward-only");
  });
});
