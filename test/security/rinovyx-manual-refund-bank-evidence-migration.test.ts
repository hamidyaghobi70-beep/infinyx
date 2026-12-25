import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/135_rinovyx_manual_refund_bank_evidence.cjs");

describe("RINOVYX manual refund bank evidence migration 135", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("replaces the shared authorization audit function as its existing owner", () => {
    const sql = sqlText();
    const grantAt = sql.indexOf("GRANT infinyx_platform_finance_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE");
    const roleAt = sql.indexOf("SET LOCAL ROLE infinyx_platform_finance_executor");
    const replaceAt = sql.indexOf("CREATE OR REPLACE FUNCTION public.platform_record_authorization_denial");
    const resetAt = sql.indexOf("RESET ROLE", replaceAt);
    const schemaRevokeAt = sql.indexOf("REVOKE CREATE ON SCHEMA public FROM infinyx_platform_finance_executor", resetAt);
    const membershipRevokeAt = sql.indexOf("REVOKE SET OPTION FOR infinyx_platform_finance_executor FROM CURRENT_USER", schemaRevokeAt);
    expect(grantAt).toBeGreaterThanOrEqual(0);
    expect(roleAt).toBeGreaterThan(grantAt);
    expect(replaceAt).toBeGreaterThan(roleAt);
    expect(resetAt).toBeGreaterThan(replaceAt);
    expect(schemaRevokeAt).toBeGreaterThan(resetAt);
    expect(membershipRevokeAt).toBeGreaterThan(schemaRevokeAt);
  });

  it("creates and grants manual refund SECURITY DEFINER functions under the finance owner", () => {
    const sql = sqlText();
    const helperRevokeAt = sql.indexOf("REVOKE ALL ON FUNCTION public.require_rinovyx_refund_bank_evidence_review() FROM PUBLIC");
    const grantAt = sql.indexOf("GRANT infinyx_platform_finance_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE", helperRevokeAt);
    const roleAt = sql.indexOf("SET LOCAL ROLE infinyx_platform_finance_executor", grantAt);
    const beneficiaryAt = sql.indexOf("CREATE FUNCTION public.platform_record_manual_refund_beneficiary");
    const completeAt = sql.indexOf("CREATE FUNCTION public.platform_complete_manual_refund");
    const executeGrantAt = sql.indexOf("GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund");
    const functionCommentAt = sql.indexOf("COMMENT ON FUNCTION public.platform_complete_manual_refund", completeAt);
    const resetAt = sql.indexOf("RESET ROLE", completeAt);
    const schemaRevokeAt = sql.indexOf("REVOKE CREATE ON SCHEMA public FROM infinyx_platform_finance_executor", resetAt);
    const membershipRevokeAt = sql.indexOf("REVOKE SET OPTION FOR infinyx_platform_finance_executor FROM CURRENT_USER", schemaRevokeAt);
    expect(helperRevokeAt).toBeGreaterThanOrEqual(0);
    expect(roleAt).toBeGreaterThan(grantAt);
    expect(beneficiaryAt).toBeGreaterThan(roleAt);
    expect(completeAt).toBeGreaterThan(beneficiaryAt);
    expect(executeGrantAt).toBeGreaterThan(completeAt);
    expect(functionCommentAt).toBeGreaterThan(executeGrantAt);
    expect(resetAt).toBeGreaterThan(functionCommentAt);
    expect(schemaRevokeAt).toBeGreaterThan(resetAt);
    expect(membershipRevokeAt).toBeGreaterThan(schemaRevokeAt);
    expect(sql).not.toContain("ALTER FUNCTION public.platform_record_manual_refund_beneficiary");
    expect(sql).not.toContain("ALTER FUNCTION public.platform_complete_manual_refund");
  });
});
