import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/167_rinovyx_seller_identity_verification_evidence.cjs");

describe("RINOVYX seller identity verification evidence migration 167", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("stores only an opaque verification reference and a one-way evidence digest", () => {
    const sql = sqlText();
    expect(sql).toContain("evidence_reference_digest varchar(64)");
    expect(sql).toContain("NOT rolbypassrls");
    expect(sql).toContain("CREATE ROLE infinyx_seller_identity_executor");
    expect(sql).toContain("CREATE ROLE infinyx_seller_terms_executor");
    expect(sql).toContain("rolbypassrls AND NOT rolcreatedb");
    expect(sql).toContain("CHECK (evidence_reference_digest ~ '^[a-f0-9]{64}$')");
    expect(sql).not.toContain("national_id_number");
    expect(sql).not.toContain("document_image");
    expect(sql).not.toContain("raw_identity_document");
  });

  it("inserts permission-registry rows under their actual table owner and restores the migration role", () => {
    const sql = sqlText();
    expect(sql).toContain("SELECT pg_catalog.pg_get_userbyid(c.relowner)");
    expect(sql).toContain("registry_owner IS DISTINCT FROM permissions_owner");
    expect(sql).toContain("GRANT %I TO CURRENT_USER WITH SET TRUE, INHERIT FALSE");
    expect(sql).toContain("SET LOCAL ROLE %I");
    expect(sql).toContain("REVOKE SET OPTION FOR %I FROM CURRENT_USER");
    expect(sql).toContain("GRANT infinyx_seller_identity_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE");
    expect(sql).toContain("GRANT infinyx_seller_terms_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE");
    expect(sql.indexOf("DO $role_registry$")).toBeLessThan(
      sql.indexOf("GRANT infinyx_platform_finance_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE")
    );
    const financeRoleAt = sql.indexOf("SET LOCAL ROLE infinyx_platform_finance_executor");
    const financeRevokeAt = sql.indexOf("REVOKE ALL ON FUNCTION public.platform_record_authorization_denial");
    const financeResetAt = sql.indexOf("RESET ROLE", financeRevokeAt);
    const sellerRoleGrantAt = sql.indexOf("GRANT infinyx_seller_identity_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE");
    const sellerRoleSetAt = sql.indexOf("SET LOCAL ROLE infinyx_seller_identity_executor", sellerRoleGrantAt);
    expect(financeRevokeAt).toBeGreaterThan(financeRoleAt);
    expect(financeResetAt).toBeGreaterThan(financeRevokeAt);
    expect(sellerRoleGrantAt).toBeGreaterThan(financeResetAt);
    expect(sellerRoleSetAt).toBeGreaterThan(sellerRoleGrantAt);
  });

  it("requires a platform identity-verifier permission and an independent reviewer", () => {
    const sql = sqlText();
    expect(sql).toContain("'platform.seller.identity.verify'");
    expect(sql).toContain("p_actor_user_id=p_seller_user_id");
    expect(sql).toContain("staff.status='active'");
    expect(sql).toContain("account.status='active'");
    expect(sql).toContain("membership.role IN ('owner','admin')");
  });

  it("prevents identity verification evidence from being updated or deleted", () => {
    const sql = sqlText();
    expect(sql).toContain("rinovyx_seller_identity_verifications_immutable");
    expect(sql).toContain("BEFORE UPDATE OR DELETE ON public.rinovyx_seller_identity_verifications");
    expect(sql).toContain("Seller identity verification evidence is immutable");
  });

  it("binds deposit acceptance to a reviewed identity record for the same seller and tenant", () => {
    const sql = sqlText();
    expect(sql).toContain("rinovyx_deposit_acceptance_identity_verification_fk");
    expect(sql).toContain("identity_proof.verified_at IS DISTINCT FROM NEW.identity_verified_at");
    expect(sql).toContain("require an independently reviewed identity proof");
  });

  it("keeps seller acceptance writes behind a tenant-bound SECURITY DEFINER function", () => {
    const sql = sqlText();
    expect(sql).toContain("CREATE FUNCTION public.rinovyx_accept_store_deposit_terms");
    expect(sql).toContain("NULLIF(current_setting('app.tenant_id',true),'') IS DISTINCT FROM p_tenant_id");
    expect(sql).toContain("SET LOCAL ROLE infinyx_seller_terms_executor");
    expect(sql).toContain("SET LOCAL ROLE infinyx_seller_identity_executor");
    expect(sql).not.toContain("OWNER TO infinyx_seller_terms_executor");
    expect(sql).not.toContain("OWNER TO infinyx_seller_identity_executor");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_accept_store_deposit_terms");
    expect(sql).toContain("GRANT INSERT (acceptance_id,tenant_id,accepted_by_user_id,contract_version");
    expect(sql).toContain("challenge.consumed_at=challenge.verified_at");
    expect(sql).toContain("challenge.superseded_at IS NULL");
    expect(sql).toContain("challenge.verified_at >= statement_timestamp()-interval '10 minutes'");
    expect(sql).toContain("'rinovyx.seller_deposit_terms_acceptance'");
    expect(sql).toContain("INSERT INTO public.security_audit_events");
  });

  it("writes an immutable audit event and remains forward-only", () => {
    const sql = sqlText();
    expect(sql).toContain("'rinovyx.seller_identity_verification'");
    expect(sql).toContain("public.security_audit_events");
    expect(sql).toContain("'platform.seller.identity.verify'");
    expect(sql).toContain("SET LOCAL ROLE infinyx_platform_finance_executor");
    expect(sql).not.toContain("OWNER TO infinyx_platform_finance_executor");
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
