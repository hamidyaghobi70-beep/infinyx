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

  it("creates case-reader SECURITY DEFINER functions under the dedicated owner role with bounded SET membership", () => {
    const sql = sqlText();
    expect(sql).toContain("GRANT infinyx_platform_case_reader TO CURRENT_USER WITH SET TRUE, INHERIT FALSE");
    expect(sql).toContain("SET LOCAL ROLE infinyx_platform_case_reader");
    expect(sql).toContain("REVOKE SET OPTION FOR infinyx_platform_case_reader FROM CURRENT_USER");
    const setRoleAt = sql.indexOf("\\n    SET LOCAL ROLE infinyx_platform_case_reader;");
    const listFunctionAt = sql.indexOf("\\n    CREATE FUNCTION public.platform_list_customer_cases(");
    const getFunctionAt = sql.indexOf("\\n    CREATE FUNCTION public.platform_get_customer_case(");
    const listOwnerAt = sql.indexOf("ALTER FUNCTION public.platform_list_customer_cases(uuid, integer, uuid) OWNER TO infinyx_platform_case_reader");
    const getOwnerAt = sql.indexOf("ALTER FUNCTION public.platform_get_customer_case(uuid, uuid, uuid) OWNER TO infinyx_platform_case_reader");
    const revokeListAt = sql.indexOf("REVOKE ALL ON FUNCTION public.platform_list_customer_cases(uuid, integer, uuid) FROM PUBLIC");
    const grantListAt = sql.indexOf("GRANT EXECUTE ON FUNCTION public.platform_list_customer_cases(uuid, integer, uuid) TO infinyx_app");
    const resetRoleAt = sql.lastIndexOf("\\n    RESET ROLE;");
    const revokeSetAt = sql.indexOf("REVOKE SET OPTION FOR infinyx_platform_case_reader FROM CURRENT_USER");
    expect(revokeListAt).toBeGreaterThan(getOwnerAt);
    expect(grantListAt).toBeGreaterThan(revokeListAt);
    expect(resetRoleAt).toBeGreaterThan(grantListAt);
    expect(setRoleAt).toBeGreaterThanOrEqual(0);
    expect(listFunctionAt).toBeGreaterThan(setRoleAt);
    expect(getFunctionAt).toBeGreaterThan(listFunctionAt);
    expect(listOwnerAt).toBeGreaterThan(getFunctionAt);
    expect(getOwnerAt).toBeGreaterThan(listOwnerAt);
    expect(resetRoleAt).toBeGreaterThan(getOwnerAt);
    expect(revokeSetAt).toBeGreaterThan(resetRoleAt);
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
    expect(sql).toContain("GRANT infinyx_platform_finance_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE");
    expect(sql).toContain("GRANT CREATE ON SCHEMA public TO infinyx_platform_finance_executor");
    expect(sql).toContain("SET LOCAL ROLE infinyx_platform_finance_executor");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.platform_record_authorization_denial");
    expect(sql).toContain("RESET ROLE");
    expect(sql).toContain("REVOKE CREATE ON SCHEMA public FROM infinyx_platform_finance_executor");
    expect(sql).toContain("REVOKE SET OPTION FOR infinyx_platform_finance_executor FROM CURRENT_USER");
    expect(sql.indexOf("GRANT CREATE ON SCHEMA public TO infinyx_platform_finance_executor")).toBeLessThan(sql.indexOf("SET LOCAL ROLE infinyx_platform_finance_executor"));
    expect(sql.indexOf("SET LOCAL ROLE infinyx_platform_finance_executor")).toBeLessThan(sql.indexOf("CREATE OR REPLACE FUNCTION public.platform_record_authorization_denial"));
    expect(sql.indexOf("CREATE OR REPLACE FUNCTION public.platform_record_authorization_denial")).toBeLessThan(sql.indexOf("RESET ROLE"));
    expect(sql.indexOf("RESET ROLE")).toBeLessThan(sql.indexOf("REVOKE CREATE ON SCHEMA public FROM infinyx_platform_finance_executor"));
    expect(sql.indexOf("REVOKE CREATE ON SCHEMA public FROM infinyx_platform_finance_executor")).toBeLessThan(sql.indexOf("REVOKE SET OPTION FOR infinyx_platform_finance_executor FROM CURRENT_USER"));
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
