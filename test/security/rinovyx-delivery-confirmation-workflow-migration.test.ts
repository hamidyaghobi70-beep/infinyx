import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/116_rinovyx_delivery_confirmation_workflow.cjs");

describe("RINOVYX persisted delivery confirmation workflow migration 116", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("persists tenant-scoped immutable workflow and append-only event history", () => {
    const sql = sqlText();
    expect(sql).toContain("PRIMARY KEY (tenant_id, order_id)");
    expect(sql).toContain("deadline_at = notice_at + interval '2 hours'");
    expect(sql).toContain("ENABLE ROW LEVEL SECURITY");
    expect(sql).toContain("FORCE ROW LEVEL SECURITY");
    expect(sql).toContain("UNIQUE (tenant_id, idempotency_key)");
    expect(sql).toContain("REVOKE INSERT, UPDATE, DELETE, TRUNCATE");
    expect(sql).toContain("ON public.rinovyx_public_order_receipt_confirmations FROM infinyx_app");
    expect(sql).toContain("rinovyx_delivery_confirmation_events_no_update_delete");
    expect(sql).toContain("rinovyx_delivery_confirmation_events_no_truncate");
  });

  it("requires a dispatched, seller-accepted storefront order and a valid buyer credential before notice", () => {
    const sql = sqlText();
    expect(sql).toContain("order_row.order_origin <> 'storefront'");
    expect(sql).toContain("order_row.fulfillment_status <> 'dispatched'");
    expect(sql).toContain("event_type = 'seller_accepted'");
    expect(sql).toContain("membership.internal_user_id = actor_key");
    expect(sql).toContain("membership.status = 'active'");
    expect(sql).toContain("token.expires_at > now_at");
    expect(sql).toContain("FOR UPDATE");
  });

  it("serializes buyer response and deadline processing on the order before workflow state", () => {
    const sql = sqlText();
    expect(sql).toContain("FROM public.orders");
    expect(sql).toContain("FOR UPDATE OF orders SKIP LOCKED");
    expect(sql).toContain("requested_action = 'object_delivery'");
    expect(sql).toContain("late_objection");
    expect(sql).toContain("rinovyx_submit_buyer_order_case");
    expect(sql).toContain("set_config('app.tenant_id', token_row.tenant_id, true)");
  });

  it("never fabricates buyer consent during auto-confirmation and blocks storefront share release", () => {
    const sql = sqlText();
    const autoWorker = sql.slice(sql.indexOf("CREATE FUNCTION public.rinovyx_auto_confirm_expired_delivery_windows"));
    expect(autoWorker).toContain("'auto_confirmed','system'");
    expect(autoWorker).not.toContain("'buyer_receipt_confirmed'");
    expect(sql).toContain("workflow_state IS DISTINCT FROM 'buyer_confirmed'");
    expect(sql).toContain("target_order_origin <> 'storefront'");
  });

  it("keeps the migration forward-only to preserve buyer objections and delivery evidence", () => {
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/u);
  });
});
