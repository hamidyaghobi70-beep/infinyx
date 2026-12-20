import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/115_rinovyx_buyer_delivery_confirmation_tokens.cjs");

describe("RINOVYX buyer delivery-confirmation token migration 115", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("uses the canonical text tenant key and binds issuance to the exact order intent", () => {
    const sql = sqlText();
    expect(sql).toContain("target_tenant_id text");
    expect(sql).toContain("order_record.tenant_id = intent.tenant_id");
    expect(sql).toContain("order_record.order_id = intent.order_id");
    expect(sql).toContain("intent.order_id = requested_order_id");
    expect(sql).toContain("intent.idempotency_key = requested_idempotency_key");
    expect(sql).toContain("order_record.order_origin = 'storefront'");
    expect(sql).toContain("FOR UPDATE OF intent, order_record");
  });

  it("persists only a SHA-256 token digest and limits function execution to the app role", () => {
    const sql = sqlText();
    expect(sql).toContain("octet_length(requested_token_hash) <> 32");
    expect(sql).toContain("token_hash");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.rinovyx_issue_buyer_delivery_confirmation(uuid, text, bytea) FROM PUBLIC");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_issue_buyer_delivery_confirmation(uuid, text, bytea) TO infinyx_app");
    expect(sql).not.toContain("requested_token text");
  });

  it("does not overwrite a completed confirmation and supports safe idempotent issuance", () => {
    const sql = sqlText();
    expect(sql).toContain("ON CONFLICT (tenant_id, order_id)");
    expect(sql).toContain("WHERE public.rinovyx_public_order_receipt_confirmations.confirmed_at IS NULL");
    expect(sql).toContain("confirmation.token_hash = requested_token_hash");
    expect(sql).toContain("COALESCE(issued, false)");
  });

  it("removes only the issuance function on rollback and preserves historical buyer evidence", () => {
    const statements: string[] = [];
    migration.down({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\\n");
    expect(sql).toContain("DROP FUNCTION IF EXISTS public.rinovyx_issue_buyer_delivery_confirmation");
    expect(sql).not.toContain("DROP TABLE");
    expect(sql).not.toContain("DELETE FROM public.rinovyx_public_order_receipt_confirmations");
  });
});
