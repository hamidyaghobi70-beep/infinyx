import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const sql = readFileSync(join(process.cwd(), "migrations/136_rinovyx_manual_refund_operator_reads.cjs"), "utf8");

describe("RINOVYX manual refund operator read migration", () => {
  it("uses SECURITY DEFINER read functions owned by the restricted finance executor", () => {
    expect(sql).toContain("CREATE FUNCTION public.platform_list_manual_refunds");
    expect(sql).toContain("CREATE FUNCTION public.platform_get_manual_refund");
    expect(sql).toContain("LANGUAGE plpgsql SECURITY DEFINER");
    expect(sql).toContain("SET LOCAL ROLE infinyx_platform_finance_executor");
    expect(sql).not.toContain("OWNER TO infinyx_platform_finance_executor");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.platform_list_manual_refunds");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.platform_list_manual_refunds");
    expect(sql).toContain("GRANT infinyx_platform_finance_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE");
    expect(sql).toContain("GRANT CREATE ON SCHEMA public TO infinyx_platform_finance_executor");
    expect(sql).toContain("SET LOCAL ROLE infinyx_platform_finance_executor");
    expect(sql).toContain("RESET ROLE");
    expect(sql).toContain("REVOKE CREATE ON SCHEMA public FROM infinyx_platform_finance_executor");
    expect(sql).toContain("REVOKE SET OPTION FOR infinyx_platform_finance_executor FROM CURRENT_USER");
    expect(sql).not.toContain("OWNER TO infinyx_platform_finance_executor");

    const roleAt = sql.indexOf("SET LOCAL ROLE infinyx_platform_finance_executor");
    const createAt = sql.indexOf("CREATE FUNCTION public.platform_list_manual_refunds(");
    const grantAt = sql.indexOf("GRANT EXECUTE ON FUNCTION public.platform_get_manual_refund");
    const resetAt = sql.indexOf("RESET ROLE", grantAt);
    const schemaRevokeAt = sql.indexOf("REVOKE CREATE ON SCHEMA public FROM infinyx_platform_finance_executor", resetAt);
    const setRevokeAt = sql.indexOf("REVOKE SET OPTION FOR infinyx_platform_finance_executor FROM CURRENT_USER", schemaRevokeAt);
    expect(createAt).toBeGreaterThan(roleAt);
    expect(grantAt).toBeGreaterThan(createAt);
    expect(resetAt).toBeGreaterThan(grantAt);
    expect(schemaRevokeAt).toBeGreaterThan(resetAt);
    expect(setRevokeAt).toBeGreaterThan(schemaRevokeAt);
  });

  it("binds each read to the authenticated actor and the dedicated refund permission", () => {
    expect(sql).toContain("current_setting('app.user_id',true)");
    expect(sql).toContain("public.platform_check_permission(p_actor_user_id,'platform.finance.refund.complete')");
    expect(sql).toContain("USING ERRCODE='42501'");
  });

  it("bounds the queue before aggregation and limits results to pending full-deposit refunds", () => {
    expect(sql).toContain("LIMIT p_limit");
    expect(sql).toContain("p.amount_minor_units=s.deposit_minor_units");
    expect(sql).toContain("completed.event_type='refund_completed'");
  });

  it("returns masked beneficiary and bank review metadata without private storage keys", () => {
    expect(sql).toContain("'beneficiaryAccountRef',b.beneficiary_account_ref");
    expect(sql).toContain("'bankTransactionId',e.bank_transaction_id");
    expect(sql).not.toContain("'objectKey'");
    expect(sql).not.toContain("object_key");
  });
});
