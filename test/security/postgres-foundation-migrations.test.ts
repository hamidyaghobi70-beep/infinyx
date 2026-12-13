import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const settlementLedgerMigration = require("../../migrations/030_rinovyx_daily_settlement_ledger.cjs");
const commissionRateRulesMigration = require("../../migrations/034_rinovyx_store_commission_rate_rules.cjs");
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
});


const platformAuthorizationMigration = require("../../migrations/039_platform_staff_authorization.cjs");

describe("PostgreSQL platform staff authorization migration", () => {
  it("exposes migration up/down functions and enforces the privileged executor boundary", () => {
    const statements: string[] = [];
    platformAuthorizationMigration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\n");

    for (const fragment of [
      "CREATE TABLE public.platform_staff_accounts",
      "CREATE TABLE public.platform_roles",
      "CREATE TABLE public.platform_role_permissions",
      "CREATE TABLE public.platform_staff_role_assignments",
      "CREATE ROLE infinyx_platform_finance_executor NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS",
      "CREATE FUNCTION public.platform_check_permission",
      "CREATE FUNCTION public.platform_record_authorization_denial",
      "CREATE FUNCTION public.platform_verify_payment",
      "CREATE FUNCTION public.platform_reject_payment",
      "SECURITY DEFINER",
      "SET search_path = pg_catalog, public",
      "REVOKE ALL ON FUNCTION public.platform_verify_payment(uuid, uuid) FROM PUBLIC",
      "GRANT EXECUTE ON FUNCTION public.platform_verify_payment(uuid, uuid) TO infinyx_app",
      "GRANT EXECUTE ON FUNCTION public.platform_reject_payment(uuid, uuid, text) TO infinyx_app",
      "ALTER TABLE public.platform_staff_accounts FORCE ROW LEVEL SECURITY",
      "ALTER TABLE public.platform_staff_role_assignments FORCE ROW LEVEL SECURITY",
      "CREATE TRIGGER platform_staff_account_session_revocation",
      "CREATE TRIGGER platform_staff_assignment_session_revocation",
      "session_security_generation = session_security_generation + 1",
      "verified_by_user_id = p_actor_user_id",
      "submitted_by_user_id = p_actor_user_id",
      "settlement-verified:",
      "platform.finance.payment_verification",
      "platform.finance.payment_rejection"
    ]) {
      expect(sql).toContain(fragment);
    }
  });

  it("serializes payment verification and requires the exact outstanding amount", () => {
    const statements: string[] = [];
    platformAuthorizationMigration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\n");
    expect(sql).toContain("pg_advisory_xact_lock");
    expect(sql).toContain("FOR UPDATE OF p, s");
    expect(sql).toContain("payment_row.amount_minor_units::numeric <>"); 
    expect(sql).toContain("payment_row.amount_due_minor_units::numeric");
    expect(sql).toContain("payment_row.disputed_amount_minor_units::numeric");
    expect(sql).toContain("verified_amount");
  });

  it("keeps platform authorization forward-only at database execution time", () => {
    const statements: string[] = [];
    platformAuthorizationMigration.down({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\n");
    expect(sql).toContain("RAISE EXCEPTION 'Migration 039 is a forward-only security boundary");
  });
});


const bankReconciliationMigration = require("../../migrations/040_rinovyx_bank_reconciliation.cjs");

describe("RINOVYX bank reconciliation migration", () => {
  it("creates an isolated read-only service boundary and immutable bank evidence", () => {
    const statements: string[] = [];
    bankReconciliationMigration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\\n");
    for (const fragment of [
      "CREATE ROLE infinyx_bank_reconciliation",
      "NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS",
      "CREATE TABLE public.rinovyx_bank_accounts",
      "CREATE TABLE public.rinovyx_bank_transactions",
      "CREATE TABLE public.rinovyx_bank_feed_cursors",
      "CREATE TABLE public.rinovyx_bank_reconciliation_leases",
      "CHECK (length(account_fingerprint) = 64 AND account_fingerprint ~ '^[a-f0-9]{64}' AND account_fingerprint !~ '[^a-f0-9]')",
      "CREATE FUNCTION public.rinovyx_acquire_bank_reconciliation_lease",
      "CREATE FUNCTION public.rinovyx_release_bank_reconciliation_lease",
      "lease_expires_at <= clock_timestamp()",
      "CREATE FUNCTION public.rinovyx_get_bank_feed_cursor",
      "CREATE FUNCTION public.rinovyx_advance_bank_feed_cursor",
      "CREATE FUNCTION public.rinovyx_reprocess_unmatched_bank_transactions",
      "FOR UPDATE OF t SKIP LOCKED",
      "last_reconciled_at",
      "CREATE TABLE public.rinovyx_bank_reconciliation_events",
      "rinovyx_bank_transaction_provider_identity_unique",
      "verified_by_service_id",
      "rinovyx_payment_verification_actor_shape",
      "CREATE FUNCTION public.rinovyx_reconcile_bank_transaction",
      "pg_has_role(session_user, 'infinyx_bank_reconciliation', 'member')",
      "FOR UPDATE OF p, s",
      "bank-settlement-verified:",
      "GRANT EXECUTE ON FUNCTION public.rinovyx_reprocess_unmatched_bank_transactions(integer)",
      "GRANT EXECUTE ON FUNCTION public.rinovyx_reconcile_bank_transaction",
      "TO infinyx_bank_reconciliation",
      "REVOKE ALL ON FUNCTION public.rinovyx_reconcile_bank_transaction",
      "REVOKE ALL ON FUNCTION public.platform_verify_payment(uuid, uuid)",
      "public.platform_reject_payment(uuid, uuid, text) FROM PUBLIC, infinyx_app",
      "FROM PUBLIC, infinyx_app",
      "Invalid RINOVYX bank evidence transition"
    ]) expect(sql).toContain(fragment);
    expect(sql).not.toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_reconcile_bank_transaction(\n      text, text, text, text, bigint, text, timestamptz, timestamptz, text, text\n    ) TO infinyx_app");
  });

  it("refuses destructive rollback of bank evidence and service verification history", () => {
    const statements: string[] = [];
    expect(() => bankReconciliationMigration.down({ sql: (statement: string) => statements.push(statement) }))
      .toThrow(/Migration 040 is forward-only/);
    expect(statements).toEqual([]);
  });
});
)",
      "OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'infinyx_bank_reconciliation')",
      "CREATE FUNCTION public.rinovyx_acquire_bank_reconciliation_lease",
      "CREATE FUNCTION public.rinovyx_release_bank_reconciliation_lease",
      "CREATE FUNCTION public.rinovyx_acquire_bank_reconciliation_lease",
      "CREATE FUNCTION public.rinovyx_release_bank_reconciliation_lease",
      "lease_expires_at <= clock_timestamp()",
      "CREATE FUNCTION public.rinovyx_get_bank_feed_cursor",
      "CREATE FUNCTION public.rinovyx_advance_bank_feed_cursor",
      "CREATE FUNCTION public.rinovyx_reprocess_unmatched_bank_transactions",
      "FOR UPDATE OF t SKIP LOCKED",
      "last_reconciled_at",
      "CREATE TABLE public.rinovyx_bank_reconciliation_events",
      "rinovyx_bank_transaction_provider_identity_unique",
      "verified_by_service_id",
      "rinovyx_payment_verification_actor_shape",
      "CREATE FUNCTION public.rinovyx_reconcile_bank_transaction",
      "pg_has_role(session_user, 'infinyx_bank_reconciliation', 'member')",
      "FOR UPDATE OF p, s",
      "bank-settlement-verified:",
      "GRANT EXECUTE ON FUNCTION public.rinovyx_reprocess_unmatched_bank_transactions(integer)",
      "GRANT EXECUTE ON FUNCTION public.rinovyx_reconcile_bank_transaction",
      "TO infinyx_bank_reconciliation",
      "REVOKE ALL ON FUNCTION public.rinovyx_reconcile_bank_transaction",
      "REVOKE ALL ON FUNCTION public.platform_verify_payment(uuid, uuid)",
      "public.platform_reject_payment(uuid, uuid, text) FROM PUBLIC, infinyx_app",
      "FROM PUBLIC, infinyx_app",
      "Invalid RINOVYX bank evidence transition"
    ]) expect(sql).toContain(fragment);
    expect(sql).not.toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_reconcile_bank_transaction(\n      text, text, text, text, bigint, text, timestamptz, timestamptz, text, text\n    ) TO infinyx_app");
  });

  it("refuses destructive rollback of bank evidence and service verification history", () => {
    const statements: string[] = [];
    expect(() => bankReconciliationMigration.down({ sql: (statement: string) => statements.push(statement) }))
      .toThrow(/Migration 040 is forward-only/);
    expect(statements).toEqual([]);
  });
});
