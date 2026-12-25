import {describe,expect,it} from "vitest";
import {readFileSync} from "node:fs";
const migration=readFileSync("migrations/149_rinovyx_refund_evidence_cleanup_queue.cjs","utf8");
const worker=readFileSync("src/core/rinovyx-refund-evidence-cleanup-worker.ts","utf8");
const router=readFileSync("src/api/platform-finance-router.ts","utf8");
describe("RINOVYX durable orphan refund-evidence cleanup contract",()=>{
 it("persists bounded attempts, leases, backoff and terminal outcomes",()=>{
  expect(migration).toContain("CREATE TABLE public.rinovyx_refund_evidence_cleanup_jobs");
  expect(migration).toContain("attempts BETWEEN 0 AND 8");
  expect(migration).toContain("lease_expires_at");
  expect(migration).toContain("next_attempt_at");
  expect(migration).toContain("'exhausted'");
 });
 it("rechecks exact-key references under the evidence advisory lock",()=>{
  expect(migration).toContain("pg_try_advisory_xact_lock(pg_catalog.hashtextextended(candidate.evidence_review_id::text,0))");
  expect(migration).toContain("WHERE e.object_key=claimed.object_key");
  expect(migration).toContain("SET status='protected'");
  expect(migration).toContain("processed_count:=processed_count+1");
  expect(migration).not.toContain("ORDER BY j.next_attempt_at,j.created_at LIMIT");
 });
 it("restricts queue writes to permission-checked enqueue and isolated worker execution",()=>{
  expect(migration).toContain("platform_check_permission(p_actor_user_id,'platform.finance.refund.complete')");
  expect(migration).toContain("TO rinovyx_financial_worker");
  expect(migration).toContain("ENABLE ROW LEVEL SECURITY");
  expect(migration).toContain("FORCE ROW LEVEL SECURITY");
 });
 it("creates cleanup SECURITY DEFINER functions under the finance owner and revokes temporary privileges",()=>{
  expect(migration).toContain("GRANT infinyx_platform_finance_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE");
  expect(migration).toContain("GRANT CREATE ON SCHEMA public TO infinyx_platform_finance_executor");
  expect(migration).toContain("SET LOCAL ROLE infinyx_platform_finance_executor");
  expect(migration).toContain("RESET ROLE");
  expect(migration).toContain("REVOKE CREATE ON SCHEMA public FROM infinyx_platform_finance_executor");
  expect(migration).toContain("REVOKE SET OPTION FOR infinyx_platform_finance_executor FROM CURRENT_USER");
  expect(migration).not.toContain("OWNER TO infinyx_platform_finance_executor");
  const roleAt=migration.indexOf("SET LOCAL ROLE infinyx_platform_finance_executor");
  const firstFunction=migration.indexOf("CREATE FUNCTION public.platform_enqueue_refund_evidence_cleanup");
  const finalGrant=migration.indexOf("GRANT EXECUTE ON FUNCTION public.rinovyx_finish_refund_evidence_cleanup");
  const reset=migration.indexOf("RESET ROLE",finalGrant);
  expect(firstFunction).toBeGreaterThan(roleAt);
  expect(finalGrant).toBeGreaterThan(firstFunction);
  expect(reset).toBeGreaterThan(finalGrant);
 });
 it("reconciles an exact-key database reference before deleting after rejected completion",()=>{
  const rejected=router.indexOf('if (outcome.kind !== "completed" && outcome.kind !== "already_completed")');
  const state=router.indexOf("platform_refund_evidence_reconciliation_state",rejected);
  const deletion=router.indexOf("deleteRinovyxRefundEvidence(storedEvidence.objectKey)",rejected);
  expect(rejected).toBeGreaterThanOrEqual(0);
  expect(state).toBeGreaterThan(rejected);
  expect(deletion).toBeGreaterThan(state);
  expect(router.slice(state,deletion)).toContain('"absent"');
  expect(router.slice(state,deletion)).toContain('"unreferenced"');
 });
 it("persists all failed compensating deletion paths",()=>{
  expect(router).toContain("persistRefundEvidenceCleanup(");
  expect(router).toContain('"upload_verification_failed"');
  expect(router).toContain('"refund_completion_rejected"');
  expect(router).toContain('"uncertain_commit_reconciliation"');
 });
 it("claims, deletes and records in one transaction",()=>{
  expect(worker).toContain('await client.query("BEGIN")');
  expect(worker).toContain("rinovyx_claim_refund_evidence_cleanup");
  expect(worker).toContain("rinovyx_finish_refund_evidence_cleanup");
  expect(worker).toContain('await client.query("COMMIT")');
 });
});
