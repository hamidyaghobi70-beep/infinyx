import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  new URL("../../migrations/084_rinovyx_restore_buyer_payment_evidence_v1.cjs", import.meta.url),
  "utf8"
);

describe("RINOVYX V1 buyer payment evidence migration", () => {
  it("uses a forward-only wrapper around encrypted direct-settlement order intent", () => {
    expect(migration).toContain("CREATE FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent_with_buyer_token");
    expect(migration).toContain("public.rinovyx_submit_encrypted_direct_settlement_order_intent(");
    expect(migration).toContain("FOR UPDATE");
    expect(migration).toContain("decode(requested_buyer_token_hash_hex, 'hex')");
    expect(migration).toContain("clock_timestamp() + interval '180 days'");
    expect(migration).toContain("buyerReceiptTokenIssued");
    expect(migration).toContain("Migration 084 is forward-only");
  });

  it("restores only narrow function execution and tenant-scoped evidence metadata reads", () => {
    expect(migration).toContain("TO infinyx_app");
    expect(migration).toContain("GRANT SELECT (evidence_id, tenant_id, order_id, evidence_status, submitted_at)");
    expect(migration).toContain("REVOKE ALL ON public.rinovyx_public_order_receipt_confirmations FROM PUBLIC, infinyx_app");
    expect(migration).not.toMatch(/GRANT SELECT ON public\.rinovyx_private_buyer_receipt_evidence\b/u);
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent_with_buyer_token");
    expect(migration).not.toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_submit_public_storefront_order");
  });

  it("enforces buyer evidence at the commission database boundary", () => {
    expect(migration).toContain("CREATE FUNCTION public.enforce_rinovyx_buyer_payment_evidence_for_commission()");
    expect(migration).toContain("CREATE TRIGGER rinovyx_commission_requires_buyer_payment_evidence");
    expect(migration).toContain("BEFORE INSERT OR UPDATE OF tenant_id, order_id");
    expect(migration).toContain("Buyer payment evidence is required before commission assessment");
    expect(migration).toContain("evidence_status IN ('submitted', 'verified')");
  });

  it("does not reverse or rewrite the retired historical migrations", () => {
    expect(migration).not.toContain("DROP FUNCTION public.rinovyx_get_public_order_status");
    expect(migration).not.toContain("DROP TABLE public.rinovyx_private_buyer_receipt_evidence");
    expect(migration).not.toContain("DROP TABLE public.rinovyx_public_order_receipt_confirmations");
  });
});
