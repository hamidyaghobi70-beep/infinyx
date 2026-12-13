import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  new URL("../../migrations/085_rinovyx_buyer_payment_evidence_terms_v2.cjs", import.meta.url),
  "utf8"
);

describe("RINOVYX buyer payment evidence terms V2 migration", () => {
  it("preserves legacy accepted terms and adds the explicit buyer-evidence version", () => {
    expect(migration).toContain("storefront-buyer-terms-v1");
    expect(migration).toContain("storefront-direct-settlement-v1");
    expect(migration).toContain("storefront-direct-settlement-v2");
    expect(migration).toContain("orders_storefront_contact_consent_pair");
  });

  it("creates a V2 wrapper while keeping the legacy order-intent primitive internal", () => {
    expect(migration).toContain("rinovyx_submit_encrypted_direct_settlement_order_intent_with_buyer_token_v2");
    expect(migration).toContain("'storefront-direct-settlement-v1', contact_sharing_accepted");
    expect(migration).toContain("SET buyer_terms_version = 'storefront-direct-settlement-v2'");
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent_with_buyer_token_v2");
    expect(migration).toContain("FROM PUBLIC, infinyx_app");
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(");
    expect(migration).toContain("Migration 085 is forward-only");
  });
});
