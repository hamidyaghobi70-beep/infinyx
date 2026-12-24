import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/166_rinovyx_rina_worker_live_consent_gate.cjs");

function migrationSql(): string {
  const statements: string[] = [];
  migration.up({ sql: (statement: string) => statements.push(statement) });
  return statements.join("\n");
}

describe("Rina live seller-consent reservation gate migration", () => {
  it("rechecks enabled consent and the exact discovery mode before reserving provider quota", () => {
    const sql = migrationSql();
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.reserve_rinovyx_rina_prospect_source_usage_with_retry");
    expect(sql).toContain("pref.tenant_id = p_tenant_id");
    expect(sql).toContain("pref.user_id = p_subject_id");
    expect(sql).toContain("pref.enabled = true");
    expect(sql).toContain("p_discovery_mode = ANY(pref.discovery_modes)");
    expect(sql).toContain("RETURN false");
    const sellerLock = sql.indexOf("'rina-consent:' || p_tenant_id");
    const consentCheck = sql.indexOf("FROM public.rinovyx_rina_prospect_preferences");
    const quotaReservation = sql.indexOf("public.reserve_rinovyx_rina_prospect_source_usage(");
    expect(sellerLock).toBeGreaterThanOrEqual(0);
    expect(sellerLock).toBeLessThan(consentCheck);
    expect(consentCheck).toBeLessThan(quotaReservation);
    expect(sql).toContain("rinovyx_rina_prospect_consent_update_lock");
    expect(sql).toContain("rinovyx_rina_prospect_consent_delete_lock");
    expect(sql).toContain("BEFORE UPDATE OF enabled, discovery_modes");
    expect(sql).toContain("BEFORE DELETE");
  });

  it("preserves the dedicated worker identity, RLS and non-bypass owner checks", () => {
    const sql = migrationSql();
    expect(sql).toContain("session_user <> 'rinovyx_rina_worker'");
    expect(sql).toContain("SET search_path = pg_catalog, public");
    expect(sql).toContain("SET row_security = on");
    expect(sql).toContain("rolsuper = false AND rolbypassrls = false");
    expect(sql).not.toMatch(/row_security\s*=\s*off/iu);
    expect(sql).not.toMatch(/CREATE\s+ROLE|GRANT\s+[^;]*\bBYPASSRLS\b/iu);
  });

  it("keeps quota, retry backoff and half-open circuit behavior after the consent gate", () => {
    const sql = migrationSql();
    expect(sql).toContain("next_attempt_at > v_now");
    expect(sql).toContain("circuit_open_until > v_now");
    expect(sql).toContain("probe_lease_until > v_now");
    expect(sql).toContain("public.reserve_rinovyx_rina_prospect_source_usage(");
    expect(sql).toContain("probe_lease_until = v_now + interval '2 minutes'");
  });

  it("restores the previous retry reservation routine on rollback", () => {
    const statements: string[] = [];
    migration.down({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\n");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.reserve_rinovyx_rina_prospect_source_usage_with_retry");
    expect(sql).not.toContain("FROM public.rinovyx_rina_prospect_preferences");
    expect(sql).toContain("DROP FUNCTION public.lock_rinovyx_rina_prospect_consent_change()");
    expect(sql).not.toContain("DROP FUNCTION public.reserve_rinovyx_rina_prospect_source_usage_with_retry");
  });
});
