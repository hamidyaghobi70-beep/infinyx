import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const migration = readFileSync(join(process.cwd(), "migrations/139_rinovyx_refund_idempotency_lock_order.cjs"), "utf8");

describe("RINOVYX refund idempotency lock-order migration 139", () => {
  it("locks the tenant-scoped order and idempotency key before reading a prior completion", () => {
    const orderLock = migration.indexOf("FROM public.orders");
    const idempotencyLock = migration.indexOf("pg_catalog.pg_advisory_xact_lock");
    const priorRead = migration.indexOf("SELECT * INTO existing_row");
    expect(orderLock).toBeGreaterThan(-1);
    expect(idempotencyLock).toBeGreaterThan(orderLock);
    expect(migration).toContain("pg_catalog.hashtextextended(p_tenant_id || ':' || p_idempotency_key, 0)");
    expect(priorRead).toBeGreaterThan(idempotencyLock);
  });

  it("keeps the existing payload-equality check and duplicate-key rejection", () => {
    expect(migration).toContain("existing_row.evidence_review_id=p_evidence_review_id");
    expect(migration).toContain("Refund completion idempotency key reused for different data");
    expect(migration).toContain("RETURN jsonb_build_object('kind','already_completed'");
  });

  it("preserves the privileged owner and execute-only application grant", () => {
    expect(migration).toContain("OWNER TO infinyx_platform_refund_order_executor");
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.platform_complete_manual_refund");
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION public.platform_complete_manual_refund");
    expect(migration).toContain("forward-only");
  });
});
