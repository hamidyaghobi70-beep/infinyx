import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/075_rinovyx_buyer_order_cases.cjs");

describe("RINOVYX buyer order cases migration 075", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("forces tenant isolation and denies direct public/runtime case creation", () => {
    const sql = sqlText();
    expect(sql).toContain("ENABLE ROW LEVEL SECURITY");
    expect(sql).toContain("FORCE ROW LEVEL SECURITY");
    expect(sql).toContain("current_setting('app.tenant_id', true)");
    expect(sql).toContain("REVOKE ALL ON public.rinovyx_public_order_cases FROM infinyx_app");
    expect(sql).toContain("GRANT SELECT ON public.rinovyx_public_order_cases TO infinyx_app");
    expect(sql).toContain("GRANT UPDATE (state, seller_response_code");
    expect(sql).not.toContain("GRANT INSERT ON public.rinovyx_public_order_cases TO infinyx_app");
  });

  it("uses expiring buyer tokens and enforces order-state-specific request eligibility", () => {
    const sql = sqlText();
    expect(sql).toContain("octet_length(requested_token_hash) <> 32");
    expect(sql).toContain("confirmation.expires_at > clock_timestamp()");
    expect(sql).toContain("requested_case_type = 'cancellation'");
    expect(sql).toContain("requested_case_type = 'return'");
    expect(sql).toContain("requested_case_type = 'complaint'");
    expect(sql).toContain("requested_reason_code NOT IN");
    expect(sql).toContain("FOR SHARE OF confirmation, orders");
    expect(sql).toContain("requested_reason_code NOT IN ('changed_mind','duplicate_order','wrong_item','other')");
    expect(sql).toContain("ON CONFLICT (tenant_id, order_id, case_type)");
  });

  it("keeps case history append-only and does not perform financial/order mutations", () => {
    const sql = sqlText();
    expect(sql).toContain("REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER");
    expect(sql).toContain("GRANT SELECT, INSERT ON public.rinovyx_public_order_case_events TO infinyx_app");
    expect(sql).toContain("actor_kind = 'buyer' AND event_code IN ('case_submitted','buyer_action_submitted')");
    expect(sql).toContain("state = 'responded' AND seller_response_code IS NOT NULL");
    expect(sql).toContain("buyer_response_code varchar(32)");
    expect(sql).toContain("rinovyx_buyer_respond_to_order_case");
    expect(sql).toContain("requested_action_code NOT IN ('confirm_request','cannot_provide','withdraw_request')");
    expect(sql).toContain("buyer_action_submitted");
    expect(sql).not.toContain("UPDATE public.orders");
    expect(sql).not.toContain("INSERT INTO public.rinovyx_financial_adjustments");
    expect(sql).not.toContain("buyer_email");
    expect(sql).not.toContain("buyer_phone");
    expect(sql).not.toContain("buyer_address");
  });

  it("exposes only token-scoped case status and event history and is forward-only", () => {
    const sql = sqlText();
    expect(sql).toContain("rinovyx_get_buyer_order_cases");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_get_buyer_order_cases(bytea) TO PUBLIC");
    expect(sql).toContain("'caseId'");
    expect(sql).toContain("'sellerResponseCode'");
    expect(sql).toContain("'history'");
    expect(() => migration.down({ sql: (statement: string) => undefined })).toThrow(/forward-only/);
  });
});
