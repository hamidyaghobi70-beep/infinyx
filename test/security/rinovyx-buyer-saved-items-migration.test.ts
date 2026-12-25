import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  new URL("../../migrations/176_rinovyx_buyer_saved_items.cjs", import.meta.url), "utf8"
);

describe("RINOVYX buyer saved-item migration", () => {
  it("creates buyer-owned cross-seller references with restrictive identity foreign keys", () => {
    expect(migration).toContain("rinovyx_buyer_saved_products");
    expect(migration).toContain("rinovyx_buyer_saved_sellers");
    expect(migration).toContain("REFERENCES public.users(id) ON DELETE RESTRICT");
    expect(migration).toContain("REFERENCES public.products(tenant_id, product_id) ON DELETE RESTRICT");
    expect(migration).toContain("REFERENCES public.tenants(id) ON DELETE RESTRICT");
    expect(migration).toContain("requested_storefront_slug");
    expect(migration).toContain("storefront_status = 'published'");
    expect(migration).toContain("PRIMARY KEY (buyer_user_id, product_id)");
    expect(migration).toContain("PRIMARY KEY (buyer_user_id, tenant_id)");
  });

  it("forces buyer isolation and denies direct application table access", () => {
    expect(migration).toContain("ENABLE ROW LEVEL SECURITY");
    expect(migration).toContain("FORCE ROW LEVEL SECURITY");
    expect(migration).toContain("current_setting('app.user_id', true)");
    expect(migration).toContain("FROM PUBLIC, infinyx_app");
    expect(migration).toContain("BYPASSRLS");
    expect(migration).toContain("NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION");
  });

  it("uses fixed-search-path security-definer functions and authenticated server identity", () => {
    expect(migration).toContain("SET search_path = pg_catalog, public SET row_security = off");
    expect(migration).toContain("rinovyx_buyer_engagement_actor()");
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_save_buyer_product(uuid) TO infinyx_app");
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_save_buyer_seller(text) TO infinyx_app");
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_list_buyer_saved_items(integer) TO infinyx_app");
  });

  it("limits the executor to the public catalogue columns it actually reads", () => {
    expect(migration).toContain("GRANT SELECT (");
    expect(migration).toContain("archived_at, availability_status, stock_quantity");
    expect(migration).toContain("currency_minor_unit_exponent, name, business_description");
    expect(migration).not.toContain("GRANT SELECT ON public.products, public.tenants");
  });

  it("only saves and returns currently public marketplace inventory", () => {
    expect(migration).toContain("t.storefront_status = 'published'");
    expect(migration).toContain("t.storefront_slug IS NOT NULL");
    expect(migration).toContain("p.archived_at IS NULL");
    expect(migration).toContain("p.availability_status = 'active'");
    expect(migration).toContain("(p.stock_quantity IS NULL OR p.stock_quantity > 0)");
    expect(migration).toContain("WITH eligible AS MATERIALIZED");
    expect(migration).toContain("ON CONFLICT (buyer_user_id,product_id) DO NOTHING");
    expect(migration).not.toContain("FOR SHARE");
    expect(migration).toContain("LIMIT requested_limit");
  });

  it("does not copy private customer data or introduce payment dependencies", () => {
    expect(migration).not.toMatch(/buyer_phone|buyer_email|iban|bank|gateway|psp|wallet_credit|payment_provider/iu);
  });

  it("preserves buyer preference evidence with a forward-only migration", () => {
    expect(migration).toContain("Migration 176 is forward-only");
  });
});
