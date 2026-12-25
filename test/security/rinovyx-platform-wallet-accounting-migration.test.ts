import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  new URL("../../migrations/173_rinovyx_platform_wallet_accounting_and_order_claim.cjs", import.meta.url), "utf8"
);

describe("RINOVYX platform wallet accounting and buyer order claim migration", () => {
  it("binds a public order to one authenticated buyer only through its original bearer credential", () => {
    expect(migration).toContain("CREATE TABLE public.rinovyx_buyer_order_account_links");
    expect(migration).toContain("UNIQUE (tenant_id, order_id)");
    expect(migration).toContain("FOREIGN KEY (confirmation_id, tenant_id, order_id)");
    expect(migration).toContain("confirmation.token_hash = requested_token_hash");
    expect(migration).toContain("confirmation.expires_at > clock_timestamp()");
    expect(migration).toContain("current_setting('app.user_id', true)");
    expect(migration).toContain("CREATE ROLE infinyx_rinovyx_order_claim_executor");
    expect(migration).toContain("GRANT UPDATE (order_id) ON public.orders");
    expect(migration).toContain("GRANT UPDATE (confirmation_id) ON public.rinovyx_public_order_receipt_confirmations");
    expect(migration).toContain("OWNER TO infinyx_rinovyx_order_claim_executor");
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_claim_public_order_for_buyer(uuid, bytea) TO infinyx_app");
    expect(migration).toContain("BEFORE UPDATE OR DELETE ON public.rinovyx_buyer_order_account_links");
  });

  it("creates a platform-global journal independent of seller tenant accounting", () => {
    expect(migration).toContain("CREATE TABLE public.rinovyx_platform_wallet_accounts");
    expect(migration).toContain("CREATE TABLE public.rinovyx_platform_wallet_journal_batches");
    expect(migration).toContain("CREATE TABLE public.rinovyx_platform_wallet_journal_lines");
    expect(migration).toContain("BUYER_WALLET_CREDIT_LIABILITY");
    expect(migration).toContain("PLATFORM_FEE_REMEDY_EXPENSE");
    expect(migration).toContain("PLATFORM_FEE_REVENUE");
    expect(migration).toContain("journal_batch_id uuid NOT NULL UNIQUE");
    expect(migration).toContain("validate_rinovyx_buyer_wallet_journal_link");
    expect(migration).toContain("expected_source_type");
    expect(migration).toContain("NEW.source_type IS DISTINCT FROM expected_source_type");
    expect(migration).toContain("BEFORE INSERT ON public.rinovyx_buyer_wallet_ledger_entries");
    expect(migration).toContain("DEFERRABLE INITIALLY DEFERRED");
    expect(migration).toContain("line_count <> 2");
    expect(migration).toContain("debit_total <> credit_total");
    expect(migration).toContain("AFTER INSERT ON public.rinovyx_platform_wallet_journal_lines");
    expect(migration).toContain("validate_rinovyx_platform_wallet_journal_ledger_link");
    expect(migration).toContain("Every platform wallet journal batch must have exactly one matching immutable wallet ledger entry");
    expect(migration).toContain("AFTER INSERT ON public.rinovyx_platform_wallet_journal_batches");
    expect(migration).toContain("AFTER INSERT ON public.rinovyx_buyer_wallet_ledger_entries");
  });

  it("keeps journal posting internal and idempotent", () => {
    expect(migration).toContain("rinovyx_post_platform_wallet_journal");
    expect(migration).toContain("UNIQUE");
    expect(migration).toContain("ON CONFLICT DO NOTHING");
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.rinovyx_post_platform_wallet_journal");
    expect(migration).not.toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_post_platform_wallet_journal");
  });

  it("does not connect wallet accounting to a bank, PSP, or external wallet", () => {
    expect(migration).not.toMatch(/stripe|paypal|gateway|psp|bank_transfer|cash_withdrawal/iu);
    expect(migration).toContain("does not connect to any payment provider");
  });

  it("preserves append-only evidence and refuses destructive rollback", () => {
    expect(migration).toContain("BEFORE UPDATE OR DELETE ON public.rinovyx_platform_wallet_journal_batches");
    expect(migration).toContain("BEFORE UPDATE OR DELETE ON public.rinovyx_platform_wallet_journal_lines");
    expect(migration).toContain("Migration 173 is forward-only");
  });
});