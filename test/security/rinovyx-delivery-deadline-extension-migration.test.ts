import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const migration = readFileSync(
  "migrations/150_rinovyx_mutual_delivery_deadline_extensions.cjs",
  "utf8"
);

describe("RINOVYX mutually accepted seller delivery deadline extensions", () => {
  it("stores seller requests and buyer acceptance as distinct immutable evidence", () => {
    expect(migration).toContain("CREATE TABLE public.rinovyx_delivery_deadline_extension_requests");
    expect(migration).toContain("CREATE TABLE public.rinovyx_delivery_deadline_extension_events");
    expect(migration).toContain("'seller_requested'");
    expect(migration).toContain("'buyer_accepted'");
    expect(migration).toContain("BEFORE UPDATE OR DELETE ON public.rinovyx_delivery_deadline_extension_events");
    expect(migration).toContain("ENABLE ROW LEVEL SECURITY");
    expect(migration).toContain("FORCE ROW LEVEL SECURITY");
  });

  it("requires a verified deposit, eligible seller membership, and a live order", () => {
    expect(migration).toContain("membership.role IN ('owner','admin','manager','editor')");
    expect(migration).toContain("event_type = 'deposit_verified'");
    expect(migration).toContain("order_row.status <> 'confirmed'");
    expect(migration).toContain("order_row.fulfillment_status IN ('dispatched','completed')");
    expect(migration).toContain("now_at >= current_deadline");
  });

  it("requires explicit buyer acceptance and caps each extension request at 72 hours", () => {
    expect(migration).toContain("requested_extension_hours NOT BETWEEN 1 AND 72");
    expect(migration).toContain("extension_hours smallint NOT NULL CHECK (extension_hours BETWEEN 1 AND 72)");
    expect(migration).toContain("proposed_deadline_at = base_deadline_at + (extension_hours * interval '1 hour')");
    expect(migration).not.toContain("proposed_deadline_at <= base_deadline_at + interval '72 hours'");
    expect(migration).toContain("status = 'accepted'");
    expect(migration).toContain("buyer_accepted_at = now_at");
    expect(migration).toContain("accepted_by_token_hash = requested_token_hash");
    expect(migration).toContain("accepted_by_token_hash IS NOT NULL");
    expect(migration).toContain("request_row.status <> 'pending'");
  });

  it("invalidates pending extensions when dispatch, cancellation, or a delivery notice makes them moot", () => {
    expect(migration).toContain("delivery_or_order_state_changed");
    expect(migration).toContain("orders.fulfillment_status IN ('dispatched','completed')");
    expect(migration).toContain("public.rinovyx_delivery_confirmation_workflows workflow");
    expect(migration).toContain("FOR UPDATE");
  });

  it("expires unanswered requests without changing the existing deadline", () => {
    expect(migration).toContain("expires_at <= now_at");
    expect(migration).toContain("'request_expired'");
    expect(migration).toContain("buyer_acceptance_deadline_elapsed");
  });

  it("uses only mutually accepted extensions for seller breach scoring and buyer-visible deadlines", () => {
    expect(migration).toContain("request.status = 'accepted'");
    expect(migration).toContain("COALESCE(extension.proposed_deadline_at, deposit.verified_at + interval '72 hours')");
    expect(migration).toContain("'depositVerifiedAt'");
    expect(migration).toContain("'sellerDeliveryDueAt'");
    expect(migration).toContain("'deadlineExtension'");
    expect(migration).toContain("'reason', extension.reason");
    expect(migration).toContain("rinovyx_delivery_deadline_latest_order_idx");
  });

  it("keeps all mutation behind narrowly granted security-definer functions", () => {
    expect(migration).toContain("SECURITY DEFINER");
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.rinovyx_request_seller_delivery_deadline_extension");
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_request_seller_delivery_deadline_extension");
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.rinovyx_accept_seller_delivery_deadline_extension");
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_accept_seller_delivery_deadline_extension");
    expect(migration).toContain("forward-only");
  });
});
