import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/163_rinovyx_rina_prospect_source_registry_and_usage.cjs");

describe("RINOVYX Rina source registry and usage migration 163", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\n");
  }

  it("defines a bounded, approval-gated source registry without storing secret values", () => {
    const sql = sqlText();
    expect(sql).toContain("rinovyx_rina_prospect_sources");
    expect(sql).toContain("enabled boolean NOT NULL DEFAULT false");
    expect(sql).toContain("approval_reference varchar(200) NOT NULL");
    expect(sql).toContain("approval_expires_at timestamptz");
    expect(sql).toContain("secret_reference_name varchar(160)");
    expect(sql).toContain("secret_reference_name ~ '^RINOVYX_RINA_SECRET_[A-Z0-9_]{1,140}
    expect(sql).toContain("max_results_per_request BETWEEN 1 AND 25");
    expect(sql).toContain("global_daily_request_limit BETWEEN 1 AND 100000");
    expect(sql).toContain("tenant_daily_request_limit BETWEEN 1 AND global_daily_request_limit");
    expect(sql).not.toMatch(/api[_-]?key\s+text|access[_-]?token\s+text|client[_-]?secret\s+text/iu);
  });

  it("keeps registry and usage inaccessible to the HTTP application role", () => {
    const sql = sqlText();
    expect(sql).toContain("REVOKE ALL ON public.rinovyx_rina_prospect_sources FROM PUBLIC,infinyx_app");
    expect(sql).toContain("REVOKE ALL ON public.rinovyx_rina_prospect_usage_events FROM PUBLIC,infinyx_app");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.reserve_rinovyx_rina_prospect_source_usage");
    expect(sql).toContain("LANGUAGE plpgsql");
    expect(sql.match(/SECURITY\s+DEFINER/giu)).toHaveLength(2);
    expect(sql.match(/SET\s+row_security\s*=\s*on/giu)).toHaveLength(2);
    expect(sql.match(/rolsuper\s*=\s*false\s+AND\s+rolbypassrls\s*=\s*false/giu)).toHaveLength(2);
    expect(sql.match(/session_user\s*<>\s*'rinovyx_rina_worker'/giu)).toHaveLength(2);
    expect(sql).toContain("SET search_path = pg_catalog, public");
    expect(sql).not.toMatch(/GRANT\s+[^;]+\s+TO\s+infinyx_app/iu);
    expect(sql).not.toMatch(/GRANT\s+[^;]+\s+TO\s+rinovyx_rina_worker/iu);
  });

  it("reserves provider quota under serialized global and tenant daily limits", () => {
    const sql = sqlText();
    expect(sql).toContain("reserve_rinovyx_rina_prospect_source_usage");
    expect(sql).toContain("pg_advisory_xact_lock");
    expect(sql).toContain("global_daily_request_limit");
    expect(sql).toContain("tenant_daily_request_limit");
    expect(sql).toContain("approval_expires_at");
    expect(sql).toContain("p_discovery_mode = ANY(v_modes)");
  });

  it("records append-only reservations and bounded provider outcomes", () => {
    const sql = sqlText();
    expect(sql).toContain("rinovyx_rina_prospect_usage_append_only");
    expect(sql).toContain("RINOVYX Rina prospect usage events are append-only");
    expect(sql).toContain("record_rinovyx_rina_prospect_source_result");
    expect(sql).toContain("Rina source result exceeds the registered cap");
    expect(sql).toContain("UNIQUE (source_key,request_id,event_type)");
  });

  it("supports rollback of functions and tables", () => {
    const statements: string[] = [];
    migration.down({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\n");
    expect(sql).toContain("DROP FUNCTION public.record_rinovyx_rina_prospect_source_result");
    expect(sql).toContain("DROP FUNCTION public.reserve_rinovyx_rina_prospect_source_usage");
    expect(sql).toContain("DROP TABLE public.rinovyx_rina_prospect_usage_events");
    expect(sql).toContain("DROP TABLE public.rinovyx_rina_prospect_sources");
  });
});
");
    expect(sql).toContain("max_results_per_request BETWEEN 1 AND 25");
    expect(sql).toContain("global_daily_request_limit BETWEEN 1 AND 100000");
    expect(sql).toContain("tenant_daily_request_limit BETWEEN 1 AND global_daily_request_limit");
    expect(sql).not.toMatch(/api[_-]?key\s+text|access[_-]?token\s+text|client[_-]?secret\s+text/iu);
  });

  it("keeps registry and usage inaccessible to the HTTP application role", () => {
    const sql = sqlText();
    expect(sql).toContain("REVOKE ALL ON public.rinovyx_rina_prospect_sources FROM PUBLIC,infinyx_app");
    expect(sql).toContain("REVOKE ALL ON public.rinovyx_rina_prospect_usage_events FROM PUBLIC,infinyx_app");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.reserve_rinovyx_rina_prospect_source_usage");
    expect(sql).toContain("LANGUAGE plpgsql");
    expect(sql.match(/SECURITY\s+DEFINER/giu)).toHaveLength(2);
    expect(sql.match(/SET\s+row_security\s*=\s*on/giu)).toHaveLength(2);
    expect(sql.match(/rolsuper\s*=\s*false\s+AND\s+rolbypassrls\s*=\s*false/giu)).toHaveLength(2);
    expect(sql.match(/session_user\s*<>\s*'rinovyx_rina_worker'/giu)).toHaveLength(2);
    expect(sql).toContain("SET search_path = pg_catalog, public");
    expect(sql).not.toMatch(/GRANT\s+[^;]+\s+TO\s+infinyx_app/iu);
    expect(sql).not.toMatch(/GRANT\s+[^;]+\s+TO\s+rinovyx_rina_worker/iu);
  });

  it("reserves provider quota under serialized global and tenant daily limits", () => {
    const sql = sqlText();
    expect(sql).toContain("reserve_rinovyx_rina_prospect_source_usage");
    expect(sql).toContain("pg_advisory_xact_lock");
    expect(sql).toContain("global_daily_request_limit");
    expect(sql).toContain("tenant_daily_request_limit");
    expect(sql).toContain("approval_expires_at");
    expect(sql).toContain("p_discovery_mode = ANY(v_modes)");
  });

  it("records append-only reservations and bounded provider outcomes", () => {
    const sql = sqlText();
    expect(sql).toContain("rinovyx_rina_prospect_usage_append_only");
    expect(sql).toContain("RINOVYX Rina prospect usage events are append-only");
    expect(sql).toContain("record_rinovyx_rina_prospect_source_result");
    expect(sql).toContain("Rina source result exceeds the registered cap");
    expect(sql).toContain("UNIQUE (source_key,request_id,event_type)");
  });

  it("supports rollback of functions and tables", () => {
    const statements: string[] = [];
    migration.down({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\n");
    expect(sql).toContain("DROP FUNCTION public.record_rinovyx_rina_prospect_source_result");
    expect(sql).toContain("DROP FUNCTION public.reserve_rinovyx_rina_prospect_source_usage");
    expect(sql).toContain("DROP TABLE public.rinovyx_rina_prospect_usage_events");
    expect(sql).toContain("DROP TABLE public.rinovyx_rina_prospect_sources");
  });
});
