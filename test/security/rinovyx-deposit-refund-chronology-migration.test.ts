import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/203_rinovyx_deposit_refund_event_chronology.cjs");

function migrationSql(): string {
  const statements: string[] = [];
  migration.up({ sql: (statement: string) => statements.push(statement) });
  return statements.join("\n").replace(/\s+/gu, " ").toLowerCase();
}

describe("RINOVYX deposit refund chronology migration 203", () => {
  it("requires refund initiation to follow verified deposit receipt", () => {
    const sql = migrationSql();
    expect(sql).toContain("create trigger aaa_rinovyx_deposit_refund_event_chronology");
    expect(sql).toContain("from public.orders");
    expect(sql).toContain("for update");
    expect(sql).toContain("new.event_type = 'refund_initiated'");
    expect(sql).toContain("event_type = 'deposit_verified'");
    expect(sql).toContain("new.occurred_at < reference_at");
    expect(sql).toContain("refund initiation cannot predate verified deposit receipt");
  });

  it("requires refund completion to follow the matching initiation reference", () => {
    const sql = migrationSql();
    expect(sql).toContain("new.event_type = 'refund_completed'");
    expect(sql).toContain("event_type = 'refund_initiated'");
    expect(sql).toContain("refund_reference = new.refund_reference");
    expect(sql).toContain("refund completion cannot predate its matching initiation");
  });

  it("keeps the guard tenant-scoped, security-definer, non-public and forward-only", () => {
    const sql = migrationSql();
    expect(sql).toContain("security definer");
    expect(sql).toContain("set row_security = off");
    expect(sql).toContain("current_setting('app.tenant_id', true) is distinct from new.tenant_id");
    expect(sql).toContain("infinyx_platform_refund_order_executor");
    expect(sql).toContain("rolbypassrls");
    expect(sql).toContain("rolcanlogin");
    expect(sql).toContain("grant infinyx_platform_refund_order_executor to current_user with set true, inherit false");
    expect(sql).toContain("grant create on schema public to infinyx_platform_refund_order_executor");
    expect(sql).toContain("grant trigger on table public.rinovyx_deposit_ledger_events to infinyx_platform_refund_order_executor");
    expect(sql).toContain("set local role infinyx_platform_refund_order_executor");
    expect(sql).toContain("revoke create on schema public from infinyx_platform_refund_order_executor");
    expect(sql).toContain("revoke trigger on table public.rinovyx_deposit_ledger_events from infinyx_platform_refund_order_executor");
    expect(sql).toContain("revoke set option for infinyx_platform_refund_order_executor from current_user");
    expect(sql).toContain("revoke all on function public.guard_rinovyx_deposit_refund_event_chronology() from public, infinyx_app");
    expect(sql.indexOf("set local role infinyx_platform_refund_order_executor"))
      .toBeLessThan(sql.indexOf("create function public.guard_rinovyx_deposit_refund_event_chronology"));
    expect(sql.indexOf("revoke all on function public.guard_rinovyx_deposit_refund_event_chronology() from public, infinyx_app"))
      .toBeLessThan(sql.indexOf("create trigger aaa_rinovyx_deposit_refund_event_chronology"));
    expect(sql.indexOf("create trigger aaa_rinovyx_deposit_refund_event_chronology"))
      .toBeLessThan(sql.indexOf("reset role"));
    expect(sql).toContain("if exists (select 1 from pg_catalog.pg_roles where rolname='rinovyx_runtime')");
    expect(sql).toContain("revoke all on function public.guard_rinovyx_deposit_refund_event_chronology() from rinovyx_runtime");
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
