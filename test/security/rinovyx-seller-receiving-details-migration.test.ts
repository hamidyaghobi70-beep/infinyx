import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  new URL("../../migrations/129_rinovyx_seller_receiving_details.cjs", import.meta.url),
  "utf8"
);

describe("RINOVYX seller receiving details migration", () => {
  it("stores bank identifiers only as authenticated-encryption envelopes", () => {
    expect(migration).toContain("account_holder_name_ciphertext text");
    expect(migration).toContain("card_number_ciphertext text");
    expect(migration).toContain("iban_ciphertext text");
    expect(migration).toContain("card_last_four char(4)");
    expect(migration).toContain("iban_last_four char(4)");
    expect(migration).toContain("rinovyx_seller_receiving_ciphertext_shape");
    expect(migration).not.toMatch(/\\b(card_number|iban|account_holder_name)\\s+text\\b/u);
  });

  it("enforces tenant isolation on both current settings and append-only audit events", () => {
    expect(migration).toContain("ENABLE ROW LEVEL SECURITY");
    expect(migration).toContain("FORCE ROW LEVEL SECURITY");
    expect(migration).toContain("current_setting('app.tenant_id', true)");
    expect(migration).toContain("rinovyx_seller_receiving_tenant_scope");
    expect(migration).toContain("rinovyx_seller_receiving_events_tenant_scope");
    expect(migration).toContain("rinovyx_seller_receiving_events_append_only");
    expect(migration).toContain("BEFORE TRUNCATE ON public.rinovyx_seller_receiving_detail_events");
    expect(migration).toContain("Seller receiving-detail audit evidence is append-only");
  });

  it("grants only the tenant-scoped operations needed by the application role", () => {
    expect(migration).toContain("GRANT SELECT, INSERT, UPDATE ON public.rinovyx_seller_receiving_details TO infinyx_app");
    expect(migration).toContain("GRANT SELECT, INSERT ON public.rinovyx_seller_receiving_detail_events TO infinyx_app");
    expect(migration).toContain("REVOKE ALL ON TABLE public.rinovyx_seller_receiving_details FROM PUBLIC");
    expect(migration).toContain("REVOKE ALL ON TABLE public.rinovyx_seller_receiving_detail_events FROM PUBLIC");
    expect(migration).toContain("Refusing to remove seller receiving details or audit evidence");
  });
});
