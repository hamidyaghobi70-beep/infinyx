import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/119_rinovyx_platform_customer_case_read_review.cjs");

describe("RINOVYX platform customer-case read capability migration 119", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("adds a dedicated read-only role and one permission without expanding existing roles", () => {
    const sql = sqlText();
    expect(sql).toContain("platform_case_reviewer");
    expect(sql).toContain("platform.customer.case.read");
    expect(sql).toContain("CREATE ROLE infinyx_platform_case_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS");
    expect(sql).toContain("REVOKE CREATE ON SCHEMA public FROM infinyx_platform_case_reader");
    expect(sql).not.toContain("platform_finance_viewer', 'platform.customer.case.read");
    expect(sql).not.toContain("platform_access_admin', 'platform.customer.case.read");
  });

  it("uses SECURITY DEFINER read functions with explicit column grants and same-transaction audit writes", () => {
    const sql = sqlText();
    expect(sql.match(/SECURITY DEFINER/g)?.length).toBeGreaterThanOrEqual(2);
    expect(sql.match(/SET row_security = off/g)?.length).toBeGreaterThanOrEqual(2);
    expect(sql).toContain("ALTER FUNCTION public.platform_list_customer_cases(uuid, integer, uuid) OWNER TO infinyx_platform_case_reader");
    expect(sql).toContain("ALTER FUNCTION public.platform_get_customer_case(uuid, uuid, uuid) OWNER TO infinyx_platform_case_reader");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.platform_list_customer_cases(uuid, integer, uuid) TO infinyx_app");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.platform_get_customer_case(uuid, uuid, uuid) TO infinyx_app");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.platform_list_customer_cases(uuid, integer, uuid) FROM PUBLIC");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.platform_get_customer_case(uuid, uuid, uuid) FROM PUBLIC");
    expect(sql).toContain("INSERT INTO public.security_audit_events");
    expect(sql).toContain("p_correlation_id");
  });

  it("limits the exposed data and does not grant case mutation, contact, payment, or ledger access", () => {
    const sql = sqlText();
    expect(sql).toContain("GRANT SELECT (case_id, tenant_id, order_id, case_type, reason_code, state");
    expect(sql).toContain("GRANT SELECT (event_id, tenant_id, case_id, actor_kind, event_code, occurred_at)");
    expect(sql).not.toContain("GRANT UPDATE ON public.rinovyx_public_order_cases");
    expect(sql).not.toContain("GRANT INSERT ON public.rinovyx_public_order_cases");
    expect(sql).not.toContain("GRANT UPDATE ON public.rinovyx_public_order_case_events");
    expect(sql).not.toContain("rinovyx_financial_ledger");
    expect(sql).not.toContain("refund");
    expect(sql).not.toContain("buyer_email");
    expect(sql).not.toContain("buyer_phone");
    expect(sql).not.toContain("buyer_address");
    expect(sql).toContain("p_limit > 100");
    expect(sql).toContain("'historyTruncated'");
    expect(sql).toContain("LIMIT 500");
  });

  it("extends authorization-denial auditing for the new permission and is forward-only", () => {
    const sql = sqlText();
    expect(sql).toContain("'platform.customer.case.read'");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.platform_record_authorization_denial");
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
