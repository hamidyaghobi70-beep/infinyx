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
    const responseStart = sql.indexOf("CREATE FUNCTION public.rinovyx_submit_buyer_delivery_response");
    const responseEnd = sql.indexOf("REVOKE ALL ON FUNCTION public.rinovyx_submit_buyer_delivery_response", responseStart);
    const response = sql.slice(responseStart, responseEnd);
    const orderRead = response.indexOf("FROM public.orders");
    const orderLock = response.indexOf("FOR UPDATE", orderRead);
    const workflowRead = response.indexOf("FROM public.rinovyx_delivery_confirmation_workflows");
    const workflowLock = response.indexOf("FOR UPDATE", workflowRead);

    expect(responseStart).toBeGreaterThan(-1);
    expect(responseEnd).toBeGreaterThan(responseStart);
    expect(orderRead).toBeGreaterThan(-1);
    expect(orderLock).toBeGreaterThan(orderRead);
    expect(workflowRead).toBeGreaterThan(orderLock);
    expect(workflowLock).toBeGreaterThan(workflowRead);

    const workerStart = sql.indexOf("CREATE FUNCTION public.rinovyx_auto_confirm_expired_delivery_windows");
    const worker = sql.slice(workerStart);
    const workerOrderRead = worker.indexOf("FROM public.orders");
    const workerOrderLock = worker.indexOf("FOR UPDATE OF orders SKIP LOCKED", workerOrderRead);
    const workerWorkflowUpdate = worker.indexOf("UPDATE public.rinovyx_delivery_confirmation_workflows");
    expect(workerStart).toBeGreaterThan(-1);
    expect(workerOrderLock).toBeGreaterThan(workerOrderRead);
    expect(workerWorkflowUpdate).toBeGreaterThan(workerOrderLock);

    const lateObjection = response.indexOf("ELSIF workflow_row.state = 'auto_confirmed' AND requested_action = 'object_delivery' THEN");
    const lateObjectionCase = response.indexOf("rinovyx_submit_buyer_order_case", lateObjection);
    expect(lateObjection).toBeGreaterThan(-1);
    expect(response.slice(lateObjection, lateObjectionCase)).toContain("next_state := 'late_objection'");
    expect(lateObjectionCase).toBeGreaterThan(lateObjection);
    expect(response).toContain("set_config('app.tenant_id', token_row.tenant_id, true)");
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
