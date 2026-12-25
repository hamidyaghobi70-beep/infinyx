import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migrationModule = require("../../migrations/165_rinovyx_rina_worker_retry_circuit_breaker.cjs");

function migrationSql(): string {
  const statements: string[] = [];
  migrationModule.up({ sql: (statement: string) => statements.push(statement) });
  return statements.join("\n");
}

const migration = migrationSql();

describe("Rina worker durable retry and circuit-breaker migration", () => {
  it("persists only bounded retry metadata per source, tenant and seller", () => {
    expect(migration).toContain("rinovyx_rina_prospect_source_retry_state");
    expect(migration).toContain("PRIMARY KEY (source_key, tenant_id, subject_id)");
    expect(migration).toContain("subject_id uuid NOT NULL");
    expect(migration).toContain("consecutive_failures BETWEEN 0 AND 100");
    expect(migration).toContain("next_attempt_at timestamptz");
    expect(migration).toContain("circuit_open_until timestamptz");
    expect(migration).toContain("probe_lease_until timestamptz");
    expect(migration).not.toMatch(/error_(message|text)|provider_payload|access_token|secret_value/iu);
  });

  it("forces RLS and denies direct application access", () => {
    expect(migration).toContain("ENABLE ROW LEVEL SECURITY");
    expect(migration).toContain("FORCE ROW LEVEL SECURITY");
    expect(migration).toContain("session_user = 'rinovyx_rina_worker'");
    expect(migration).toContain("REVOKE ALL ON public.rinovyx_rina_prospect_source_retry_state FROM PUBLIC,infinyx_app");
  });

  it("guards both retry-aware routines with worker identity and a non-bypass owner", () => {
    expect(migration.match(/LANGUAGE plpgsql\s+SECURITY DEFINER/giu)).toHaveLength(2);
    expect(migration.match(/SET\s+search_path\s*=\s*pg_catalog,\s*public/giu)).toHaveLength(2);
    expect(migration.match(/SET\s+row_security\s*=\s*on/giu)).toHaveLength(2);
    expect(migration.match(/session_user\s*<>\s*'rinovyx_rina_worker'/giu)).toHaveLength(2);
    expect(migration.match(/rolsuper\s*=\s*false\s+AND\s+rolbypassrls\s*=\s*false/giu)).toHaveLength(2);
    expect(migration).not.toMatch(/row_security\s*=\s*off/iu);
  });

  it("serializes reserve and outcome transitions and composes the existing quota ledger", () => {
    expect(migration.match(/pg_advisory_xact_lock\(hashtextextended\(p_source_key \|\| ':' \|\| p_tenant_id \|\| ':' \|\| p_subject_id::text, 0\)\)/giu)).toHaveLength(2);
    expect(migration).toContain("public.reserve_rinovyx_rina_prospect_source_usage(");
    expect(migration).toContain("public.record_rinovyx_rina_prospect_source_result(");
    expect(migration).toContain("probe_lease_until = v_now + interval '2 minutes'");
  });

  it("enforces bounded exponential backoff and half-open recovery", () => {
    expect(migration).toContain("LEAST(3600, 30 * (1 << LEAST(v_failures - 1, 7)))");
    expect(migration).toContain("WHEN v_failures >= 5 THEN v_now + interval '15 minutes'");
    expect(migration).toContain("v_state.consecutive_failures >= 5");
    expect(migration).toContain("v_state.probe_lease_until > v_now");
    expect(migration).toContain("consecutive_failures = 0");
    expect(migration).toContain("probe_lease_until = NULL");
  });

  it("supports rollback without touching prior quota tables", () => {
    const statements: string[] = [];
    migrationModule.down({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\n");
    expect(sql).toContain("DROP FUNCTION public.record_rinovyx_rina_prospect_source_result_with_retry");
    expect(sql).toContain("DROP FUNCTION public.reserve_rinovyx_rina_prospect_source_usage_with_retry");
    expect(sql).toContain("DROP TABLE public.rinovyx_rina_prospect_source_retry_state");
  });
});
