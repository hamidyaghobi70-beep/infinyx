import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  new URL("../../migrations/118_rinovyx_confirm_buyer_delivery_token.cjs", import.meta.url),
  "utf8"
);

describe("RINOVYX explicit buyer confirmation credential state", () => {
  it("checks a matching idempotency replay before rejecting a confirmed credential", () => {
    const replay = migration.indexOf("RETURN jsonb_build_object('status',prior_event.status,'replayed',true)");
    const confirmedGuard = migration.indexOf("IF token_row.confirmed_at IS NOT NULL THEN");
    expect(replay).toBeGreaterThan(-1);
    expect(confirmedGuard).toBeGreaterThan(replay);
    expect(migration).toContain("requested_action = 'object_delivery' AND prior_event.status NOT IN ('objection_open','late_objection')");
    expect(migration).not.toContain("prior_event.status NOT IN ('buyer_objection','late_objection')");
  });

  it("marks the credential confirmed only in the explicit buyer-confirmation branch", () => {
    expect(migration).toContain("IF next_state IN ('objection_open','late_objection')");
    expect(migration).toContain("ELSIF next_state = 'buyer_confirmed' THEN");
    expect(migration).toContain("SET confirmed_at = now_at");
    expect(migration).toContain("AND confirmed_at IS NULL");
    expect(migration).toContain("buyer_receipt_confirmed");
    expect(migration).not.toContain("SET confirmed_at = now_at\n       WHERE tenant_id");
  });

  it("writes the confirmation timestamp exactly once inside the explicit buyer branch before the ledger event", () => {
    const buyerBranch = migration.indexOf("ELSIF next_state = 'buyer_confirmed' THEN");
    const timestampWrite = migration.indexOf("SET confirmed_at = now_at");
    const ledgerWrite = migration.indexOf("INSERT INTO public.rinovyx_deposit_ledger_events", timestampWrite);
    expect(migration).toContain("CREATE OR REPLACE FUNCTION public.rinovyx_submit_buyer_delivery_response");
    expect(buyerBranch).toBeGreaterThan(-1);
    expect(timestampWrite).toBeGreaterThan(buyerBranch);
    expect(ledgerWrite).toBeGreaterThan(timestampWrite);
    expect(migration.match(/SET confirmed_at = now_at/gu)).toHaveLength(1);
  });

  it("keeps auto-confirmation operational and preserves the existing function grant", () => {
    expect(migration).toContain("'auto_confirmed','system'");
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_submit_buyer_delivery_response(bytea, text, text) TO infinyx_app");
    expect(migration).toContain("forward-only");
  });
});
