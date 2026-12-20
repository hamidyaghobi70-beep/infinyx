import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/121_rinovyx_buyer_direct_remainder_payment_attestation.cjs") as {
  up: (pgm: { sql: (value: string) => void }) => void;
  down: () => void;
};

function sqlFor(): string {
  const statements: string[] = [];
  migration.up({ sql: value => statements.push(value) });
  return statements.join("\n");
}

describe("RINOVYX buyer direct-remainder payment attestation migration 121", () => {
  it("stores only buyer-reported evidence and binds it to a confirmed receipt", () => {
    const sql = sqlFor().replace(/\s+/gu, " ").toLowerCase();
    expect(sql).toContain("add column buyer_payment_reported_at timestamptz");
    expect(sql).toContain("buyer_payment_reported_at is null or buyer_received_at is not null");
    expect(sql).toContain("not independently verified by rinovyx or a bank/provider");
    expect(sql).toContain("unique (tenant_id, order_id)");
    expect(sql).toContain("unique (tenant_id, idempotency_key)");
    expect(sql).toContain("octet_length(token_hash) = 32");
    expect(sql).toContain("attested_amount_minor_units bigint not null check (attested_amount_minor_units > 0)");
    expect(sql).toContain("snapshot.seller_remaining_minor_units");
  });

  it("forces tenant RLS and keeps attestation rows inaccessible to the application role", () => {
    const sql = sqlFor().replace(/\s+/gu, " ").toLowerCase();
    expect(sql).toContain("enable row level security");
    expect(sql).toContain("force row level security");
    expect(sql).toContain("nullif(current_setting('app.tenant_id', true), '')");
    expect(sql).toContain("revoke all on public.rinovyx_buyer_payment_attestations from public, infinyx_app");
    expect(sql).toContain("before update or delete on public.rinovyx_buyer_payment_attestations");
    expect(sql).toContain("before truncate on public.rinovyx_buyer_payment_attestations");
  });

  it("requires explicit buyer attestation and reuses the current delivery state machine", () => {
    const sql = sqlFor().replace(/\s+/gu, " ").toLowerCase();
    expect(sql).toContain("buyer_attests_direct_remainder_payment is distinct from true");
    expect(sql).toContain("public.rinovyx_submit_buyer_delivery_response(");
    expect(sql).toContain("workflow_state is distinct from 'buyer_confirmed'");
    expect(sql).toContain("outcome is null or outcome->>'status' is distinct from 'buyer_confirmed'");
    expect(sql).toContain("on conflict (tenant_id, order_id) do nothing");
    expect(sql).toContain("revoke all on function public.rinovyx_submit_buyer_delivery_response(bytea,text,text) from public, infinyx_app");
    expect(sql).toContain("grant execute on function public.rinovyx_submit_buyer_delivery_response_with_payment_attestation(bytea,text,text,boolean) to infinyx_app");
  });

  it("requires both explicit buyer receipt and payment attestation before platform-share recognition", () => {
    const sql = sqlFor().replace(/\s+/gu, " ").toLowerCase();
    expect(sql).toContain("workflow_state is distinct from 'buyer_confirmed'");
    expect(sql).toContain("order_row.buyer_payment_reported_at is null");
    expect(sql).toContain("from public.rinovyx_buyer_payment_attestations attestation");
    expect(sql).toContain("operational auto-confirmation is not buyer consent");
  });

  it("is forward-only to preserve financial and buyer evidence", () => {
    expect(() => migration.down()).toThrow(/forward-only/u);
  });
});
