import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/096_rinovyx_agentic_engine_operation_ledger.cjs");

describe("RINOVYX agentic engine operation ledger migration 096", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("creates a tenant-scoped durable idempotency and result store", () => {
    const sql = sqlText();
    expect(sql).toContain("rinovyx_agentic_engine_operations");
    expect(sql).toContain("UNIQUE (tenant_id, idempotency_key)");
    expect(sql).toContain("UNIQUE (tenant_id, operation_id)");
    expect(sql).toContain("request_fingerprint");
    expect(sql).toContain("result_fingerprint");
    expect(sql).toContain("result jsonb");
    expect(sql).toContain("rinovyx_agentic_engine_operation_events");
    expect(sql).toContain("BEFORE UPDATE OR DELETE ON public.rinovyx_agentic_engine_operation_events");
    expect(sql.match(/INSERT INTO public[.]rinovyx_agentic_engine_operation_events/gu)).toHaveLength(4);
    expect(sql).toContain("ENABLE ROW LEVEL SECURITY");
    expect(sql).toContain("FORCE ROW LEVEL SECURITY");
    expect(sql).toContain("REVOKE ALL ON public.rinovyx_agentic_engine_operations FROM PUBLIC, infinyx_app");
  });

  it("exposes only tenant-context-checked SECURITY DEFINER state transition functions", () => {
    const sql = sqlText();
    const names = sql.match(/CREATE FUNCTION public[.](rinovyx_agentic_engine_[a-z_]+)/gu) ?? [];
    expect(names).toHaveLength(5);
    expect(new Set(names).size).toBe(5);
    expect(sql.match(/LANGUAGE plpgsql SECURITY DEFINER/gu)).toHaveLength(5);
    expect(sql.match(/current_setting\('app[.]tenant_id', true\) IS DISTINCT FROM requested_tenant_id/gu)).toHaveLength(5);
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_agentic_engine_reserve");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_agentic_engine_complete");
  });

  it("rejects cross-request idempotency collisions and only permits one dispatch claim", () => {
    const sql = sqlText();
    expect(sql).toContain("Agentic operation idempotency or operation identifier conflict");
    expect(sql).toContain("matching_rows <> 1");
    expect(sql).toContain("IF existing.state = 'DISPATCHED' THEN RETURN false");
    expect(sql).toContain("IF existing.state <> 'RESERVED'");
  });

  it("stores results atomically with usage and accepts duplicate completion only when identical", () => {
    const sql = sqlText();
    expect(sql).toContain("Conflicting duplicate agentic completion");
    expect(sql).toContain("existing.result IS DISTINCT FROM requested_result");
    expect(sql).toContain("state='COMPLETED',usage_quantity=requested_usage_quantity");
    expect(sql).toContain("operation.state='COMPLETED'");
  });

  it("preserves ambiguous outcomes and makes the migration forward-only", () => {
    const sql = sqlText();
    expect(sql).toContain("UNKNOWN_OUTCOME");
    expect(sql).toContain("Agentic operation cannot enter unknown outcome");
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
