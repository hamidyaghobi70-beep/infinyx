import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/152_rinovyx_seller_phone_otp_challenges.cjs");
const mutationMigration = require("../../migrations/153_rinovyx_phone_otp_mutation_functions.cjs");

function sqlText(): string {
  const statements: string[] = [];
  migration.up({ sql: (statement: string) => statements.push(statement) });
  return statements.join("\\n");
}

function mutationSqlText(): string {
  const statements: string[] = [];
  mutationMigration.up({ sql: (statement: string) => statements.push(statement) });
  return statements.join("\\n");
}

describe("RINOVYX seller phone OTP persistence migration 152", () => {
  it("persists only keyed fingerprints and OTP digests, never raw phone or plaintext code", () => {
    const sql = sqlText();
    expect(sql).toContain("phone_fingerprint varchar(64)");
    expect(sql).toContain("code_digest bytea NOT NULL CHECK (octet_length(code_digest)=32)");
    expect(sql).toContain("HMAC-SHA-256 phone fingerprint, never a plain hash");
    expect(sql).not.toContain("phone_e164");
    expect(sql).not.toContain("otp_code text");
  });

  it("binds challenges to tenant, user, purpose, five-minute expiry and bounded attempts", () => {
    const sql = sqlText();
    expect(sql).toContain("tenant_id text NOT NULL REFERENCES public.tenants(id)");
    expect(sql).toContain("user_id uuid NOT NULL REFERENCES public.users(id)");
    expect(sql).toContain("purpose varchar(40) NOT NULL CHECK (purpose='seller_deposit_terms')");
    expect(sql).toContain("expires_at <= created_at + interval '5 minutes'");
    expect(sql).toContain("verification_attempts BETWEEN 0 AND 5");
    expect(sql).toContain("rinovyx_phone_otp_one_active_challenge_idx");
  });

  it("enforces tenant/user RLS and retains append-only OTP audit events", () => {
    const sql = sqlText();
    expect(sql).toContain("ENABLE ROW LEVEL SECURITY");
    expect(sql).toContain("FORCE ROW LEVEL SECURITY");
    expect(sql).toContain("membership.tenant_id=rinovyx_phone_otp_challenges.tenant_id");
    expect(sql).toContain("membership.internal_user_id=rinovyx_phone_otp_challenges.user_id");
    expect(sql).toContain("BEFORE UPDATE OR DELETE ON public.rinovyx_phone_otp_events");
    expect(sql).toContain("'verification_failed'");
    expect(sql).toContain("'delivery_unknown'");
  });

  it("requires the exact recent verified OTP event for immutable seller deposit acceptance", () => {
    const sql = sqlText();
    expect(sql).toContain("NEW.otp_event_id::uuid");
    expect(sql).toContain("verified_challenge.tenant_id IS DISTINCT FROM NEW.tenant_id");
    expect(sql).toContain("verified_challenge.user_id IS DISTINCT FROM NEW.accepted_by_user_id");
    expect(sql).toContain("verified_challenge.phone_fingerprint IS DISTINCT FROM NEW.verified_phone_sha256");
    expect(sql).toContain("verified_challenge.verified_at IS DISTINCT FROM NEW.phone_verified_at");
    expect(sql).toContain("interval '10 minutes'");
    expect(sql).toContain("FOR SHARE");
  });

  it("keeps migration 152 forward-only", () => {
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });

  it("prevents the application role from reading OTP digests or directly mutating challenges", () => {
    const sql = mutationSqlText();
    expect(sql).toContain("REVOKE UPDATE,SELECT,INSERT ON public.rinovyx_phone_otp_challenges FROM infinyx_app");
    expect(sql).toContain("GRANT INSERT (event_id,tenant_id,user_id,phone_fingerprint,purpose,code_digest,expires_at)");
    expect(sql).toContain("GRANT SELECT (event_id,tenant_id,user_id,phone_fingerprint,purpose,delivery_status");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.rinovyx_verify_phone_otp_challenge");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_verify_phone_otp_challenge");
    expect(sql).toContain("CREATE FUNCTION public.rinovyx_phone_otp_actor_authorized(requested_tenant_id text,requested_user_id uuid)");
    expect(sql).toContain("CREATE POLICY rinovyx_phone_otp_challenges_tenant_user_policy");
    expect(sql).toContain("USING (public.rinovyx_phone_otp_actor_authorized(tenant_id,user_id))");
    expect(sql).not.toContain("GRANT SELECT (event_id,tenant_id,user_id,phone_fingerprint,purpose,code_digest");
  });

  it("uses atomic row locking, constant-time digest comparison and single-use database consumption", () => {
    const sql = mutationSqlText();
    expect(sql).toContain("FOR UPDATE");
    expect(sql).toContain("rinovyx_constant_time_bytea_equal");
    expect(sql).toContain("verification_attempts=verification_attempts+1");
    expect(sql).toContain("delivery_status NOT IN ('accepted','unknown')");
    expect(sql).toContain("verification_attempts+1 >= 5");
    expect(sql).toContain("verified_at=verified_time,consumed_at=verified_time");
  });

  it("keeps migration 153 forward-only", () => {
    expect(() => mutationMigration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});