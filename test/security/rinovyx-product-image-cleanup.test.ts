import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const migration = readFileSync("migrations/187_rinovyx_product_image_cleanup_queue.cjs", "utf8");
const worker = readFileSync("src/core/rinovyx-product-image-cleanup-worker.ts", "utf8");
const router = readFileSync("src/api/rinovyx-store-router.ts", "utf8");
const server = readFileSync("src/server.ts", "utf8");

describe("RINOVYX durable private product-image cleanup contract", () => {
  it("persists bounded attempts, leases, backoff and terminal outcomes", () => {
    expect(migration).toContain("CREATE TABLE public.rinovyx_product_image_cleanup_jobs");
    expect(migration).toContain("attempts BETWEEN 0 AND 8");
    expect(migration).toContain("lease_expires_at");
    expect(migration).toContain("next_attempt_at");
    expect(migration).toContain("'exhausted'");
    expect(migration).toContain("'protected'");
  });

  it("queues replaced and deleted objects atomically with metadata changes", () => {
    expect(migration).toContain("AFTER UPDATE OF object_key");
    expect(migration).toContain("AFTER DELETE ON public.rinovyx_private_product_images");
    expect(migration).toContain("rinovyx_queue_product_image_cleanup_after_change");
    expect(migration).toContain("current_setting('app.tenant_id',true)");
    expect(migration).toContain("IF TG_OP='UPDATE' THEN");
    expect(migration).toContain("IF NEW.object_key IS NOT DISTINCT FROM OLD.object_key THEN");
  });

  it("restricts queue access to the app enqueue function and isolated worker", () => {
    expect(migration).toContain("ENABLE ROW LEVEL SECURITY");
    expect(migration).toContain("FORCE ROW LEVEL SECURITY");
    expect(migration).toContain("REVOKE ALL ON public.rinovyx_product_image_cleanup_jobs FROM PUBLIC");
    expect(migration).toContain("GRANT rinovyx_product_image_cleanup_worker TO rinovyx_financial_worker");
    expect(migration).toContain("CREATE ROLE infinyx_product_image_cleanup_executor NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE");
    expect(migration).toContain("CREATE ROLE rinovyx_product_image_cleanup_worker NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE");
    expect(migration).toContain("refusing to adopt unknown attributes");
    expect(migration).not.toContain("ALTER ROLE infinyx_product_image_cleanup_executor");
    expect(migration).not.toContain("ALTER ROLE rinovyx_product_image_cleanup_worker");
    expect(migration).toContain("pg_has_role(session_user,'rinovyx_product_image_cleanup_worker','MEMBER')");
    expect(migration).toContain("pg_has_role(session_user,'infinyx_app','MEMBER')");
  });

  it("rechecks the exact object key before deleting and protects a referenced object", () => {
    expect(migration).toContain("WHERE image.object_key=claimed.object_key");
    expect(migration).toContain("SET status='protected'");
    expect(migration).toContain("pg_try_advisory_xact_lock(pg_catalog.hashtextextended(candidate.object_key,0))");
  });

  it("queues failed uploads and runs cleanup only with attested private storage", () => {
    expect(router).toContain("rinovyx_enqueue_product_image_cleanup");
    expect(router).toContain('"upload_verification_failed"');
    expect(router).toContain('"upload_commit_uncertain"');
    expect(server).toContain("createRinovyxProductImageCleanupWorkerModule");
    expect(server).toContain("isRinovyxProductImageStorageConfigured()");
  });

  it("claims, deletes and records in one recoverable worker transaction", () => {
    expect(worker).toContain('await client.query("BEGIN")');
    expect(worker).toContain("rinovyx_claim_product_image_cleanup");
    expect(worker).toContain("rinovyx_finish_product_image_cleanup");
    expect(worker).toContain('await client.query("COMMIT")');
  });
});
