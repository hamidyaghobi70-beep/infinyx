import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migrations = [
  require("../../migrations/105_rinovyx_verified_store_reviews.cjs"),
  require("../../migrations/106_rinovyx_buyer_delivery_confirmation_intents.cjs"),
  require("../../migrations/107_rinovyx_review_moderation_authority.cjs"),
  require("../../migrations/108_rinovyx_review_safe_read_functions.cjs"),
  require("../../migrations/109_rinovyx_review_evidence_immutability.cjs"),
  require("../../migrations/110_rinovyx_buyer_handoff_payment_attestation.cjs")
];

function sqlFor(migration: { up: (pgm: { sql: (value: string) => void }) => void }): string {
  const statements: string[] = [];
  migration.up({ sql: value => statements.push(value) });
  return statements.join("\n");
}

describe("RINOVYX verified reviews migrations 105-109", () => {
  it("creates order-bound reviews with four constrained ratings, one-review uniqueness and forced RLS", () => {
    const sql = sqlFor(migrations[0]!);
    expect(sql).toContain("UNIQUE (tenant_id, order_id)");
    expect(sql).toContain("product_quality BETWEEN 1 AND 5");
    expect(sql).toContain("listing_accuracy BETWEEN 1 AND 5");
    expect(sql).toContain("delivery_punctuality BETWEEN 1 AND 5");
    expect(sql).toContain("seller_communication BETWEEN 1 AND 5");
    expect(sql).toContain("ENABLE ROW LEVEL SECURITY");
    expect(sql).toContain("FORCE ROW LEVEL SECURITY");
    expect(sql).toContain("octet_length(p_token_hash) <> 32");
    expect(sql).toContain("ON CONFLICT (tenant_id, order_id) DO NOTHING");
    expect(sql).toContain("moderation_state varchar(16) NOT NULL DEFAULT 'pending'");
    expect(sql).not.toContain("buyer_email");
    expect(sql).not.toContain("buyer_phone");
    expect(sql).not.toContain("buyer_address");
    expect(sql).toContain("buyer_payment_reported_at IS NULL");
    expect(sql).toContain("p_comment ~*");
    expect(sql).toContain("p_comment ~ '([+]?[0-9]");

  });

  it("binds the buyer delivery credential to the exact order and idempotency key", () => {
    const sql = sqlFor(migrations[1]!);
    expect(sql).toContain("p_order_id uuid, p_idempotency_key text, p_token_hash bytea");
    expect(sql).toContain("intent.order_id = p_order_id");
    expect(sql).toContain("intent.idempotency_key = p_idempotency_key");
    expect(sql).toContain("octet_length(p_token_hash) <> 32");
    expect(sql).toContain("confirmed_at IS NULL");
    expect(sql).toContain("buyer_payment_reported_at = clock_timestamp()");

    expect(sql).toContain("interval '180 days'");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_issue_buyer_delivery_confirmation(uuid,text,bytea) TO infinyx_app");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.rinovyx_confirm_public_order_receipt");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_confirm_public_order_receipt(bytea) TO PUBLIC");
    expect(sql).toContain("buyer physical-delivery confirmation only");
  });

  it("requires explicit platform review-moderator authority and audits state changes", () => {
    const sql = sqlFor(migrations[2]!);
    expect(sql).toContain("platform_reviews_moderator");
    expect(sql).toContain("platform.rinovyx.reviews.moderate");
    expect(sql).toContain("current_setting('app.user_id', true)");
    expect(sql).toContain("public.platform_check_permission");
    expect(sql).toContain("INSERT INTO public.rinovyx_store_review_events");
    expect(sql).toContain("p_action NOT IN ('publish','hide','reject')");
  });

  it("uses safe SECURITY DEFINER functions for public reads and staff queue access", () => {
    const sql = sqlFor(migrations[3]!);
    expect(sql).toContain("rinovyx_get_public_store_reviews");
    expect(sql).toContain("tenant.storefront_status = 'published'");
    expect(sql).toContain("review.moderation_state = 'published'");
    expect(sql).toContain("SET row_security = off");
    expect(sql).toContain("rinovyx_list_store_review_moderation_queue");
    expect(sql).toContain("platform.rinovyx.reviews.moderate");
  });

  it("records buyer-reported direct payment only alongside physical receipt", () => {
    const sql = sqlFor(migrations[5]!);
    expect(sql).toContain("ADD COLUMN buyer_payment_reported_at timestamptz");
    expect(sql).toContain("buyer_payment_reported_at IS NULL OR buyer_received_at IS NOT NULL");
    expect(sql).toContain("not independently verified by RINOVYX");
    expect(() => migrations[5]!.down({ sql: () => undefined })).toThrow(/forward-only/);
  });

  it("makes reviews, seller responses, reports and event history immutable at database level", () => {
    const sql = sqlFor(migrations[4]!);
    expect(sql).toContain("BEFORE UPDATE OR DELETE ON public.rinovyx_store_reviews");
    expect(sql).toContain("BEFORE UPDATE OR DELETE ON public.rinovyx_store_review_responses");
    expect(sql).toContain("BEFORE UPDATE OR DELETE ON public.rinovyx_store_review_reports");
    expect(sql).toContain("BEFORE UPDATE OR DELETE ON public.rinovyx_store_review_events");
    expect(sql).toContain("RINOVYX review evidence cannot be deleted");
    expect(sql).toContain("RINOVYX review content and order binding are immutable");
    expect(() => migrations[0]!.down({ sql: () => undefined })).toThrow(/forward-only/);
    expect(() => migrations[4]!.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
