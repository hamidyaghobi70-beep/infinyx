import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(new URL("../../migrations/170_rinovyx_order_backed_reviews.cjs", import.meta.url), "utf8");
const eligibilityMigration = readFileSync(new URL("../../migrations/171_rinovyx_public_order_review_eligibility.cjs", import.meta.url), "utf8");

describe("RINOVYX order-backed review migration", () => {
  it("enforces one immutable four-dimension review per storefront order", () => {
    expect(migration).toContain("UNIQUE (tenant_id, order_id)");
    expect(migration).toContain("product_quality BETWEEN 1 AND 5");
    expect(migration).toContain("description_accuracy BETWEEN 1 AND 5");
    expect(migration).toContain("seller_communication BETWEEN 1 AND 5");
    expect(migration).toContain("delivery_experience BETWEEN 1 AND 5");
    expect(migration).toContain("rinovyx_order_reviews_immutable");
    expect(migration).toContain("rinovyx_order_review_events_immutable");
  });

  it("requires a valid buyer token and explicit buyer-confirmed delivery, never auto-confirmation", () => {
    expect(migration).toContain("token_row.confirmed_at IS NULL");
    expect(migration).toContain("workflow_row.state IS DISTINCT FROM 'buyer_confirmed'");
    expect(migration).toContain("order_row.order_origin IS DISTINCT FROM 'storefront'");
    expect(migration).toContain("order_row.buyer_received_at IS NULL");
    expect(migration).toContain("state IN ('open','responded')");
    expect(migration).toContain("event_type = 'refund_initiated'");
    expect(migration).not.toContain("workflow_row.state IN ('buyer_confirmed','auto_confirmed')");
  });

  it("keeps all review evidence tenant-isolated and inaccessible directly to the application role", () => {
    expect(migration.match(/ENABLE ROW LEVEL SECURITY/g)).toHaveLength(4);
    expect(migration.match(/FORCE ROW LEVEL SECURITY/g)).toHaveLength(4);
    expect(migration).toContain("REVOKE ALL ON public.rinovyx_order_reviews");
    expect(migration).toContain("FROM PUBLIC, infinyx_app");
    expect(migration).toContain("BYPASSRLS");
    expect(migration).toContain("NOLOGIN NOSUPERUSER");
    expect(migration).toContain("REVOKE CREATE ON SCHEMA public FROM infinyx_rinovyx_review_executor");
  });

  it("withholds public aggregate ratings below five reviews and anonymizes buyer identity", () => {
    expect(migration).toContain("count(*) >= 5");
    expect(migration).toContain("'minimum_count_not_met'");
    expect(migration).toContain("'reviewerLabel', 'خریدار تأییدشده'");
    expect(migration).toContain("NULL END");
  });

  it("supports one-time seller responses, buyer reports and audited platform moderation", () => {
    expect(migration).toContain("UNIQUE (tenant_id, review_id)");
    expect(migration).toContain("'review_reported'");
    expect(migration).toContain("'platform.customer.review.moderate'");
    expect(migration).toContain("platform_record_review_authorization_denial");
    expect(migration).toContain("platform_list_order_reviews");
    expect(migration).toContain("platform_moderate_order_review");
    expect(migration).toContain("'privileged.action', 'succeeded'");
    expect(migration).toContain("'authorization.denied', 'denied'");
  });

  it("restores the review form only when the recovered order token remains eligible", () => {
    expect(eligibilityMigration).toContain("rinovyx_get_public_order_review_eligibility");
    expect(eligibilityMigration).toContain("confirmation.expires_at > clock_timestamp()");
    expect(eligibilityMigration).toContain("confirmation.confirmed_at IS NOT NULL");
    expect(eligibilityMigration).toContain("workflow.state = 'buyer_confirmed'");
    expect(eligibilityMigration).toContain("orders.buyer_received_at IS NOT NULL");
    expect(eligibilityMigration).toContain("NOT EXISTS (");
    expect(eligibilityMigration).toContain("public.rinovyx_order_reviews review");
    expect(eligibilityMigration).toContain("state IN ('open','responded')");
    expect(eligibilityMigration).toContain("event_type = 'refund_initiated'");
    expect(eligibilityMigration).toContain("OWNER TO infinyx_rinovyx_review_executor");
    expect(eligibilityMigration).toContain("TO infinyx_app");
    expect(eligibilityMigration).toContain("FROM PUBLIC");
    expect(eligibilityMigration).toContain("Migration 171 is forward-only");
  });

  it("preserves append-only evidence and refuses destructive rollback", () => {
    expect(migration).toContain("BEFORE UPDATE OR DELETE");
    expect(migration).toContain("Migration 170 is forward-only");
  });
});
