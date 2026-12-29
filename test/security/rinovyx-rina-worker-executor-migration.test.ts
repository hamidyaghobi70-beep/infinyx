import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/202_rinovyx_rina_worker_least_privilege_executor.cjs");

function migrationSql(): string {
  const statements: string[] = [];
  migration.up({ sql: (statement: string) => statements.push(statement) });
  return statements.join("\n");
}

describe("RINOVYX Rina worker least-privilege migration 202", () => {
  it("fails closed unless all six Rina routines are SECURITY DEFINER with a pinned search path and row security", () => {
    const sql = migrationSql();
    expect(sql).toContain("v_function_count <> 6");
    expect(sql).toContain("p.prosecdef = true");
    expect(sql).toContain("search_path=pg_catalog, public");
    expect(sql).toContain("row_security=on");
    expect(sql).toContain("Rina worker SECURITY DEFINER routines are incomplete");
  });

  it("creates a non-login NOBYPASSRLS executor and a separate bounded worker login without embedding credentials", () => {
    const sql = migrationSql();
    expect(sql).toContain("CREATE ROLE infinyx_rina_worker_executor");
    expect(sql).toContain("CREATE ROLE rinovyx_rina_worker");
    expect(sql).toContain("NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE");
    expect(sql).toContain("LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE");
    expect(sql).toContain("NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 2");
    expect(sql).not.toContain("PASSWORD");
    expect(sql).toContain("Pre-existing Rina worker or executor role memberships are not permitted");
    expect(sql).toContain("REVOKE rinovyx_rina_worker FROM CURRENT_USER");
    expect(sql).toContain("REVOKE infinyx_rina_worker_executor FROM CURRENT_USER");
    expect(sql).toContain("GRANT CONNECT ON DATABASE");
  });

  it("transfers all six SECURITY DEFINER routines to the NOBYPASSRLS executor", () => {
    const sql = migrationSql();
    for (const fn of [
      "rinovyx_rina_worker_list_targets(integer)",
      "rinovyx_rina_worker_ingest_prospects(text, uuid, jsonb)",
      "reserve_rinovyx_rina_prospect_source_usage(varchar, text, varchar, uuid)",
      "record_rinovyx_rina_prospect_source_result(varchar, text, varchar, uuid, varchar, smallint)",
      "reserve_rinovyx_rina_prospect_source_usage_with_retry(varchar, text, uuid, varchar, uuid)",
      "record_rinovyx_rina_prospect_source_result_with_retry(varchar, text, uuid, varchar, uuid, varchar, smallint)"
    ]) {
      expect(sql).toContain(`ALTER FUNCTION public.${fn}\n    OWNER TO infinyx_rina_worker_executor`);
    }
    expect(sql).toContain("GRANT infinyx_rina_worker_executor TO CURRENT_USER");
    expect(sql).toContain("WITH SET TRUE, INHERIT FALSE");
    expect(sql).toContain("SET ROLE infinyx_rina_worker_executor");
    expect(sql).toContain("RESET ROLE");
    expect(sql).toContain("REVOKE SET OPTION FOR infinyx_rina_worker_executor");
    expect(sql).toContain("REVOKE infinyx_rina_worker_executor FROM CURRENT_USER");
    expect(sql).toContain("All Rina SECURITY DEFINER routines must be owned by the dedicated NOBYPASSRLS executor");
  });

  it("grants the executor only required RLS-aware access and the login only source-registry metadata", () => {
    const sql = migrationSql();
    expect(sql).toMatch(/GRANT SELECT \(\s*tenant_id, user_id, enabled, discovery_modes, updated_at, last_discovery_at\s*\) ON public\.rinovyx_rina_prospect_preferences\s+TO infinyx_rina_worker_executor/);
    expect(sql).toContain("GRANT UPDATE (last_discovery_at)");
    expect(sql).toMatch(/GRANT SELECT \(\s*product_id, tenant_id, name, archived_at, updated_at,/);
    expect(sql).toContain("GRANT SELECT (id, name, business_description)");
    expect(sql).toContain("GRANT SELECT, INSERT, UPDATE");
    expect(sql).toContain("ON public.rinovyx_rina_leads");
    expect(sql).toMatch(/GRANT INSERT\s+ON public\.rinovyx_rina_lead_events/);
    expect(sql).toMatch(/GRANT SELECT \(tenant_id, internal_user_id, status\)\s+ON public\.tenant_memberships\s+TO infinyx_rina_worker_executor/);
    expect(sql).toMatch(/GRANT SELECT \(\s*source_key, tenant_id, request_id, discovery_mode, event_type, created_at\s*\) ON public\.rinovyx_rina_prospect_usage_events/);
    expect(sql).toMatch(/GRANT INSERT \(\s*event_id, source_key, tenant_id, request_id, discovery_mode, event_type, result_count\s*\) ON public\.rinovyx_rina_prospect_usage_events/);
    expect(sql).toMatch(/GRANT SELECT \(\s*source_key, tenant_id, subject_id, consecutive_failures,/);
    expect(sql).toContain("secret_reference_name");
    expect(sql).toContain("TO rinovyx_rina_worker");
    expect(sql).not.toMatch(/GRANT\s+(SELECT|INSERT|UPDATE|DELETE)\s+ON\s+public\.(?:products|tenants|rinovyx_rina_prospect_preferences|rinovyx_rina_leads|rinovyx_rina_lead_events|rinovyx_rina_prospect_usage_events|rinovyx_rina_prospect_source_retry_state)\s+TO\s+rinovyx_rina_worker/iu);
    expect(sql).toContain("FOR SHARE row locking requires UPDATE privilege");
    expect(sql).toContain("GRANT UPDATE (source_key)");
  });

  it("allows only four worker API functions and rejects direct table, sequence, and unexpected function privileges", () => {
    const sql = migrationSql();
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_rina_worker_list_targets(integer)");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_rina_worker_ingest_prospects(text, uuid, jsonb)");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.reserve_rinovyx_rina_prospect_source_usage_with_retry");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.record_rinovyx_rina_prospect_source_result_with_retry");
    expect(sql).toContain("FROM PUBLIC");
    expect(sql).toContain("FROM infinyx_app");
    expect(sql).toContain("FROM rinovyx_runtime");
    expect(sql).toContain("FROM rinovyx_app");
    expect(sql).toContain("FROM rinovyx_rina_worker");
    expect(sql).toContain("must not receive table-level privileges");
    expect(sql).toContain("unexpected column privileges outside approved source metadata");
    expect(sql).toContain("must not receive sequence privileges");
    expect(sql).toContain("can execute an unexpected SECURITY DEFINER routine");
    expect(sql).toContain("has_column_privilege");
    expect(sql).toContain("has_sequence_privilege");
    expect(sql).toContain("REVOKE CREATE ON SCHEMA public");
  });

  it("is forward-only", () => {
    expect(() => migration.down({ sql: () => undefined })).toThrow(
      /forward-only: Rina worker execution must remain isolated/
    );
  });
});
