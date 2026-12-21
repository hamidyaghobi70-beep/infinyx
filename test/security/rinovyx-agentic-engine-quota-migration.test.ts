import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/097_rinovyx_agentic_engine_operation_quotas.cjs");

describe("RINOVYX agentic engine operation quota migration 097", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("creates versioned tenant policies and separate daily/monthly usage counters", () => {
    const sql = sqlText();
    expect(sql).toContain("rinovyx_agentic_engine_quota_policies");
    expect(sql).toContain("policy_version");
    expect(sql).toContain("daily_operation_limit");
    expect(sql).toContain("monthly_operation_limit");
    expect(sql).toContain("rinovyx_agentic_engine_quota_usage");
    expect(sql).toContain("period_kind IN ('day','month')");
    expect(sql).toContain("SELECT id,'v1-free-2026-12',20,300 FROM public.tenants");
    expect(sql).toContain("AFTER INSERT ON public.tenants");
    expect(sql).toContain("SET row_security = off");
  });

  it("enforces tenant isolation and keeps policy tables inaccessible to the application role", () => {
    const sql = sqlText();
    expect(sql.match(/ENABLE ROW LEVEL SECURITY/gu)).toHaveLength(2);
    expect(sql.match(/FORCE ROW LEVEL SECURITY/gu)).toHaveLength(2);
    expect(sql).toContain("REVOKE ALL ON public.rinovyx_agentic_engine_quota_policies FROM PUBLIC, infinyx_app");
    expect(sql).toContain("REVOKE ALL ON public.rinovyx_agentic_engine_quota_usage FROM PUBLIC, infinyx_app");
    expect(sql).toContain("current_setting('app.tenant_id',true) IS DISTINCT FROM requested_tenant_id");
  });

  it("serializes per-tenant admission and does not charge idempotent replays", () => {
    const sql = sqlText();
    expect(sql).toContain("FROM public.rinovyx_agentic_engine_quota_policies");
    expect(sql).toContain("FOR UPDATE");
    expect(sql).toContain("IF FOUND THEN");
    expect(sql).toContain("rinovyx_agentic_engine_reserve(");
    expect(sql).toContain("day_count >= policy.daily_operation_limit OR month_count >= policy.monthly_operation_limit");
    expect(sql).toContain("DO UPDATE SET operation_count=public.rinovyx_agentic_engine_quota_usage.operation_count+1");
    expect(sql).toContain("rinovyx_agentic_engine_reserve_with_quota");
  });

  it("fails closed when no enabled policy exists and keeps migration forward-only", () => {
    const sql = sqlText();
    expect(sql).toContain("IF NOT FOUND OR NOT policy.enabled THEN");
    expect(sql).toContain("RETURN;");
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
