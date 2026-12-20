import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/117_rinovyx_delivery_notice_idempotency.cjs");

describe("RINOVYX delivery notice idempotency migration 117", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("rechecks the same tenant-scoped idempotency key after acquiring the order serialization lock", () => {
    const sql = sqlText();
    const orderLock = sql.indexOf("FOR UPDATE");
    const replayCheck = sql.indexOf("SELECT event_type, order_id INTO existing_event", orderLock);
    const workflowInsert = sql.indexOf("INSERT INTO public.rinovyx_delivery_confirmation_workflows");
    expect(orderLock).toBeGreaterThan(-1);
    expect(replayCheck).toBeGreaterThan(orderLock);
    expect(workflowInsert).toBeGreaterThan(replayCheck);
    expect(sql).toContain("existing_event.order_id <> requested_order_id");
    expect(sql).toContain("existing_event.event_type <> 'seller_notice'");
    expect(sql).toContain("jsonb_build_object('status','awaiting_buyer','replayed',true)");
  });

  it("returns the existing notice as a recoverable result before requiring a still-live buyer credential", () => {
    const sql = sqlText();
    const orderLock = sql.indexOf("FOR UPDATE");
    const workflowLookup = sql.indexOf("SELECT state, notice_at, deadline_at", orderLock);
    const buyerCredentialLookup = sql.indexOf("FROM public.rinovyx_public_order_receipt_confirmations token", orderLock);
    expect(workflowLookup).toBeGreaterThan(orderLock);
    expect(buyerCredentialLookup).toBeGreaterThan(workflowLookup);
    expect(sql).toContain("'status','notice_already_recorded','replayed',true");
    expect(sql).toContain("'noticeAt',existing_workflow.notice_at");
    expect(sql).toContain("'deadlineAt',existing_workflow.deadline_at");
  });

  it("keeps the existing app-role function boundary and refuses unsafe rollback", () => {
    const sql = sqlText();
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.rinovyx_record_delivery_notice(uuid, text) FROM PUBLIC");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_record_delivery_notice(uuid, text) TO infinyx_app");
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/u);
  });
});
