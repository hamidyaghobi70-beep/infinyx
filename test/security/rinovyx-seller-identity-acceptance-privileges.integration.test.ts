import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  RINOVYX_COMMISSION_POLICY_V10_TERMS_DIGEST,
  RINOVYX_COMMISSION_POLICY_V10_VERSION
} from "../../src/core/rinovyx-commission-terms.js";
import { Pool } from "pg";

const databaseUrl = process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe = describe.skipIf(!databaseUrl);

postgresDescribe("RINOVYX seller identity and contract acceptance PostgreSQL security boundary", () => {
  let admin: Pool;

  beforeAll(async () => {
    if (!databaseUrl) throw new Error("PostgreSQL integration database URL is required.");
    admin = new Pool({ connectionString: databaseUrl, ssl: false, max: 2 });
  }, 30_000);

  afterAll(async () => {
    await admin?.end();
  });

  it("uses non-login, non-superuser, non-creatable BYPASSRLS owners for the two narrow SECURITY DEFINER writers", async () => {
    const result = await admin.query<{
      role_name: string;
      can_login: boolean;
      superuser: boolean;
      bypass_rls: boolean;
      create_db: boolean;
      create_role: boolean;
      replication: boolean;
      owns_identity_writer: boolean;
      owns_terms_writer: boolean;
    }>(
      `SELECT role.rolname AS role_name,
              role.rolcanlogin AS can_login,
              role.rolsuper AS superuser,
              role.rolbypassrls AS bypass_rls,
              role.rolcreatedb AS create_db,
              role.rolcreaterole AS create_role,
              role.rolreplication AS replication,
              role.rolname = pg_get_userbyid(identity_writer.proowner) AS owns_identity_writer,
              role.rolname = pg_get_userbyid(terms_writer.proowner) AS owns_terms_writer
         FROM pg_catalog.pg_roles role
         CROSS JOIN pg_catalog.pg_proc identity_writer
         CROSS JOIN pg_catalog.pg_proc terms_writer
        WHERE role.rolname IN ('infinyx_seller_identity_executor','infinyx_seller_terms_executor')
          AND identity_writer.oid='public.platform_record_seller_identity_verification(uuid,text,uuid,text,text,text)'::regprocedure
          AND terms_writer.oid='public.rinovyx_accept_store_deposit_terms(uuid,text,uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz)'::regprocedure
        ORDER BY role.rolname`
    );
    expect(result.rows).toHaveLength(2);
    for (const row of result.rows) {
      expect(row).toMatchObject({
        can_login: false,
        superuser: false,
        bypass_rls: true,
        create_db: false,
        create_role: false,
        replication: false
      });
    }
    expect(result.rows.find(row => row.role_name === "infinyx_seller_identity_executor"))
      .toMatchObject({ owns_identity_writer: true, owns_terms_writer: false });
    expect(result.rows.find(row => row.role_name === "infinyx_seller_terms_executor"))
      .toMatchObject({ owns_identity_writer: false, owns_terms_writer: true });
  });

  it("keeps direct application writes disabled and exposes only the intended SECURITY DEFINER entry points", async () => {
    const result = await admin.query<{
      app_can_insert_identity: boolean;
      app_can_update_identity: boolean;
      app_can_delete_identity: boolean;
      app_can_insert_acceptance: boolean;
      app_can_execute_identity_writer: boolean;
      app_can_execute_terms_writer: boolean;
      identity_executor_can_insert_reference: boolean;
      identity_executor_can_update: boolean;
      terms_executor_can_insert_acceptance: boolean;
      terms_executor_can_select: boolean;
      app_identity_executor_member: boolean;
      app_terms_executor_member: boolean;
    }>(
      `SELECT
         has_any_column_privilege('infinyx_app','public.rinovyx_seller_identity_verifications','INSERT') AS app_can_insert_identity,
         has_any_column_privilege('infinyx_app','public.rinovyx_seller_identity_verifications','UPDATE') AS app_can_update_identity,
         has_table_privilege('infinyx_app','public.rinovyx_seller_identity_verifications','DELETE') AS app_can_delete_identity,
         has_any_column_privilege('infinyx_app','public.rinovyx_store_deposit_terms_acceptances','INSERT') AS app_can_insert_acceptance,
         has_function_privilege('infinyx_app','public.platform_record_seller_identity_verification(uuid,text,uuid,text,text,text)','EXECUTE') AS app_can_execute_identity_writer,
         has_function_privilege('infinyx_app','public.rinovyx_accept_store_deposit_terms(uuid,text,uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz)','EXECUTE') AS app_can_execute_terms_writer,
         has_column_privilege('infinyx_seller_identity_executor','public.rinovyx_seller_identity_verifications','verification_ref','INSERT') AS identity_executor_can_insert_reference,
         has_table_privilege('infinyx_seller_identity_executor','public.rinovyx_seller_identity_verifications','UPDATE') AS identity_executor_can_update,
         has_column_privilege('infinyx_seller_terms_executor','public.rinovyx_store_deposit_terms_acceptances','acceptance_id','INSERT') AS terms_executor_can_insert_acceptance,
         has_table_privilege('infinyx_seller_terms_executor','public.rinovyx_store_deposit_terms_acceptances','SELECT') AS terms_executor_can_select,
         pg_has_role('infinyx_app','infinyx_seller_identity_executor','MEMBER') AS app_identity_executor_member,
         pg_has_role('infinyx_app','infinyx_seller_terms_executor','MEMBER') AS app_terms_executor_member`
    );
    expect(result.rows[0]).toEqual({
      app_can_insert_identity: false,
      app_can_update_identity: false,
      app_can_delete_identity: false,
      app_can_insert_acceptance: false,
      app_can_execute_identity_writer: true,
      app_can_execute_terms_writer: true,
      identity_executor_can_insert_reference: true,
      identity_executor_can_update: false,
      terms_executor_can_insert_acceptance: true,
      terms_executor_can_select: false,
      app_identity_executor_member: false,
      app_terms_executor_member: false
    });
  });

  it("records seller contract acceptance only with same-tenant identity and fresh consumed OTP evidence", async () => {
    const tenantId = `rinovyx-acceptance-${randomUUID()}`;
    const sellerUserId = randomUUID();
    const reviewerUserId = randomUUID();
    const identityRef = randomUUID();
    const otpEventId = randomUUID();
    const acceptanceId = randomUUID();
    const contractVersion = `test-terms-${randomUUID().replaceAll("-", "")}`;
    const contractSnapshot = "Approved integration fixture seller terms. ".repeat(35);
    const contractSha256 = createHash("sha256").update(contractSnapshot).digest("hex");
    const identityDigest = randomBytes(32).toString("hex");
    const phoneFingerprint = randomBytes(32).toString("hex");
    const fixtureNow = Date.now();
    const createdAt = new Date(fixtureNow - 120_000);
    const verifiedAt = new Date(fixtureNow - 30_000);
    const expiresAt = new Date(fixtureNow + 120_000);
    const identityVerifiedAt = new Date(fixtureNow - 60_000);
    const client = await admin.connect();

    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.tenant_id',$1,true)",[tenantId]);
      await client.query("SELECT set_config('app.user_id',$1,true)",[sellerUserId]);
      await client.query(
        `INSERT INTO public.tenants (id,name,currency_code,currency_minor_unit_exponent)
         VALUES ($1,'Seller acceptance integration fixture','EUR',2)`,
        [tenantId]
      );
      await client.query(
        "INSERT INTO public.users (id) VALUES ($1::uuid),($2::uuid)",
        [sellerUserId,reviewerUserId]
      );
      await client.query(
        `INSERT INTO public.tenant_memberships
           (tenant_id,user_id,internal_user_id,role,status)
         VALUES ($1,$2::text,$3::uuid,'owner','active')`,
        [tenantId,sellerUserId,sellerUserId]
      );
      await client.query(
        `INSERT INTO public.rinovyx_store_commission_policy_acceptances
           (acceptance_id,tenant_id,policy_version,accepted_by_user_id,presented_terms_digest)
         VALUES ($1::uuid,$2,$3,$4::uuid,$5)`,
        [randomUUID(),tenantId,RINOVYX_COMMISSION_POLICY_V10_VERSION,
          sellerUserId,RINOVYX_COMMISSION_POLICY_V10_TERMS_DIGEST]
      );
      await client.query(
        `INSERT INTO public.rinovyx_deposit_contract_versions
           (contract_version,contract_snapshot,contract_sha256,active_from)
         VALUES ($1,$2,$3,clock_timestamp()-interval '1 minute')`,
        [contractVersion,contractSnapshot,contractSha256]
      );
      await client.query(
        `INSERT INTO public.rinovyx_seller_identity_verifications
           (verification_ref,tenant_id,seller_user_id,verified_by_user_id,
            verification_method,evidence_reference_digest,verified_at)
         VALUES ($1,$2,$3::uuid,$4::uuid,'manual_document_review',$5,$6)`,
        [identityRef,tenantId,sellerUserId,reviewerUserId,identityDigest,identityVerifiedAt]
      );
      await client.query(
        `INSERT INTO public.rinovyx_phone_otp_challenges
           (event_id,tenant_id,user_id,phone_fingerprint,purpose,code_digest,
            delivery_status,created_at,verified_at,consumed_at,expires_at)
         VALUES ($1::uuid,$2,$3::uuid,$4,'seller_deposit_terms',$5,
                 'accepted',$6,$7,$7,$8)`,
        [otpEventId,tenantId,sellerUserId,phoneFingerprint,randomBytes(32),createdAt,verifiedAt,expiresAt]
      );

      const accepted = await client.query<{ acceptance_id: string }>(
        `SELECT public.rinovyx_accept_store_deposit_terms(
           $1::uuid,$2,$3::uuid,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13
         )::text AS acceptance_id`,
        [sellerUserId,tenantId,acceptanceId,contractVersion,contractSnapshot,
          contractSha256,RINOVYX_COMMISSION_POLICY_V10_VERSION,
          RINOVYX_COMMISSION_POLICY_V10_TERMS_DIGEST,
          phoneFingerprint,otpEventId,identityRef,identityVerifiedAt,verifiedAt]
      );
      expect(accepted.rows[0]?.acceptance_id).toBe(acceptanceId);

      const persisted = await client.query<{ contract_sha256: string; identity_verification_ref: string; otp_event_id: string }>(
        `SELECT contract_sha256,identity_verification_ref,otp_event_id
           FROM public.rinovyx_store_deposit_terms_acceptances
          WHERE tenant_id=$1 AND acceptance_id=$2::uuid`,
        [tenantId,acceptanceId]
      );
      expect(persisted.rows[0]).toEqual({
        contract_sha256:contractSha256,
        identity_verification_ref:identityRef,
        otp_event_id:otpEventId
      });
      const audit = await client.query<{ event_type: string; resource_type: string; resource_id: string }>(
        `SELECT event_type,resource_type,resource_id
           FROM public.security_audit_events
          WHERE tenant_id=$1 AND resource_type='rinovyx.seller_deposit_terms_acceptance'
            AND resource_id=$2`,
        [tenantId,acceptanceId]
      );
      expect(audit.rows).toEqual([{
        event_type:"privileged.action",
        resource_type:"rinovyx.seller_deposit_terms_acceptance",
        resource_id:acceptanceId
      }]);

      await client.query("SAVEPOINT invalid_otp_replay");
      await expect(client.query(
        `SELECT public.rinovyx_accept_store_deposit_terms(
           $1::uuid,$2,$3::uuid,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13
         )`,
        [sellerUserId,tenantId,randomUUID(),contractVersion,contractSnapshot,
          contractSha256,RINOVYX_COMMISSION_POLICY_V10_VERSION,
          RINOVYX_COMMISSION_POLICY_V10_TERMS_DIGEST,
          "f".repeat(64),otpEventId,identityRef,identityVerifiedAt,verifiedAt]
      )).rejects.toMatchObject({code:"23514"});
      await client.query("ROLLBACK TO SAVEPOINT invalid_otp_replay");

      await client.query("ROLLBACK");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  },30_000);

  it("forces RLS and protects identity evidence from update and delete", async () => {
    const result = await admin.query<{
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
      immutable_trigger: boolean;
      rls_policy: boolean;
    }>(
      `SELECT relation.relrowsecurity,
              relation.relforcerowsecurity,
              EXISTS (
                SELECT 1 FROM pg_catalog.pg_trigger trigger_row
                 WHERE trigger_row.tgrelid=relation.oid
                   AND trigger_row.tgname='rinovyx_seller_identity_verifications_immutable'
                   AND NOT trigger_row.tgisinternal
              ) AS immutable_trigger,
              EXISTS (
                SELECT 1 FROM pg_catalog.pg_policies policy
                 WHERE policy.schemaname='public'
                   AND policy.tablename='rinovyx_seller_identity_verifications'
                   AND policy.policyname='rinovyx_seller_identity_verification_tenant_read'
              ) AS rls_policy
         FROM pg_catalog.pg_class relation
         WHERE relation.oid='public.rinovyx_seller_identity_verifications'::regclass`
    );
    expect(result.rows[0]).toEqual({
      relrowsecurity: true,
      relforcerowsecurity: true,
      immutable_trigger: true,
      rls_policy: true
    });
  });
});
