import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const migration = readFileSync(join(process.cwd(), "migrations/137_rinovyx_refund_evidence_reconciliation.cjs"), "utf8");
const router = readFileSync(join(process.cwd(), "src/api/platform-finance-router.ts"), "utf8");

describe("RINOVYX refund evidence reconciliation", () => {
  it("uses a permission-checked SECURITY DEFINER function with a restricted owner", () => {
    expect(migration).toContain("CREATE FUNCTION public.platform_refund_evidence_reconciliation_state");
    expect(migration).toContain("LANGUAGE plpgsql SECURITY DEFINER");
    expect(migration).toContain("SET row_security = off");
    expect(migration).toContain("GRANT infinyx_platform_finance_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE");
    expect(migration).toContain("SET LOCAL ROLE infinyx_platform_finance_executor");
    expect(migration).not.toContain("OWNER TO infinyx_platform_finance_executor");
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.platform_refund_evidence_reconciliation_state");
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION public.platform_refund_evidence_reconciliation_state");
    expect(migration).toContain("platform_check_permission(p_actor_user_id,'platform.finance.refund.complete') IS DISTINCT FROM 'allowed'");
  });

  it("distinguishes exact committed evidence, mismatched evidence and confirmed absence", () => {
    expect(migration).toContain("RETURN 'matched'");
    expect(migration).toContain("RETURN 'mismatch'");
    expect(migration).toContain("RETURN 'unreferenced'");
    expect(migration).toContain("RETURN 'absent'");
    expect(migration).toContain("WHERE object_key=p_object_key");
    expect(migration).toContain("AND object_key=p_object_key");
    expect(migration).toContain("another committed row must");
    expect(migration).toContain("RETURN 'mismatch';");
    expect(migration).toContain("RETURN 'absent';");
    expect(migration).toContain("AND sha256=p_sha256");
    expect(migration).toContain("AND size_bytes=p_size_bytes");
    expect(migration).toContain("AND content_type=p_content_type");
    expect(migration).toContain("p_object_key IS DISTINCT FROM 'refund-evidence/'||p_evidence_review_id::text||'/'||p_sha256");
  });

  it("enforces the evidence-ID advisory lock at the database insert boundary", () => {
    expect(migration).toContain("CREATE FUNCTION public.lock_rinovyx_refund_evidence_review_insert()");
    expect(migration).toContain("pg_catalog.pg_advisory_xact_lock(");
    expect(migration).toContain("NEW.evidence_review_id::text");
    expect(migration).toContain("CREATE TRIGGER rinovyx_refund_evidence_review_insert_lock");
    expect(migration).toContain("BEFORE INSERT ON public.rinovyx_refund_bank_evidence_reviews");
    expect(migration).toContain("EXECUTE FUNCTION public.lock_rinovyx_refund_evidence_review_insert()");
  });

  it("uses the same order-then-idempotency-then-evidence lock order as direct database completion", () => {
    const orderLock = "SELECT public.platform_lock_refund_order($1::uuid, $2::text, $3::uuid) AS locked";
    expect(router).toContain(orderLock);
    expect(migration).toContain("CREATE FUNCTION public.platform_lock_refund_order");
    expect(migration).toContain("LANGUAGE plpgsql SECURITY DEFINER");
    expect(migration).toContain("SET row_security = off");
    expect(migration).toContain("GRANT infinyx_platform_refund_order_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE");
    expect(migration).toContain("SET LOCAL ROLE infinyx_platform_refund_order_executor");
    expect(migration).toContain("REVOKE SET OPTION FOR infinyx_platform_refund_order_executor FROM CURRENT_USER");
    expect(migration).toContain("OWNER TO infinyx_platform_refund_order_executor");
    expect(migration).toContain("ALTER FUNCTION public.platform_record_manual_refund_beneficiary(");
    expect(migration).toContain("CREATE ROLE infinyx_platform_refund_order_executor NOLOGIN INHERIT BYPASSRLS");
    expect(migration).toContain("GRANT infinyx_platform_finance_executor TO infinyx_platform_refund_order_executor");
    expect(migration).toContain("GRANT SELECT (tenant_id, order_id) ON public.orders TO infinyx_platform_refund_order_executor");
    expect(migration).toContain("GRANT UPDATE (status) ON public.orders TO infinyx_platform_refund_order_executor");
    expect(migration).toContain("REVOKE UPDATE (order_id) ON public.orders FROM infinyx_platform_finance_executor");
    const financeRoleAt = migration.indexOf("SET LOCAL ROLE infinyx_platform_finance_executor");
    const reconciliationAt = migration.indexOf("CREATE FUNCTION public.platform_refund_evidence_reconciliation_state");
    const financeResetAt = migration.indexOf("RESET ROLE", reconciliationAt);
    const refundRoleCreateAt = migration.indexOf("CREATE ROLE infinyx_platform_refund_order_executor");
    const refundRoleAt = migration.indexOf("SET LOCAL ROLE infinyx_platform_refund_order_executor");
    const lockFunctionAt = migration.indexOf("CREATE FUNCTION public.platform_lock_refund_order");
    const refundResetAt = migration.indexOf("RESET ROLE", lockFunctionAt);
    expect(reconciliationAt).toBeGreaterThan(financeRoleAt);
    expect(financeResetAt).toBeGreaterThan(reconciliationAt);
    expect(refundRoleCreateAt).toBeGreaterThan(financeResetAt);
    expect(refundRoleAt).toBeGreaterThan(refundRoleCreateAt);
    expect(lockFunctionAt).toBeGreaterThan(refundRoleAt);
    expect(refundResetAt).toBeGreaterThan(lockFunctionAt);
    expect(migration).toContain("platform_check_permission(p_actor_user_id,'platform.finance.refund.complete') IS DISTINCT FROM 'allowed'");
    expect(migration).toContain("FROM public.orders");
    expect(migration).toContain("FOR UPDATE");
    expect(migration).toContain("CREATE FUNCTION public.reject_rinovyx_order_identity_mutation()");
    expect(migration).toContain("NEW.order_id IS DISTINCT FROM OLD.order_id");
    expect(migration).toContain("NEW.tenant_id IS DISTINCT FROM OLD.tenant_id");
    expect(migration).toContain("CREATE TRIGGER rinovyx_order_identity_immutable");
    const advisoryLock = "pg_advisory_xact_lock(hashtextextended($1,0))";
    const idempotencyLock = router.indexOf(advisoryLock);
    const evidenceLock = router.indexOf(advisoryLock, idempotencyLock + advisoryLock.length);
    expect(router).toContain(advisoryLock);
    expect(migration).toContain("pg_advisory_xact_lock(hashtextextended(p_evidence_review_id::text,0))");
    expect(router.indexOf(orderLock)).toBeLessThan(idempotencyLock);
    expect(idempotencyLock).toBeGreaterThan(-1);
    expect(evidenceLock).toBeGreaterThan(idempotencyLock);
    expect(evidenceLock).toBeLessThan(router.indexOf("storedEvidence = await storeRinovyxRefundEvidence("));
    expect(router).toContain("`${tenantId}:${idempotencyKey}`");
  });

  it("cleans up a failed storage verification when the uploaded key is provably unreferenced", () => {
    expect(router).toContain('if (state.rows[0]?.state === "absent" || state.rows[0]?.state === "unreferenced")');
    expect(router).toContain("const deleted = await deleteRinovyxRefundEvidence(expectedObjectKey)");
  });

  it("deletes only absent or provably unreferenced objects and retains referenced mismatches", () => {
    expect(router).toContain('state.rows[0]?.state === "absent" || state.rows[0]?.state === "unreferenced"');
    expect(router).toContain('if (result === null)');
    expect(router).toContain("reconcileUncertainRefundEvidence(");
    expect(router).toContain('outcome.kind !== "completed" && outcome.kind !== "already_completed"');
    expect(router).toContain("cleanupPending: !deleted");
    expect(router).toContain("if (!storedEvidence)");
    expect(router).toContain("expectedObjectKey");
    expect(router).toContain("platform_refund_evidence_reconciliation_state(");
  });
});
