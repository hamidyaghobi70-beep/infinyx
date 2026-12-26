import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/123_rinovyx_platform_purchase_notifications.cjs");
const conflictKeyMigration = require("../../migrations/126_rinovyx_platform_notification_conflict_key_read.cjs");

describe("RINOVYX platform purchase notifications migration 123", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("creates recipient-scoped durable notifications only from trusted verified-deposit events", () => {
    const sql = sqlText();
    expect(sql).toContain("AFTER INSERT ON public.rinovyx_deposit_ledger_events");
    expect(sql).toContain("WHEN (NEW.event_type = 'deposit_verified')");
    expect(sql).toContain("NEW.event_id");
    expect(sql).toContain("NEW.amount_minor_units");
    expect(sql).toContain("notification_type varchar(64) NOT NULL DEFAULT 'rinovyx.deposit.verified'");
    expect(sql).toContain("schema_version smallint NOT NULL DEFAULT 1");
    expect(sql).toContain("UNIQUE (source_event_id, recipient_user_id)");
    expect(sql).toContain("ON CONFLICT (source_event_id, recipient_user_id) DO NOTHING");
    expect(sql).toContain("snapshot.deposit_minor_units <> NEW.amount_minor_units");
    expect(sql).not.toContain("payment_reported')\n      EXECUTE FUNCTION public.create_rinovyx_platform_purchase_notifications");
  });


  it("binds notification contents to the immutable order snapshot and verified ledger event", () => {
    const sql = sqlText();
    const triggerStart = sql.indexOf("CREATE FUNCTION public.create_rinovyx_platform_purchase_notifications()");
    const triggerEnd = sql.indexOf("RESET ROLE;", triggerStart);
    expect(triggerStart).toBeGreaterThanOrEqual(0);
    expect(triggerEnd).toBeGreaterThan(triggerStart);
    const trigger = sql.slice(triggerStart, triggerEnd);

    expect(trigger).toContain("IF NEW.event_type <> 'deposit_verified' THEN");
    expect(trigger).toContain("snapshot.tenant_id = NEW.tenant_id");
    expect(trigger).toContain("snapshot.order_id = NEW.order_id");
    expect(trigger).toContain("deposit_snapshot.deposit_minor_units <> NEW.amount_minor_units");
    expect(trigger).toContain("NEW.event_id, staff.user_id, NEW.tenant_id, NEW.order_id");
    expect(trigger).toContain("NEW.amount_minor_units, deposit_snapshot.currency_code, NEW.occurred_at");
    expect(trigger).toContain("JOIN public.user_account_security account");
    expect(trigger).toContain("JOIN public.platform_staff_role_assignments assignment");
    expect(trigger).toContain("JOIN public.platform_role_permissions permission");
    expect(trigger).toContain("permission.permission_key = 'platform.purchase.notification.read'");
    expect(trigger).toContain("staff.status = 'active'");
    expect(trigger).toContain("account.status = 'active'");
    expect(trigger).toContain("assignment.revoked_at IS NULL");
    expect(trigger).toContain("ON CONFLICT (source_event_id, recipient_user_id) DO NOTHING");
    expect(trigger).not.toContain("payment_reported");

    const temporaryExecuteGrantAt = sql.indexOf("GRANT EXECUTE ON FUNCTION public.create_rinovyx_platform_purchase_notifications() TO SESSION_USER");
    const triggerCreateAt = sql.indexOf("CREATE TRIGGER rinovyx_platform_purchase_notification_after_verified_deposit");
    const writerReentryAt = sql.lastIndexOf("SET LOCAL ROLE infinyx_platform_notification_writer");
    const temporaryExecuteRevokeAt = sql.indexOf("REVOKE EXECUTE ON FUNCTION public.create_rinovyx_platform_purchase_notifications() FROM SESSION_USER");
    const writerSetRevokeAt = sql.indexOf("REVOKE SET OPTION FOR infinyx_platform_notification_writer FROM CURRENT_USER");
    expect(temporaryExecuteGrantAt).toBeGreaterThanOrEqual(0);
    expect(triggerCreateAt).toBeGreaterThan(temporaryExecuteGrantAt);
    expect(writerReentryAt).toBeGreaterThan(triggerCreateAt);
    expect(temporaryExecuteRevokeAt).toBeGreaterThan(writerReentryAt);
    expect(writerSetRevokeAt).toBeGreaterThan(temporaryExecuteRevokeAt);
  });

  it("resolves active recipients only from platform role permissions, never request-supplied IDs", () => {
    const sql = sqlText();
    expect(sql).toContain("'platform.purchase.notification.read'");
    expect(sql).toContain("staff.status = 'active'");
    expect(sql).toContain("account.status = 'active'");
    expect(sql).toContain("assignment.revoked_at IS NULL");
    expect(sql).toContain("platform_finance_viewer");
    expect(sql).toContain("platform_finance_verifier");
    expect(sql).toContain("platform_finance_reviewer");
    expect(sql).not.toContain("p_recipient_user_id");
  });

  it("isolates writer and reader capabilities and denies direct application table access", () => {
    const sql = sqlText();
    expect(sql).toContain("CREATE ROLE infinyx_platform_notification_writer NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS");
    expect(sql).toContain("CREATE ROLE infinyx_platform_notification_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS");
    expect(sql).toContain("ENABLE ROW LEVEL SECURITY");
    expect(sql).toContain("FORCE ROW LEVEL SECURITY");
    expect(sql).toContain("REVOKE ALL ON public.rinovyx_platform_purchase_notifications FROM PUBLIC, infinyx_app");
    expect(sql).toContain("GRANT INSERT (notification_id, source_event_id, recipient_user_id");
    expect(sql).toContain("GRANT UPDATE (read_at)");
    expect(sql).not.toContain("GRANT SELECT ON public.rinovyx_platform_purchase_notifications TO infinyx_app");
    expect(sql).not.toContain("GRANT UPDATE ON public.rinovyx_platform_purchase_notifications TO infinyx_app");
  });

  it("provides bounded audited read and recipient-only read-state functions", () => {
    const sql = sqlText();
    expect(sql).toContain("p_limit < 1 OR p_limit > 100");
    expect(sql).toContain("WHERE recipient_user_id = p_actor_user_id");
    expect(sql).toContain("platform_list_purchase_notifications");
    expect(sql).toContain("platform_mark_purchase_notification_read");
    expect(sql).toContain("INSERT INTO public.security_audit_events");
    expect(sql).toContain("platform.purchase_notifications.queue");
    expect(sql).toContain("platform.purchase_notification.read");
    expect(sql).toContain("GRANT infinyx_platform_notification_reader TO CURRENT_USER WITH SET TRUE, INHERIT FALSE");
    expect(sql).toContain("SET LOCAL ROLE infinyx_platform_notification_reader");
    expect(sql).toContain("REVOKE SET OPTION FOR infinyx_platform_notification_reader FROM CURRENT_USER");
    expect(sql).toContain("GRANT infinyx_platform_notification_writer TO CURRENT_USER WITH SET TRUE, INHERIT FALSE");
    expect(sql).toContain("SET LOCAL ROLE infinyx_platform_notification_writer");
    expect(sql).toContain("REVOKE SET OPTION FOR infinyx_platform_notification_writer FROM CURRENT_USER");
    const writerRoleAt = sql.indexOf("SET LOCAL ROLE infinyx_platform_notification_writer");
    const writerFunctionAt = sql.indexOf("CREATE FUNCTION public.create_rinovyx_platform_purchase_notifications()");
    const writerResetAt = sql.indexOf("RESET ROLE;", writerFunctionAt);
    const writerRevokeAt = sql.indexOf("REVOKE ALL ON FUNCTION public.create_rinovyx_platform_purchase_notifications() FROM PUBLIC, infinyx_app");
    const readerRoleAt = sql.indexOf("SET LOCAL ROLE infinyx_platform_notification_reader");
    const listFunctionAt = sql.indexOf("CREATE FUNCTION public.platform_list_purchase_notifications(");
    const markFunctionAt = sql.indexOf("CREATE FUNCTION public.platform_mark_purchase_notification_read(");
    const readerRevokeListAt = sql.indexOf("REVOKE ALL ON FUNCTION public.platform_list_purchase_notifications(uuid, integer, uuid) FROM PUBLIC");
    const readerGrantListAt = sql.indexOf("GRANT EXECUTE ON FUNCTION public.platform_list_purchase_notifications(uuid, integer, uuid) TO infinyx_app");
    const readerResetAt = sql.lastIndexOf("RESET ROLE;");
    expect(writerFunctionAt).toBeGreaterThan(writerRoleAt);
    expect(writerRevokeAt).toBeGreaterThan(writerFunctionAt);
    expect(writerResetAt).toBeGreaterThan(writerRevokeAt);
    expect(readerRoleAt).toBeGreaterThan(writerResetAt);
    expect(listFunctionAt).toBeGreaterThan(readerRoleAt);
    expect(markFunctionAt).toBeGreaterThan(listFunctionAt);
    expect(readerRevokeListAt).toBeGreaterThan(markFunctionAt);
    expect(readerGrantListAt).toBeGreaterThan(readerRevokeListAt);
    expect(readerResetAt).toBeGreaterThan(readerGrantListAt);
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.platform_list_purchase_notifications(uuid, integer, uuid) TO infinyx_app");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.platform_mark_purchase_notification_read(uuid, uuid, uuid) TO infinyx_app");
  });

  it("extends denial auditing as the function owner and is forward-only", () => {
    const sql = sqlText();
    expect(sql).toContain("'platform.purchase.notification.read'");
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

  it("grants the notification writer only the idempotency conflict-key SELECT required by ON CONFLICT", () => {
    const statements: string[] = [];
    conflictKeyMigration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\\n");
    expect(sql).toContain("GRANT SELECT (source_event_id, recipient_user_id)");
    expect(sql).toContain("TO infinyx_platform_notification_writer");
    expect(sql).toContain("REVOKE SELECT ON public.rinovyx_platform_purchase_notifications");
    expect(sql).toContain("FROM PUBLIC, infinyx_app");
    expect(sql).not.toContain("GRANT SELECT ON public.rinovyx_platform_purchase_notifications");
    expect(() => conflictKeyMigration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
