import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/156_rinovyx_immediate_platform_commission_recognition.cjs");

function migrationSql(): string {
  const statements: string[] = [];
  migration.up({ sql: (statement: string) => statements.push(statement) });
  return statements.join("\n").replace(/\s+/gu, " ").toLowerCase();
}

describe("RINOVYX immediate 7% platform commission recognition migration 156", () => {
  it("creates platform-share evidence directly from a verified deposit event", () => {
    const sql = migrationSql();
    expect(sql).toContain("when (new.event_type = 'deposit_verified')");
    expect(sql).toContain("'platform_share_recognized'");
    expect(sql).toContain("'platform-share-recognized:' || new.order_id::text");
    expect(sql).toContain("new.amount_minor_units");
    expect(sql).toContain("new.occurred_at");
  });

  it("posts one balanced journal from deposit liability to platform commission revenue", () => {
    const sql = migrationSql();
    expect(sql).toContain("when (new.event_type = 'platform_share_recognized')");
    expect(sql).toContain("'commission_settlement'");
    expect(sql).toContain("'2100', 'buyer deposit liability', 'liability'");
    expect(sql).toContain("'4110', 'rinovyx platform commission revenue', 'revenue'");
    expect(sql).toContain("'commission-settled:' || new.order_id::text");
    expect(sql).toContain("'recognition', 'deposit_received'");
  });

  it("validates the 7% against the immutable verified deposit snapshot without delivery gating", () => {
    const sql = migrationSql();
    const recognitionGuard = sql.split("elsif new.event_type = 'platform_share_recognized' then")[1]
      ?.split("end if; return new;")[0] ?? "";
    expect(recognitionGuard).toContain("event_type = 'deposit_verified'");
    expect(recognitionGuard).toContain("new.amount_minor_units <> expected_amount");
    expect(recognitionGuard).not.toContain("buyer_receipt_confirmed");
    expect(recognitionGuard).not.toContain("delivery_confirmation_workflows");
    expect(recognitionGuard).not.toContain("deadline_at");
  });

  it("neutralizes the historical delivery-time settlement worker", () => {
    const sql = migrationSql();
    const compatibilityWorker = sql.split("create or replace function public.rinovyx_try_settle_commission(")[1]
      ?.split("$function$;")[0] ?? "";
    expect(compatibilityWorker).toContain("return exists");
    expect(compatibilityWorker).toContain("source_operation = 'commission_settlement'");
    expect(compatibilityWorker).not.toContain("insert into public.rinovyx_deposit_ledger_events");
    expect(compatibilityWorker).not.toContain("rinovyx_post_financial_batch");
    expect(compatibilityWorker).not.toContain("deadline_at");
    expect(compatibilityWorker).not.toContain("delivered");
    expect(sql).toContain("revoke all on function public.rinovyx_process_pending_commission_settlements(integer) from public, infinyx_app, rinovyx_financial_worker");
    expect(sql).toContain("revoke all on function public.rinovyx_try_settle_commission(text, uuid) from public, infinyx_app, rinovyx_financial_worker");
  });

  it("removes the two-hour workflow from the financial-release trigger and remains forward-only", () => {
    const sql = migrationSql();
    const guard = sql.split("create or replace function public.guard_rinovyx_delivery_confirmation_financial_release()")[1]
      ?.split("$function$;")[0] ?? "";
    expect(guard).not.toContain("delivery_confirmation_workflows");
    expect(guard).not.toContain("deadline_at");
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
