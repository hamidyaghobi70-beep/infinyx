import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/138_rinovyx_manual_refund_evidence_read.cjs");
const routerSource = require("node:fs").readFileSync(new URL("../../src/api/platform-finance-router.ts", import.meta.url), "utf8");

function migrationSql(): string {
  const statements: string[] = [];
  migration.up({ sql: (statement: string) => statements.push(statement) });
  return statements.join("\\n");
}

describe("RINOVYX private refund evidence read migration 138", () => {
  it("fails closed when the evidence read function or prerequisites already exist", () => {
    const sql = migrationSql();
    expect(sql).toContain("to_regprocedure('public.platform_read_manual_refund_evidence(uuid,uuid,text)')");
    expect(sql).toContain("Refund evidence read prerequisites are missing");
  });

  it("binds the actor to the transaction identity and checks the dedicated finance permission", () => {
    const sql = migrationSql();
    expect(sql).toContain("current_setting('app.user_id',true)");
    expect(sql).toContain("platform_check_permission(p_actor_user_id,'platform.finance.refund.complete')");
    expect(sql).toContain("ERRCODE='42501'");
  });

  it("keeps metadata lookup unaudited and exposes a separate permission-checked audit function", () => {
    const sql = migrationSql();
    const readFunction = sql.slice(
      sql.indexOf("CREATE FUNCTION public.platform_read_manual_refund_evidence"),
      sql.indexOf("CREATE FUNCTION public.platform_record_manual_refund_evidence_viewed")
    );
    expect(readFunction).not.toContain("INSERT INTO public.security_audit_events");
    expect(readFunction).toContain("'evidenceReviewId',evidence.evidence_review_id");
    expect(readFunction).toContain("'objectKey',evidence.object_key");
    expect(readFunction).toContain("'sha256',evidence.sha256");
    expect(readFunction).not.toContain("createDownloadUrl");
    expect(sql).toContain("CREATE FUNCTION public.platform_record_manual_refund_evidence_viewed");
    expect(sql).toContain("INSERT INTO public.security_audit_events");
    expect(sql).toContain("'manual_refund_evidence_viewed'");
    expect(sql).toContain("'rinovyx.refund.evidence'");
    expect(sql).toContain("evidence_count <> 1");
  });

  it("records the view only after the storage read and verification in the route", () => {
    const route = routerSource;
    const storageRead = route.indexOf("const bytes = await readRinovyxRefundEvidence(");
    const failedReadGuard = route.indexOf("if (!bytes)", storageRead);
    const auditCall = route.indexOf("platform_record_manual_refund_evidence_viewed");
    const responseSend = route.indexOf("response.status(200).send(bytes)");
    expect(storageRead).toBeGreaterThan(-1);
    expect(failedReadGuard).toBeGreaterThan(storageRead);
    expect(failedReadGuard).toBeLessThan(auditCall);
    expect(route.slice(failedReadGuard, auditCall)).toContain("private_refund_evidence_unavailable");
    expect(auditCall).toBeGreaterThan(failedReadGuard);
    expect(responseSend).toBeGreaterThan(auditCall);
  });

  it("creates both SECURITY DEFINER functions under the restricted finance owner and revokes temporary privileges", () => {
    const sql = migrationSql();
    expect(sql).toContain("GRANT infinyx_platform_finance_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE");
    expect(sql).toContain("GRANT CREATE ON SCHEMA public TO infinyx_platform_finance_executor");
    expect(sql).toContain("SET LOCAL ROLE infinyx_platform_finance_executor");
    expect(sql).toContain("RESET ROLE");
    expect(sql).toContain("REVOKE CREATE ON SCHEMA public FROM infinyx_platform_finance_executor");
    expect(sql).toContain("REVOKE SET OPTION FOR infinyx_platform_finance_executor FROM CURRENT_USER");
    expect(sql).not.toContain("OWNER TO infinyx_platform_finance_executor");
    const roleAt = sql.indexOf("SET LOCAL ROLE infinyx_platform_finance_executor");
    const firstFunctionAt = sql.indexOf("CREATE FUNCTION public.platform_read_manual_refund_evidence");
    const secondFunctionAt = sql.indexOf("CREATE FUNCTION public.platform_record_manual_refund_evidence_viewed");
    const resetAt = sql.indexOf("RESET ROLE", secondFunctionAt);
    expect(firstFunctionAt).toBeGreaterThan(roleAt);
    expect(secondFunctionAt).toBeGreaterThan(firstFunctionAt);
    expect(resetAt).toBeGreaterThan(secondFunctionAt);
  });

  it("grants the application role execute-only access and keeps the migration forward-only", () => {
    const sql = migrationSql();
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.platform_read_manual_refund_evidence");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.platform_read_manual_refund_evidence");
    expect(migration.down.toString()).toContain("forward-only");
  });
});
