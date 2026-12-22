import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const sql = readFileSync(join(process.cwd(), "migrations/135_rinovyx_manual_refund_bank_evidence.cjs"), "utf8");

describe("RINOVYX manual refund bank evidence migration", () => {
  it("requires immutable private evidence metadata before any refund completion event", () => {
    expect(sql).toContain("CREATE TABLE public.rinovyx_refund_beneficiary_confirmations");
    expect(sql).toContain("CREATE TABLE public.rinovyx_refund_bank_evidence_reviews");
    expect(sql).toContain("confirmed_beneficiary IS DISTINCT FROM p_beneficiary_account_ref");
    expect(sql).toContain("CREATE TRIGGER rinovyx_refund_completion_requires_bank_evidence");
    expect(sql).toContain("NEW.event_type = 'refund_completed'");
    expect(sql).toContain("evidence.amount_minor_units = NEW.amount_minor_units");
    expect(sql).toContain("BEFORE UPDATE OR DELETE");
    expect(sql).toContain("FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_refund_review_mutation()");
  });

  it("requires a distinct refund permission and checks active staff inside the privileged function", () => {
    expect(sql).toContain("'platform.finance.refund.complete'");
    expect(sql).toContain("p.permission_key='platform.finance.refund.complete'");
    expect(sql).toContain("OWNER TO infinyx_platform_finance_executor");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.platform_complete_manual_refund");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund");
  });

  it("binds the evidence to a pending full-deposit refund and exact currency", () => {
    expect(sql).toContain("snapshot_row.deposit_minor_units IS DISTINCT FROM p_amount_minor_units");
    expect(sql).toContain("snapshot_row.currency_code IS DISTINCT FROM p_currency_code");
    expect(sql).toContain("event_type = 'refund_initiated'");
    expect(sql).toContain("initiated_amount IS DISTINCT FROM p_amount_minor_units");
    expect(sql).toContain("event_type = 'refund_completed'");
  });

  it("records the bank evidence review and refund ledger event in one transaction", () => {
    expect(sql).toContain("INSERT INTO public.rinovyx_refund_bank_evidence_reviews");
    expect(sql).toContain("INSERT INTO public.rinovyx_deposit_ledger_events");
    expect(sql).toContain("INSERT INTO public.security_audit_events");
    expect(sql).toContain("ON DELETE RESTRICT");
    expect(sql).toContain("idempotency_key");
  });

  it("does not add bank API, webhook, transfer worker or automated refund execution", () => {
    expect(sql).not.toMatch(/CREATE\s+(?:OR REPLACE\s+)?FUNCTION\s+public\.[a-z_]*(?:bank_api|webhook|transfer_worker)/iu);
    expect(sql).not.toContain("pg_net");
    expect(sql).not.toContain("http_post");
  });
  it("uses closed anchored validation patterns for bank transaction and transfer references",()=>{
    expect(sql).toContain("bank_transaction_id varchar(128) NOT NULL CHECK (bank_transaction_id ~ '^[A-Za-z0-9._:-]{4,128}$')");
    expect(sql).toContain("transfer_reference varchar(128) NOT NULL CHECK (transfer_reference ~ '^[A-Za-z0-9._:-]{4,128}$')");
    expect(sql).toContain("p_bank_transaction_id !~");
    expect(sql).toContain("p_transfer_reference !~");
  });

});
