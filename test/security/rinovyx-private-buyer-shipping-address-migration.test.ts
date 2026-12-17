import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/100_rinovyx_private_buyer_shipping_address.cjs");

describe("RINOVYX private buyer shipping address migration 100", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\n");
  }

  it("stores delivery address and postal code only as authenticated ciphertext", () => {
    const sql = sqlText();
    expect(sql).toContain("buyer_address_ciphertext text");
    expect(sql).toContain("buyer_postal_code_ciphertext text");
    expect(sql).toContain("app.rinovyx_buyer_address_ciphertext");
    expect(sql).toContain("app.rinovyx_buyer_postal_code_ciphertext");
    expect(sql).toContain("OR (encrypted_notes IS NOT NULL AND encrypted_notes !~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]*$')");
    expect(sql).toContain("buyer_address_ciphertext ~");
    expect(sql).toContain("buyer_postal_code_ciphertext ~");
    expect(sql).not.toMatch(/ADD COLUMN\s+buyer_address\s+varchar/iu);
    expect(sql).not.toMatch(/ADD COLUMN\s+buyer_postal_code\s+varchar/iu);
  });

  it("keeps disclosure bound to explicit consent and verified seller-owned acquisition", () => {
    const sql = sqlText();
    expect(sql).toContain("contact_sharing_accepted IS DISTINCT FROM true");
    expect(sql).toContain("orders.acquisition_class_snapshot = 'seller_owned_channel'");
    expect(sql).toContain("orders.acquisition_actor_snapshot = 'seller'");
    expect(sql).toContain("orders.acquisition_evidence_id_snapshot IS NOT NULL");
    expect(sql).toContain("orders.acquisition_recorded_at_snapshot IS NOT NULL");
    const contactStart = sql.indexOf("CREATE OR REPLACE FUNCTION public.rinovyx_get_storefront_buyer_contact_ciphertext");
    const contactBlock = sql.slice(contactStart, sql.indexOf("$function$;", contactStart));
    expect(contactBlock).not.toContain("buyer_email_ciphertext");
    expect(contactBlock).not.toContain("buyer_notes_ciphertext");
    expect(contactBlock).toContain("orders.cancelled_at IS NULL");
    expect(sql).toContain("buyer_shipping_details_shared_at IS NOT NULL");
    expect(sql).toContain("NEW.buyer_shipping_details_shared_at := clock_timestamp()");
    expect(sql).toContain("NEW.buyer_shipping_details_shared_at := NULL");
    expect(sql).toContain("a_rinovyx_set_storefront_shipping_details_consent");
    expect(sql).toContain("Buyer shipping-details consent evidence is immutable");
    expect(sql).toContain("rinovyx_buyer_shipping_details_consent_immutable");
    expect(sql).toContain("rinovyx_get_storefront_buyer_shipping_details_ciphertext");
    expect(sql).toContain("'address', shipping_row.buyer_address_ciphertext");
    expect(sql).toContain("'postalCode', shipping_row.buyer_postal_code_ciphertext");
    const shippingStart = sql.indexOf("CREATE FUNCTION public.rinovyx_get_storefront_buyer_shipping_details_ciphertext");
    const shippingBlock = sql.slice(shippingStart, sql.indexOf("$function$;", shippingStart));
    expect(shippingBlock).not.toContain("acquisition_class_snapshot");
    expect(shippingBlock).toContain("orders.cancelled_at IS NULL");
  });

  it("retires legacy public signatures and exposes only address-aware order submission", () => {
    const sql = sqlText();
    expect(sql).toContain("FROM PUBLIC, infinyx_app");
    expect(sql).toContain("text, text, text, text, text, text, text, jsonb, text, text, text, boolean, text");
    expect(sql).toContain("TO infinyx_app");
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
)");
    expect(sql).toContain("buyer_address_ciphertext ~");
    expect(sql).toContain("buyer_postal_code_ciphertext ~");
    expect(sql).not.toMatch(/ADD COLUMN\s+buyer_address\s+varchar/iu);
    expect(sql).not.toMatch(/ADD COLUMN\s+buyer_postal_code\s+varchar/iu);
  });

  it("keeps disclosure bound to explicit consent and verified seller-owned acquisition", () => {
    const sql = sqlText();
    expect(sql).toContain("contact_sharing_accepted IS DISTINCT FROM true");
    expect(sql).toContain("orders.acquisition_class_snapshot = 'seller_owned_channel'");
    expect(sql).toContain("orders.acquisition_actor_snapshot = 'seller'");
    expect(sql).toContain("orders.acquisition_evidence_id_snapshot IS NOT NULL");
    expect(sql).toContain("orders.acquisition_recorded_at_snapshot IS NOT NULL");
    const contactStart = sql.indexOf("CREATE OR REPLACE FUNCTION public.rinovyx_get_storefront_buyer_contact_ciphertext");
    const contactBlock = sql.slice(contactStart, sql.indexOf("$function$;", contactStart));
    expect(contactBlock).not.toContain("buyer_email_ciphertext");
    expect(contactBlock).not.toContain("buyer_notes_ciphertext");
    expect(contactBlock).toContain("orders.cancelled_at IS NULL");
    expect(sql).toContain("buyer_shipping_details_shared_at IS NOT NULL");
    expect(sql).toContain("NEW.buyer_shipping_details_shared_at := clock_timestamp()");
    expect(sql).toContain("NEW.buyer_shipping_details_shared_at := NULL");
    expect(sql).toContain("a_rinovyx_set_storefront_shipping_details_consent");
    expect(sql).toContain("Buyer shipping-details consent evidence is immutable");
    expect(sql).toContain("rinovyx_buyer_shipping_details_consent_immutable");
    expect(sql).toContain("rinovyx_get_storefront_buyer_shipping_details_ciphertext");
    expect(sql).toContain("'address', shipping_row.buyer_address_ciphertext");
    expect(sql).toContain("'postalCode', shipping_row.buyer_postal_code_ciphertext");
    const shippingStart = sql.indexOf("CREATE FUNCTION public.rinovyx_get_storefront_buyer_shipping_details_ciphertext");
    const shippingBlock = sql.slice(shippingStart, sql.indexOf("$function$;", shippingStart));
    expect(shippingBlock).not.toContain("acquisition_class_snapshot");
    expect(shippingBlock).toContain("orders.cancelled_at IS NULL");
  });

  it("retires legacy public signatures and exposes only address-aware order submission", () => {
    const sql = sqlText();
    expect(sql).toContain("FROM PUBLIC, infinyx_app");
    expect(sql).toContain("text, text, text, text, text, text, text, jsonb, text, text, text, boolean, text");
    expect(sql).toContain("TO infinyx_app");
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
