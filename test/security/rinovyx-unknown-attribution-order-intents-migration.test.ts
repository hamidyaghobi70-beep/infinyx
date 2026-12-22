import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const unknownIntentMigration = require("../../migrations/132_rinovyx_unknown_attribution_order_intents.cjs");
const unknownAttributionMigration = require("../../migrations/133_rinovyx_allow_unknown_attribution_order_intents.cjs");

function migrationSql(migration: { up: (pgm: { sql: (statement: string) => void }) => void }): string {
  const statements: string[] = [];
  migration.up({ sql: (statement: string) => statements.push(statement) });
  return statements.join("\\n");
}

describe("RINOVYX unknown-attribution storefront order migrations 132/133", () => {
  it("keeps malformed non-empty proof digests invalid while allowing an absent proof context", () => {
    const sql = migrationSql(unknownIntentMigration);
    expect(sql).toContain("requested_attribution_proof_digest IS NOT NULL");
    expect(sql).toContain("requested_attribution_proof_digest <> ''");
    expect(sql).toContain("requested_attribution_proof_digest !~ '^[a-f0-9]{64}$'");
    expect(sql).toContain("ELSE");
    expect(sql).toContain("set_config('app.rinovyx_attribution_proof_digest', '', true)");
  });

  it("uses stable SQL anchors and scopes the trusted writer authorization to the order insert", () => {
    const sql = migrationSql(unknownIntentMigration);
    expect(sql).toContain("original_order_insert text := $old$INSERT INTO public.orders$old$");
    expect(sql).toContain("original_order_insert_end text := $old$buyer_terms_version, clock_timestamp(), NULL);$old$");
    expect(sql).toContain("set_config('app.rinovyx_order_intent_authorized', 'v1', true)");
    expect(sql).toContain("set_config('app.rinovyx_order_intent_authorized', '', true)");
    expect(sql).toContain("Expected original order insert anchors were not found");
  });

  it("only upgrades provenance for a valid, tenant-bound, active, single-use seller-social proof", () => {
    const sql = migrationSql(unknownAttributionMigration);
    expect(sql).toContain("current_setting('app.rinovyx_order_intent_authorized', true) IS DISTINCT FROM 'v1'");
    expect(sql).toContain("current_user = session_user");
    expect(sql).toContain("proof.tenant_id = NEW.tenant_id");
    expect(sql).toContain("proof.consumed_at IS NULL");
    expect(sql).toContain("proof.expires_at > clock_timestamp()");
    expect(sql).toContain("growth_link.channel = 'seller_social'");
    expect(sql).toContain("FOR UPDATE OF proof, growth_link");
    expect(sql).toContain("consumed_order_id = NEW.order_id");
  });

  it("leaves missing, malformed, expired or unavailable proof as unknown provenance without opening buyer-contact disclosure", () => {
    const sql = migrationSql(unknownAttributionMigration);
    expect(sql).toContain("IF requested_digest IS NULL OR requested_digest !~ '^[a-f0-9]{64}$' THEN");
    expect(sql).toContain("RETURN NEW");
    expect(sql).toContain("Buyer-contact disclosure remains independently gated");
    expect(sql).toContain("SECURITY INVOKER");
  });

  it("restores the previous proof and order-insert behavior on rollback", () => {
    const statements: string[] = [];
    unknownIntentMigration.down({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\\n");
    expect(sql).toContain("Migration 132 rollback preconditions were not met");
    expect(sql).toContain("function_definition := replace(function_definition, replacement_order_insert, original_order_insert)");
    expect(sql).toContain("function_definition := replace(function_definition, replacement_order_insert_end, original_order_insert_end)");
  });
});
