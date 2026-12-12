import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const settlementLedgerMigration = require("../../migrations/030_rinovyx_daily_settlement_ledger.cjs");
const commissionRateRulesMigration = require("../../migrations/034_rinovyx_store_commission_rate_rules.cjs");
const apparelCategoryPolicyMigration = require("../../migrations/056_rinovyx_apparel_bags_category_policy_v2.cjs");
const commissionBasisAndTermsMigration = require("../../migrations/057_rinovyx_commission_basis_and_terms_digest.cjs");
const growthEngineMigration = require("../../migrations/058_rinovyx_growth_engine_foundation.cjs");
const growthIngestionMigration = require("../../migrations/059_rinovyx_growth_public_ingestion.cjs");
const financialForwardOnlyMigrations = [
  ["031_settlement_idempotency", require("../../migrations/031_rinovyx_settlement_idempotency_guards.cjs")],
  ["032_commission_disputes", require("../../migrations/032_rinovyx_commission_disputes.cjs")],
  ["033_financial_adjustments", require("../../migrations/033_rinovyx_financial_adjustments.cjs")],
  ["035_suspension_cutoff", require("../../migrations/035_rinovyx_suspension_cutoff_reference.cjs")],
  ["036_disputed_statement_amounts", require("../../migrations/036_rinovyx_disputed_statement_amounts.cjs")],
  ["037_payment_submitter_separation", require("../../migrations/037_rinovyx_payment_submitter_separation.cjs")]
] as const;

const migrations = [
  ["001_initial_tenant_schema.cjs", require("../../migrations/001_initial_tenant_schema.cjs"), ["CREATE TABLE tenants", "CREATE TABLE tenant_memberships", "FORCE ROW LEVEL SECURITY"]],
  ["002_membership_lifecycle.cjs", require("../../migrations/002_membership_lifecycle.cjs"), ["membership_id uuid", "generation integer", "tenant_membership_audit_events", "DEFERRABLE INITIALLY DEFERRED"]],
  ["003_tenant_invitations.cjs", require("../../migrations/003_tenant_invitations.cjs"), ["tenant_invitations", "tenant_invitation_delivery_outbox", "identity_fingerprint", "token_hash", "FORCE ROW LEVEL SECURITY"]],
  ["004_internal_identity_foundation.cjs", require("../../migrations/004_internal_identity_foundation.cjs"), ["CREATE TABLE users", "CREATE TABLE user_external_identities", "UNIQUE (issuer, subject)", "prevent_external_identity_mutation"]],
  ["005_internal_user_membership_mapping.cjs", require("../../migrations/005_internal_user_membership_mapping.cjs"), ["internal_user_id uuid", "REFERENCES users (id)", "internal_user_legacy_consistency"]],
  ["006_web_sessions.cjs", require("../../migrations/006_web_sessions.cjs"), ["CREATE TABLE web_sessions", "session_id_hash", "encrypted_token_bundle"]],
  ["007_web_login_transactions.cjs", require("../../migrations/007_web_login_transactions.cjs"), ["CREATE TABLE web_login_transactions", "state_hash", "encrypted_transaction"]],
  ["008_external_identity_lifecycle.cjs", require("../../migrations/008_external_identity_lifecycle.cjs"), ["user_external_identity_lifecycle", "user_external_identity_lifecycle_events", "immutable"]],
  ["009_identity_security_transactions.cjs", require("../../migrations/009_identity_security_transactions.cjs"), ["identity_security_transactions", "identity_step_up_grants"]],
  ["010_external_identity_link_workflow.cjs", require("../../migrations/010_external_identity_link_workflow.cjs"), ["identity_security_audit_events", "identity_session_revocation_outbox"]],
  ["011_external_identity_unlink_audit.cjs", require("../../migrations/011_external_identity_unlink_audit.cjs"), ["identity_security_audit_events", "unlink"]],
  ["012_user_account_security_lifecycle.cjs", require("../../migrations/012_user_account_security_lifecycle.cjs"), ["user_account_security", "user_account_security_events"]],
  ["013_account_session_revocation_outbox.cjs", require("../../migrations/013_account_session_revocation_outbox.cjs"), ["user_account_session_revocation_outbox"]],
  ["014_account_recovery_workflow.cjs", require("../../migrations/014_account_recovery_workflow.cjs"), ["user_account_recovery_transactions", "user_account_recovery_audit_events"]],
  ["015_database_owned_session_revocation_completion.cjs", require("../../migrations/015_database_owned_session_revocation_completion.cjs"), ["complete_identity_session_revocation", "complete_user_account_session_revocation"]],
  ["016_durable_session_refresh_reservation.cjs", require("../../migrations/016_durable_session_refresh_reservation.cjs"), ["refresh_attempt_id"]],
  ["020_security_audit_events.cjs", require("../../migrations/020_security_audit_events.cjs"), ["CREATE TABLE security_audit_events", "append-only", "FORCE ROW LEVEL SECURITY", "current_setting('app.tenant_id', true)"]],
  ["021_append_only_tenant_membership_audit.cjs", require("../../migrations/021_append_only_tenant_membership_audit.cjs"), ["tenant_membership_audit_events", "tenant_invitation_audit_events", "tenant_memberships", "tenant_invitations", "append-only", "BEFORE UPDATE OR DELETE", "BEFORE DELETE"]],
  ["022_api_rate_limit_counters.cjs", require("../../migrations/022_api_rate_limit_counters.cjs"), ["api_rate_limit_counters", "key_hash", "total_hits", "reset_at", "api_rate_limit_counters_total_hits_nonnegative", "api_rate_limit_counters_reset_at_idx"]],
  ["028_authenticated_tenant_bootstrap.cjs", require("../../migrations/028_authenticated_tenant_bootstrap.cjs"), ["tenants_tenant_scope_insert", "FOR INSERT", "current_setting('app.user_id', true)"]],
  ["037_rinovyx_payment_submitter_separation.cjs", require("../../migrations/037_rinovyx_payment_submitter_separation.cjs"), ["ADD COLUMN submitted_by_user_id uuid", "rinovyx_payment_submitter_verifier_distinct", "verified_by_user_id <> submitted_by_user_id"]],
  ["038_external_identity_session_revocation_boundary.cjs", require("../../migrations/038_external_identity_session_revocation_boundary.cjs"), ["identity_lifecycle_version", "session_security_generation", "user_session_security_generation_matches", "user_session_security_generation = 0", "REVOKE ALL ON FUNCTION public.lock_user_session_security(uuid, uuid) FROM PUBLIC", "lock_user_session_security", "lock_active_external_identity_lifecycle", "FOR SHARE OF lifecycle", "revoke_user_sessions_after_external_identity_lifecycle_transition", "refresh_attempt_id = NULL"]]
] as const;

describe("PostgreSQL security foundation migrations", () => {
  it.each(migrations)("%s exposes migration up/down functions", (_name, migration) => {
    expect(typeof migration.up).toBe("function");
    expect(typeof migration.down).toBe("function");
  });

  it.each(migrations)("%s declares its required schema contract", (_name, migration, required) => {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\n");
    for (const fragment of required) expect(sql).toContain(fragment);
  });


  it("creates tenant-isolated, pseudonymous, append-only growth attribution evidence", () => {
    const statements: string[] = [];
    growthEngineMigration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\\n");
    for (const fragment of [
      "CREATE TABLE public.rinovyx_growth_links",
      "CREATE TABLE public.rinovyx_growth_attribution_events",
      "visitor_hash varchar(64)",
      "FOREIGN KEY (tenant_id, link_code)",
      "ENABLE ROW LEVEL SECURITY",
      "FORCE ROW LEVEL SECURITY",
      "rinovyx_growth_events_tenant_scope",
      "rinovyx_growth_events_append_only",
      "REVOKE ALL ON public.rinovyx_growth_attribution_events FROM PUBLIC",
      "GRANT SELECT, INSERT ON public.rinovyx_growth_links TO infinyx_app",
      "GRANT UPDATE (disabled_at) ON public.rinovyx_growth_links TO infinyx_app",
      "GRANT SELECT, INSERT ON public.rinovyx_growth_attribution_events TO infinyx_app"
    ]) expect(sql).toContain(fragment);
    expect(growthEngineMigration.down).toThrow(/forward-only/u);
  });


  it("records public growth events only through a strict, consent-gated, idempotent security-definer function", () => {
    const statements: string[] = [];
    growthIngestionMigration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\\n");
    for (const fragment of [
      "rinovyx_record_public_growth_touch",
      "SECURITY DEFINER",
      "SET row_security = off",
      "storefront_status = 'published'",
      "disabled_at IS NULL",
      "growth_link.expires_at IS NULL OR growth_link.expires_at > clock_timestamp()",
      "ON CONFLICT (event_id) DO NOTHING",
      "REVOKE ALL ON FUNCTION public.rinovyx_record_public_growth_touch",
      "GRANT EXECUTE ON FUNCTION public.rinovyx_record_public_growth_touch"
    ]) expect(sql).toContain(fragment);
    expect(growthIngestionMigration.down).toThrow(/forward-only/u);
  });

  it("corrects commission v2 to the pre-discount gross basis without rewriting prior values", () => {
    const statements: string[] = [];
    commissionBasisAndTermsMigration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\\n");
    expect(sql).toContain("Cannot correct pilot-2026-12-v2 terms after seller acceptance");
    expect(sql).toContain("ADD COLUMN commission_basis_minor_units bigint");
    expect(sql).toContain("SET commission_basis_minor_units = eligible_net_minor_units");
    expect(sql).toContain("DROP CONSTRAINT rinovyx_commission_assessment_item_amounts");
    expect(sql).toContain("COALESCE(commission_basis_minor_units, eligible_net_minor_units)");
    expect(sql).toContain("expected_basis := CASE");
    expect(sql).toContain("WHEN NEW.commission_policy_version = 'pilot-2026-12-v2'");
    expect(sql).toContain("allocation_row.net_merchandise_minor_units <> NEW.eligible_net_minor_units");
    expect(sql).toContain("expected_basis <> NEW.commission_basis_minor_units");
    expect(sql).toContain("DROP TRIGGER rinovyx_commission_policy_versions_immutable");
    expect(sql).toContain("d148cfb549a80f772512194a69021277faae62202b5be10ef5290da3408e71c4");
    expect(() => commissionBasisAndTermsMigration.down({ sql: (statement: string) => statements.push(statement) }))
      .toThrow(/forward-only/);
  });

  it("marks the external-identity session boundary as forward-only", () => {
    const statements: string[] = [];
    migrations[migrations.length - 1]![1].down({ sql: (statement: string) => statements.push(statement) });
    expect(statements.join("\n")).toContain("forward-only security boundary");
  });

  it("keeps the settlement ledger migration forward-only to prevent financial data loss", () => {
    const statements: string[] = [];
    expect(() => settlementLedgerMigration.down({ sql: (statement: string) => statements.push(statement) }))
      .toThrow(/forward-only.*delete settlement statements.*financial ledger history/i);
    expect(statements).toEqual([]);
  });

  it("keeps commission-rate history forward-only and protects rows from update or delete", () => {
    const statements: string[] = [];
    commissionRateRulesMigration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\n");
    expect(sql).toContain("BEFORE UPDATE OR DELETE ON rinovyx_store_commission_rate_rules");
    expect(sql).toContain("RINOVYX commission rate rules are immutable");
    expect(() => commissionRateRulesMigration.down({ sql: (statement: string) => statements.push(statement) }))
      .toThrow(/forward-only.*delete the store commission rate history/i);
  });

  it.each(financialForwardOnlyMigrations)("%s refuses destructive rollback", (_name, migration) => {
    const statements: string[] = [];
    expect(() => migration.down({ sql: (statement: string) => statements.push(statement) }))
      .toThrow(/forward-only/);
    expect(statements).toEqual([]);
  });

  it("protects tenant membership audit history from mutation", () => {
    const statements: string[] = [];
    migrations[17]![1].up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\n");
    expect(sql).toContain("BEFORE UPDATE OR DELETE ON tenant_membership_audit_events");
    expect(sql).toContain("BEFORE UPDATE OR DELETE ON tenant_invitation_audit_events");
    expect(sql).toContain("Tenant governance audit events are append-only");
    expect(sql).toContain("BEFORE DELETE ON tenant_memberships");
    expect(sql).toContain("BEFORE DELETE ON tenant_invitations");
    expect(sql).toContain("Tenant governance records are retained");
  });

  it("creates bounded shared API rate-limit counters with a nonnegative counter and expiry index", () => {
    const statements: string[] = [];
    migrations[18]![1].up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\n");
    expect(sql).toContain("CREATE TABLE api_rate_limit_counters");
    expect(sql).toContain("key_hash");
    expect(sql).toContain("total_hits >= 0");
    expect(sql).toContain("api_rate_limit_counters_reset_at_idx");
  });

  it("binds tenant tables and security audit rows to transaction-local context with forced RLS", () => {
    for (const index of [0, 1, 2, 16]) {
      const statements: string[] = [];
      migrations[index]![1].up({ sql: (statement: string) => statements.push(statement) });
      const sql = statements.join("\n");
      expect(sql).toContain("current_setting('app.tenant_id', true)");
      expect(sql).toContain("FORCE ROW LEVEL SECURITY");
    }
  });

  it("adds distinct apparel categories and the 0.8-point uplift to every v1 commission rate", () => {
    const statements: string[] = [];
    apparelCategoryPolicyMigration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\n");
    for (const code of ["apparel", "bags_shoes", "apparel_bags_shoes"]) {
      expect(sql).toContain("'" + code + "'");
    }
    for (const [code, rate] of [
      ["jewelry_accessories", 1080], ["apparel", 1080], ["bags_shoes", 1080],
      ["apparel_bags_shoes", 1080], ["decor_handicrafts_art", 1080],
      ["cosmetics_personal_care", 880], ["home_kitchen", 880],
      ["furniture_large_appliances", 680], ["toys_children", 880],
      ["books_stationery_cultural", 680], ["food_home_made", 480],
      ["tools_equipment_parts", 780], ["mobile_computer_electronics", 580]
    ]) {
      expect(sql).toContain("'pilot-2026-12-v2', '" + code + "', " + rate);
    }
    expect(sql).toContain("49a27cca2435acf4e04b3e8454f66555a24b4057f40b09806b79dd9928789812");
    expect(() => apparelCategoryPolicyMigration.down({ sql: (statement: string) => statements.push(statement) }))
      .toThrow(/forward-only.*immutable commission-policy history/i);
  });

});
