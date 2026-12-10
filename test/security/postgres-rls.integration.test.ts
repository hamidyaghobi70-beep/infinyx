import { createHmac, randomBytes, randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { createPostgresPool } from "../../src/persistence/postgres-pool.js";
import { assertRinovyxSchemaReady } from "../../src/persistence/rinovyx-schema-readiness.js";
import { createTenantSqlPool } from "../../src/persistence/postgres-pool-adapter.js";
import {
  TenantAuthorizationError,
  withTenantTransaction
} from "../../src/persistence/tenant-transaction.js";
import { createTestPrincipal, createTestPlatformFinancePrincipal } from "./test-principal.js";
import { createSecurityAuditEvent, recordSecurityAuditEvent } from "../../src/security/security-audit.js";
import { PostgresSecurityAuditSink } from "../../src/security/postgres-security-audit-sink.js";
import { runAuthorizedTenantOperation } from "../../src/security/authorized-tenant-operation.js";
import { createTenantRouter } from "../../src/api/tenant-router.js";
import { createRinovyxStoreRouter } from "../../src/api/rinovyx-store-router.js";
import { createRinovyxCustomerRouter } from "../../src/api/rinovyx-customer-router.js";
import { createRinovyxFollowUpRouter } from "../../src/api/rinovyx-follow-up-router.js";
import { createRinovyxOrderRouter } from "../../src/api/rinovyx-order-router.js";
import { createRinovyxDashboardRouter } from "../../src/api/rinovyx-dashboard-router.js";
import { createRinovyxAuthenticatedApiRouter } from "../../src/api/rinovyx-authenticated-router.js";
import { listActiveUserWorkspaces } from "../../src/persistence/workspace-directory.js";
import { getRinovyxSettlementCutoff } from "../../src/core/rinovyx-daily-settlement-policy.js";
import { createPlatformFinanceMfaAssertionIssuer } from "../../src/security/platform-finance-mfa-assertion.js";

const testPlatformFinanceMfaPolicy = {
  requiredAcr: "urn:rinovyx:loa:2",
  requiredAmr: "otp",
  maxAgeSeconds: 300
};
const financeMfaKeyId = "postgres-finance-mfa-" + randomUUID().replaceAll("-", "");
const financeMfaSigningKey = randomBytes(32);
const financeMfaAssertionIssuer = createPlatformFinanceMfaAssertionIssuer({
  keyId: financeMfaKeyId,
  signingKey: financeMfaSigningKey,
  audience: "infinyx-platform-finance-db",
  mfaPolicy: testPlatformFinanceMfaPolicy
});
const databaseUrl = process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe = describe.skipIf(!databaseUrl);

postgresDescribe("PostgreSQL tenant RLS integration", () => {
  let adminPool: Pool;
  let appPool: Pool;
  let financePool: Pool;
  let roleName: string;
  let financeRoleName: string;
  let tenantA: string;
  let tenantB: string;
  let tenantC: string;
  let tenantD: string;
  let userId: string;
  let directoryUserId: string;
  let adminUserId: string;
  let targetUserId: string;
  let targetMembershipId: string;

  beforeAll(async () => {
    adminPool = new Pool({ connectionString: databaseUrl, ssl: false });
    await adminPool.query(
      "INSERT INTO platform_finance_mfa_signing_keys (key_id, secret_key) VALUES ($1, $2)",
      [financeMfaKeyId, financeMfaSigningKey]
    );
    roleName = `infinyx_test_${randomUUID().replaceAll("-", "")}`;
    const password = randomBytes(32).toString("hex");
    tenantA = `tenant-a-${randomUUID()}`;
    tenantB = `tenant-b-${randomUUID()}`;
    tenantC = `tenant-c-${randomUUID()}`;
    tenantD = `tenant-d-${randomUUID()}`;
    userId = randomUUID();
    directoryUserId = randomUUID();
    adminUserId = randomUUID();
    targetUserId = randomUUID();

    await adminPool.query(
      `CREATE ROLE ${roleName} LOGIN PASSWORD '${password}' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`
    );
    await adminPool.query("GRANT USAGE ON SCHEMA public TO " + roleName);
    await adminPool.query(
      "GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE tenants, tenant_memberships, tenant_invitations, products, customers, customer_follow_ups, orders, order_items TO " + roleName
    );
    await adminPool.query("GRANT SELECT, INSERT ON TABLE security_audit_events TO " + roleName);
    await adminPool.query("GRANT SELECT, INSERT, UPDATE ON TABLE rinovyx_daily_settlement_statements TO " + roleName);
    await adminPool.query("GRANT SELECT, INSERT, UPDATE ON TABLE rinovyx_settlement_payment_submissions TO " + roleName);
    await adminPool.query("GRANT SELECT, INSERT, UPDATE ON TABLE rinovyx_merchant_service_suspensions TO " + roleName);
    await adminPool.query("GRANT INSERT ON TABLE rinovyx_financial_ledger TO " + roleName);
    await adminPool.query("GRANT SELECT, INSERT, UPDATE ON TABLE marketing_campaigns TO " + roleName);
    await adminPool.query("GRANT SELECT, INSERT ON TABLE rinovyx_daily_settlement_items TO " + roleName);
    await adminPool.query("GRANT SELECT, INSERT, UPDATE ON TABLE rinovyx_commission_assessments TO " + roleName);
    await adminPool.query("GRANT SELECT, INSERT, UPDATE ON TABLE rinovyx_commission_disputes TO " + roleName);
    await adminPool.query("GRANT SELECT, INSERT, UPDATE ON TABLE rinovyx_commission_adjustments TO " + roleName);
    await adminPool.query("GRANT SELECT, INSERT ON TABLE rinovyx_store_commission_rate_rules TO " + roleName);
    await adminPool.query("GRANT SELECT, INSERT ON TABLE rinovyx_daily_settlement_adjustment_allocations TO " + roleName);
    await adminPool.query("GRANT SELECT, INSERT, UPDATE ON TABLE marketing_campaigns TO " + roleName);
    // Deliberately grant mutation rights in this isolated test role so database
    // triggers, not merely missing SQL privileges, prove audit immutability.
    await adminPool.query(
      "GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE tenant_membership_audit_events, tenant_invitation_audit_events TO " + roleName
    );
    await adminPool.query(
      "INSERT INTO tenants (id, name, currency_code, currency_minor_unit_exponent) VALUES ($1, $2, $5, $6), ($3, $4, $5, $6)",
      [tenantA, "Tenant A", tenantB, "Tenant B", "USD", 2]
    );
    await adminPool.query(
      "INSERT INTO tenants (id, name, currency_code, currency_minor_unit_exponent) VALUES ($1, $2, 'USD', 2), ($3, $4, 'USD', 2)",
      [tenantC, "Directory Store C", tenantD, "Directory Store D"]
    );
    await adminPool.query("INSERT INTO users (id) VALUES ($1), ($2), ($3), ($4)", [userId, adminUserId, targetUserId, directoryUserId]);
    await adminPool.query(
      `INSERT INTO tenant_memberships (tenant_id, user_id, internal_user_id, role)
       VALUES ($1, $2::text, $2::uuid, 'viewer'),
              ($1, $3::text, $3::uuid, 'owner'),
              ($1, $4::text, $4::uuid, 'viewer')`,
      [tenantA, userId, adminUserId, targetUserId]
    );
    const targetMembership = await adminPool.query<{ membership_id: string }>(
      `SELECT membership_id::text AS membership_id
         FROM tenant_memberships
        WHERE tenant_id = $1 AND user_id = $2`,
      [tenantA, targetUserId]
    );
    targetMembershipId = targetMembership.rows[0]!.membership_id;
    // Isolated directory fixtures do not alter tenantA/tenantB membership
    // assumptions used by the existing authorization integration cases.
    await adminPool.query(
      `INSERT INTO tenant_memberships (tenant_id, user_id, internal_user_id, role)
       VALUES ($1, $2::text, $3::uuid, 'viewer'),
              ($4, $2::text, $3::uuid, 'viewer')`,
      [tenantC, directoryUserId, directoryUserId, tenantD]
    );
    await adminPool.query(
      `INSERT INTO tenant_memberships
         (tenant_id, user_id, internal_user_id, role, generation, status)
       VALUES ($1, $2::text, $3::uuid, 'viewer', 1, 'active'),
              ($4, $2::text, $3::uuid, 'viewer', 1, 'suspended'),
              ($4, $2::text, $3::uuid, 'viewer', 2, 'removed')`,
      [tenantC, targetUserId, targetUserId, tenantD]
    );
    const tenantBEvent = createSecurityAuditEvent({
      type: "authorization.denied",
      outcome: "denied",
      correlationId: randomUUID(),
      actorUserId: userId,
      tenantId: tenantB,
      reasonCode: "permission_missing"
    });
    await adminPool.query(
      "INSERT INTO security_audit_events (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id, reason_code, occurred_at) VALUES ($1::uuid, $2, $3, $4::uuid, $5::uuid, $6, $7, $8)",
      [tenantBEvent.eventId, tenantBEvent.type, tenantBEvent.outcome, tenantBEvent.correlationId, tenantBEvent.actorUserId, tenantBEvent.tenantId, tenantBEvent.reasonCode, tenantBEvent.occurredAt]
    );

    await adminPool.query("GRANT infinyx_app TO " + roleName);
    const appUrl = new URL(databaseUrl!);
    appUrl.username = roleName;
    appUrl.password = password;
    appPool = createPostgresPool({
      DATABASE_URL: appUrl.toString(),
      DATABASE_SSL: "disable",
      NODE_ENV: "test"
    });
    await expect(appPool.query("SELECT user_id FROM platform_staff_accounts"))
      .rejects.toThrow(/permission denied/i);

    financeRoleName = "infinyx_finance_test_" + randomUUID().replaceAll("-", "");
    const financePassword = randomBytes(32).toString("hex");
    await adminPool.query("CREATE ROLE " + financeRoleName + " LOGIN PASSWORD '" + financePassword + "' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION");
    await adminPool.query("GRANT infinyx_platform_finance_api TO " + financeRoleName);
    const financeUrl = new URL(databaseUrl!);
    financeUrl.username = financeRoleName;
    financeUrl.password = financePassword;
    financePool = createPostgresPool({ DATABASE_URL: financeUrl.toString(), DATABASE_SSL: "disable", NODE_ENV: "test" });
  }, 30_000);

  afterAll(async () => {
    await appPool?.end();
    await financePool?.end();
    if (adminPool) {
      // Tenant and governance fixtures are intentionally retained in the
      // disposable CI database; database triggers enforce append-only history.
      if (roleName) {
        await adminPool.query("REVOKE infinyx_app FROM " + roleName);
        await adminPool.query("DROP OWNED BY " + roleName);
        await adminPool.query("DROP ROLE " + roleName);
      }
      if (financeRoleName) {
        await adminPool.query("REVOKE infinyx_platform_finance_api FROM " + financeRoleName);
        await adminPool.query("DROP OWNED BY " + financeRoleName);
        await adminPool.query("DROP ROLE " + financeRoleName);
      }
      await adminPool.end();
    }
  });

  const seedFinanceSession = async (
    userId: string,
    issuer: string,
    subject: string,
    sessionBindingDigest: string
  ): Promise<void> => {
    const idleExpiresAt = new Date(Date.now() + 30 * 60 * 1000);
    const absoluteExpiresAt = new Date(Date.now() + 60 * 60 * 1000);
    await adminPool.query(
      "INSERT INTO user_external_identities (user_id, issuer, subject) VALUES ($1::uuid, $2, $3)",
      [userId, issuer, subject]
    );
    const lifecycle = await adminPool.query<{
      version: number;
      session_security_generation: number;
    }>(
      `SELECT lifecycle.version, users.session_security_generation
         FROM user_external_identities AS identity
         JOIN user_external_identity_lifecycle AS lifecycle
           ON lifecycle.identity_id = identity.identity_id
         JOIN users ON users.id = identity.user_id
        WHERE identity.user_id = $1::uuid
          AND identity.issuer = $2
          AND identity.subject = $3`,
      [userId, issuer, subject]
    );
    const lifecycleRow = lifecycle.rows[0];
    if (!lifecycleRow) throw new Error("Finance MFA test identity lifecycle was not created.");
    await adminPool.query(
      `INSERT INTO web_sessions
         (session_id_hash, user_id, issuer, subject, csrf_token_hash,
          encrypted_token_bundle, idle_expires_at, absolute_expires_at,
          identity_lifecycle_version, user_session_security_generation)
       VALUES ($1::bytea, $2::uuid, $3, $4, $5::bytea, $6::bytea, $7, $8, $9, $10)`,
      [
        Buffer.from(sessionBindingDigest, "hex"),
        userId,
        issuer,
        subject,
        randomBytes(32),
        randomBytes(32),
        idleExpiresAt,
        absoluteExpiresAt,
        lifecycleRow.version,
        lifecycleRow.session_security_generation
      ]
    );
  };

  const readFinancePermission = async (userId: string, permission: string): Promise<string | undefined> => {
    const client = await financePool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
      const result = await client.query<{ decision: string }>(
        "SELECT public.platform_check_permission($1::uuid, $2) AS decision",
        [userId, permission]
      );
      await client.query("ROLLBACK");
      return result.rows[0]?.decision;
    } finally {
      client.release();
    }
  };

  const createIsolatedTenant = async (name: string): Promise<string> => {
    const id = `rinovyx-test-${randomUUID()}`;
    await adminPool.query(
      "INSERT INTO tenants (id, name, currency_code, currency_minor_unit_exponent) VALUES ($1, $2, 'USD', 2)",
      [id, name]
    );
    await adminPool.query(
      `INSERT INTO tenant_memberships (tenant_id, user_id, internal_user_id, role)
       VALUES ($1, $2::text, $2::uuid, 'owner')`,
      [id, adminUserId]
    );
    return id;
  };

  it("confirms all required private-pilot tables exist after migrations", async () => {
    await expect(assertRinovyxSchemaReady(adminPool)).resolves.toBeUndefined();
  });

  it("keeps buyer checkout PII inaccessible to the tenant application role", async () => {
    const privileges = await adminPool.query<{
      checkout_select: boolean;
      checkout_insert: boolean;
      checkout_update: boolean;
      checkout_delete: boolean;
      receipt_select: boolean;
      receipt_insert: boolean;
      receipt_update: boolean;
      receipt_delete: boolean;
      review_select: boolean;
      review_insert: boolean;
      review_update: boolean;
      review_delete: boolean;
    }>(`
      SELECT
        has_table_privilege('infinyx_app', 'public.rinovyx_buyer_checkouts', 'SELECT') AS checkout_select,
        has_table_privilege('infinyx_app', 'public.rinovyx_buyer_checkouts', 'INSERT') AS checkout_insert,
        has_table_privilege('infinyx_app', 'public.rinovyx_buyer_checkouts', 'UPDATE') AS checkout_update,
        has_table_privilege('infinyx_app', 'public.rinovyx_buyer_checkouts', 'DELETE') AS checkout_delete,
        has_table_privilege('infinyx_app', 'public.rinovyx_buyer_payment_receipts', 'SELECT') AS receipt_select,
        has_table_privilege('infinyx_app', 'public.rinovyx_buyer_payment_receipts', 'INSERT') AS receipt_insert,
        has_table_privilege('infinyx_app', 'public.rinovyx_buyer_payment_receipts', 'UPDATE') AS receipt_update,
        has_table_privilege('infinyx_app', 'public.rinovyx_buyer_payment_receipts', 'DELETE') AS receipt_delete,
        has_table_privilege('infinyx_app', 'public.rinovyx_buyer_payment_review_events', 'SELECT') AS review_select,
        has_table_privilege('infinyx_app', 'public.rinovyx_buyer_payment_review_events', 'INSERT') AS review_insert,
        has_table_privilege('infinyx_app', 'public.rinovyx_buyer_payment_review_events', 'UPDATE') AS review_update,
        has_table_privilege('infinyx_app', 'public.rinovyx_buyer_payment_review_events', 'DELETE') AS review_delete
    `);
    expect(privileges.rows[0]).toEqual({
      checkout_select: false,
      checkout_insert: false,
      checkout_update: false,
      checkout_delete: false,
      receipt_select: false,
      receipt_insert: false,
      receipt_update: false,
      receipt_delete: false,
      review_select: false,
      review_insert: false,
      review_update: false,
      review_delete: false
    });
  });

  it("provides the partial unique index required for idempotent clean receipt recording", async () => {
    const index = await adminPool.query<{ indexdef: string }>(
      `SELECT indexdef FROM pg_indexes
        WHERE schemaname = 'public'
          AND indexname = 'rinovyx_buyer_receipt_checkout_digest_unique'`
    );
    expect(index.rows).toHaveLength(1);
    const definition = index.rows[0]!.indexdef;
    expect(definition).toContain("CREATE UNIQUE INDEX");
    expect(definition).toContain("rinovyx_buyer_payment_receipts");
    expect(definition).toContain("(tenant_id, checkout_id, sha256)");
    expect(definition).toContain("upload_state");
    expect(definition).toContain("clean");
  });

  it("enforces append-only commission rate history at the PostgreSQL layer", async () => {
    const rateRuleId = randomUUID();
    const rateTenant = `rate-rule-${randomUUID()}`;
    await adminPool.query(
      "INSERT INTO tenants (id, name, currency_code, currency_minor_unit_exponent) VALUES ($1, $2, 'USD', 2)",
      [rateTenant, "Commission Rate History Tenant"]
    );
    await adminPool.query(
      `INSERT INTO rinovyx_store_commission_rate_rules
         (rate_rule_id, tenant_id, version, rate_bps, reason)
       VALUES ($1::uuid, $2, 1, 500, 'initial approved rate')`,
      [rateRuleId, rateTenant]
    );

    await expect(adminPool.query(
      `UPDATE rinovyx_store_commission_rate_rules
          SET rate_bps = 900 WHERE rate_rule_id = $1::uuid`,
      [rateRuleId]
    )).rejects.toThrow(/commission rate rules are immutable/i);
    await expect(adminPool.query(
      `DELETE FROM rinovyx_store_commission_rate_rules WHERE rate_rule_id = $1::uuid`,
      [rateRuleId]
    )).rejects.toThrow(/commission rate rules are immutable/i);

    const persisted = await adminPool.query<{ rate_bps: number; version: number }>(
      `SELECT rate_bps, version FROM rinovyx_store_commission_rate_rules
        WHERE rate_rule_id = $1::uuid`,
      [rateRuleId]
    );
    expect(persisted.rows).toEqual([{ rate_bps: 500, version: 1 }]);
  });

  it("commits a denied authorization audit event before rejecting protected work", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "user-subject",
      userId
    });
    const correlationId = randomUUID();
    let protectedWorkCalled = false;
    const sink = new PostgresSecurityAuditSink(appPool);

    await expect(runAuthorizedTenantOperation({
      pool: createTenantSqlPool(appPool),
      principal,
      tenantId: tenantA,
      resourceTenantId: tenantA,
      permission: "order.cancel",
      audit: { sink, correlationId },
      execute: async () => {
        protectedWorkCalled = true;
        return "must-not-run";
      }
    })).rejects.toBeInstanceOf(TenantAuthorizationError);

    expect(protectedWorkCalled).toBe(false);
    const persisted = await adminPool.query(
      `SELECT event_type, outcome, actor_user_id::text AS actor_user_id,
              tenant_id, reason_code
         FROM security_audit_events
        WHERE correlation_id = $1::uuid`,
      [correlationId]
    );
    expect(persisted.rows).toEqual([{
      event_type: "authorization.denied",
      outcome: "denied",
      actor_user_id: userId,
      tenant_id: tenantA,
      reason_code: "permission_missing"
    }]);
  });

  it("persists membership-bootstrap denial as a global audit event after tenant rollback", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "user-without-membership",
      userId
    });
    const correlationId = randomUUID();
    let protectedWorkCalled = false;
    const sink = new PostgresSecurityAuditSink(appPool);

    await expect(runAuthorizedTenantOperation({
      pool: createTenantSqlPool(appPool),
      principal,
      tenantId: tenantB,
      resourceTenantId: tenantB,
      permission: "order.create",
      audit: { sink, correlationId },
      execute: async () => {
        protectedWorkCalled = true;
        return "must-not-run";
      }
    })).rejects.toBeInstanceOf(TenantAuthorizationError);

    expect(protectedWorkCalled).toBe(false);
    const persisted = await adminPool.query(
      `SELECT event_type, outcome, actor_user_id::text AS actor_user_id,
              tenant_id, resource_type, reason_code
         FROM security_audit_events
        WHERE correlation_id = $1::uuid`,
      [correlationId]
    );
    expect(persisted.rows).toEqual([{
      event_type: "tenant.access.denied",
      outcome: "denied",
      actor_user_id: userId,
      tenant_id: null,
      resource_type: "tenant.membership",
      reason_code: "inactive_membership"
    }]);
  });

  it("rejects mutation of tenant membership and invitation audit history at the database layer", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "user-subject",
      userId
    });
    const membershipCorrelation = randomUUID();
    const invitationCorrelation = randomUUID();

    const membershipEvent = await adminPool.query<{ event_id: string }>(
      `INSERT INTO tenant_membership_audit_events
         (tenant_id, actor_user_id, target_user_id, requested_status,
          previous_status, outcome, reason_code, correlation_id)
       VALUES ($1, $2, $3, 'suspended', 'active', 'denied', 'test_denial', $4::uuid)
       RETURNING event_id::text AS event_id`,
      [tenantA, userId, userId, membershipCorrelation]
    );
    const invitationEvent = await adminPool.query<{ event_id: string }>(
      `INSERT INTO tenant_invitation_audit_events
         (tenant_id, actor_user_id, action, outcome, reason_code, correlation_id)
       VALUES ($1, $2, 'acceptance_denied', 'denied', 'test_denial', $3::uuid)
       RETURNING event_id::text AS event_id`,
      [tenantA, userId, invitationCorrelation]
    );
    const invitation = await adminPool.query<{ invitation_id: string }>(
      `INSERT INTO tenant_invitations
         (tenant_id, identity_type, identity_fingerprint, identity_key_version,
          token_hash, token_key_version, role, invited_by)
       VALUES ($1, 'email', $2, 1, $3, 1, 'viewer', $4)
       RETURNING invitation_id::text AS invitation_id`,
      [tenantA, randomBytes(32), randomBytes(32), userId]
    );

    const pool = createTenantSqlPool(appPool);
    await expect(withTenantTransaction(pool, principal, tenantA, transaction =>
      transaction.query(
        "UPDATE tenant_membership_audit_events SET reason_code = 'tampered' WHERE event_id = $1::uuid",
        [membershipEvent.rows[0]!.event_id]
      )
    )).rejects.toThrow("Tenant persistence operation failed.");

    await expect(withTenantTransaction(pool, principal, tenantA, transaction =>
      transaction.query(
        "DELETE FROM tenant_membership_audit_events WHERE event_id = $1::uuid",
        [membershipEvent.rows[0]!.event_id]
      )
    )).rejects.toThrow("Tenant persistence operation failed.");

    await expect(withTenantTransaction(pool, principal, tenantA, transaction =>
      transaction.query(
        "UPDATE tenant_invitation_audit_events SET reason_code = 'tampered' WHERE event_id = $1::uuid",
        [invitationEvent.rows[0]!.event_id]
      )
    )).rejects.toThrow("Tenant persistence operation failed.");

    await expect(withTenantTransaction(pool, principal, tenantA, transaction =>
      transaction.query(
        "DELETE FROM tenant_invitation_audit_events WHERE event_id = $1::uuid",
        [invitationEvent.rows[0]!.event_id]
      )
    )).rejects.toThrow("Tenant persistence operation failed.");

    await expect(withTenantTransaction(pool, principal, tenantA, transaction =>
      transaction.query(
        "DELETE FROM tenant_memberships WHERE tenant_id = $1 AND user_id = $2",
        [tenantA, userId]
      )
    )).rejects.toThrow("Tenant persistence operation failed.");

    await expect(withTenantTransaction(pool, principal, tenantA, transaction =>
      transaction.query(
        "DELETE FROM tenant_invitations WHERE invitation_id = $1::uuid",
        [invitation.rows[0]!.invitation_id]
      )
    )).rejects.toThrow("Tenant persistence operation failed.");

    const persisted = await adminPool.query(
      `SELECT
         (SELECT count(*) FROM tenant_membership_audit_events WHERE event_id = $1::uuid) AS membership_count,
         (SELECT count(*) FROM tenant_invitation_audit_events WHERE event_id = $2::uuid) AS invitation_count,
         (SELECT count(*) FROM tenant_memberships WHERE tenant_id = $3 AND user_id = $4) AS membership_row_count,
         (SELECT count(*) FROM tenant_invitations WHERE invitation_id = $5::uuid) AS invitation_row_count`,
      [membershipEvent.rows[0]!.event_id, invitationEvent.rows[0]!.event_id, tenantA, userId, invitation.rows[0]!.invitation_id]
    );
    expect(persisted.rows[0]).toMatchObject({
      membership_count: "1",
      invitation_count: "1",
      membership_row_count: "1",
      invitation_row_count: "1"
    });
  });

  it("enforces active membership, non-owner RLS and cross-tenant read/write isolation", async () => {
    const role = await adminPool.query(
      "SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = $1",
      [roleName]
    );
    expect(role.rows[0]).toMatchObject({ rolsuper: false, rolbypassrls: false });

    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "user-subject",
      userId
    });

    await withTenantTransaction(
      createTenantSqlPool(appPool),
      principal,
      tenantA,
      async (transaction) => {
        const auditSink = new PostgresSecurityAuditSink(appPool);
        const tenantEvent = await recordSecurityAuditEvent(auditSink, {
          type: "authorization.denied",
          outcome: "denied",
          correlationId: randomUUID(),
          actorUserId: userId,
          tenantId: tenantA,
          resourceType: "invoice",
          resourceId: "invoice-1",
          reasonCode: "permission_missing"
        }, transaction);
        const auditRows = await transaction.query<{ tenant_id: string; event_id: string }>(
          "SELECT tenant_id, event_id::text AS event_id FROM security_audit_events WHERE resource_type = $1 ORDER BY tenant_id",
          ["invoice"]
        );
        expect(auditRows).toEqual([{ tenant_id: tenantA, event_id: tenantEvent.eventId }]);
        await expect(recordSecurityAuditEvent(auditSink, {
          type: "authorization.denied",
          outcome: "denied",
          correlationId: randomUUID(),
          actorUserId: userId,
          tenantId: tenantB,
          reasonCode: "permission_missing"
        }, transaction)).rejects.toThrow("Security audit persistence failed.");
        const visible = await transaction.query<{ id: string }>(
          "SELECT id FROM tenants ORDER BY id"
        );
        expect(visible.map((row) => row.id)).toEqual([tenantA]);

        const crossTenantRead = await transaction.query<{ id: string }>(
          "SELECT id FROM tenants WHERE id = $1",
          [tenantB]
        );
        expect(crossTenantRead).toEqual([]);

        const crossTenantWrite = await transaction.query<{ id: string }>(
          "UPDATE tenants SET name = $1 WHERE id = $2 RETURNING id",
          ["tampered", tenantB]
        );
        expect(crossTenantWrite).toEqual([]);

        const ownTenantWrite = await transaction.query<{ id: string }>(
          "UPDATE tenants SET name = $1 WHERE id = $2 RETURNING id",
          ["Tenant A Updated", tenantA]
        );
        expect(ownTenantWrite.map((row) => row.id)).toEqual([tenantA]);
      }
    );

    await expect(
      withTenantTransaction(createTenantSqlPool(appPool), principal, tenantB, async () => "unexpected")
    ).rejects.toBeInstanceOf(TenantAuthorizationError);

    const outsideTransaction = await appPool.query("SELECT id FROM tenants");
    expect(outsideTransaction.rows).toEqual([]);
  });
  it("serves a tenant profile only to an active member with tenant.read permission", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "tenant-profile-reader",
      userId
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(createTenantRouter(appPool));

    const ownTenant = await request(app)
      .get("/tenant/profile")
      .query({ tenantId: tenantA });
    expect(ownTenant.status).toBe(200);
    expect(ownTenant.body).toEqual({ tenant: { id: tenantA, name: "Tenant A Updated" } });

    // A tenant selector is not proof of membership; another tenant remains
    // undisclosed and the denial is durably audited outside the request body.
    const otherTenant = await request(app)
      .get("/tenant/profile")
      .query({ tenantId: tenantB });
    expect(otherTenant.status).toBe(404);
    expect(otherTenant.body).toEqual({ error: "tenant_not_found" });
  });

  it("lists tenant members and audits a permitted membership suspension", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "tenant-owner",
      userId: adminUserId
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createTenantRouter(appPool));

    const listed = await request(app)
      .get("/tenant/members")
      .query({ tenantId: tenantA });
    expect(listed.status).toBe(200);
    expect(listed.body.members).toEqual(expect.arrayContaining([
      expect.objectContaining({ membershipId: targetMembershipId, userId: targetUserId, role: "viewer", status: "active" })
    ]));

    const suspended = await request(app)
      .patch(`/tenant/members/${targetMembershipId}/status`)
      .query({ tenantId: tenantA })
      .send({ status: "suspended" });
    expect(suspended.status).toBe(200);
    expect(suspended.body).toEqual({ status: "updated" });

    const persisted = await adminPool.query(
      `SELECT membership.status, membership.version,
              audit.outcome, audit.reason_code, audit.requested_status
         FROM tenant_memberships AS membership
         JOIN tenant_membership_audit_events AS audit
           ON audit.tenant_id = membership.tenant_id
          AND audit.target_membership_id = membership.membership_id
        WHERE membership.tenant_id = $1
          AND membership.membership_id = $2::uuid
          AND audit.requested_status = 'suspended'`,
      [tenantA, targetMembershipId]
    );
    expect(persisted.rows).toEqual([{
      status: "suspended",
      version: "2",
      outcome: "succeeded",
      reason_code: "membership_lifecycle_updated",
      requested_status: "suspended"
    }]);
  });

  it("enforces Product tenant isolation, case-insensitive SKU uniqueness, currency immutability and price ceiling", async () => {
    const principal = await createTestPrincipal({ issuer: "https://issuer.infinyx.test", audience: "infinyx-test", subject: "product-member", userId });
    const pool = createTenantSqlPool(appPool);
    const productId = randomUUID();
    await withTenantTransaction(pool, principal, tenantA, async (transaction) => {
      await transaction.query("INSERT INTO products (product_id, tenant_id, name, sku, price_minor_units) VALUES ($1::uuid, $2, $3, $4, $5)", [productId, tenantA, "Handmade item", "ABC-12", 1250]);
      const own = await transaction.query<{ product_id: string }>("SELECT product_id::text AS product_id FROM products");
      expect(own).toEqual([{ product_id: productId }]);
      const other = await transaction.query<{ product_id: string }>("SELECT product_id::text AS product_id FROM products WHERE tenant_id = $1", [tenantB]);
      expect(other).toEqual([]);
    });
    await expect(withTenantTransaction(pool, principal, tenantA, transaction => transaction.query("INSERT INTO products (product_id, tenant_id, name, sku, price_minor_units) VALUES ($1::uuid, $2, $3, $4, $5)", [randomUUID(), tenantA, "Duplicate SKU", "abc-12", 500]))).rejects.toThrow("Tenant persistence operation failed.");
    await expect(withTenantTransaction(pool, principal, tenantA, transaction => transaction.query("INSERT INTO products (product_id, tenant_id, name, price_minor_units) VALUES ($1::uuid, $2, $3, $4)", [randomUUID(), tenantB, "Cross tenant attempt", 500]))).rejects.toThrow();
    await withTenantTransaction(pool, principal, tenantA, transaction => transaction.query("INSERT INTO products (product_id, tenant_id, name, price_minor_units) VALUES ($1::uuid, $2, $3, $4)", [randomUUID(), tenantA, "Maximum price", "99999999999999999"]));
    await expect(withTenantTransaction(pool, principal, tenantA, transaction => transaction.query("INSERT INTO products (product_id, tenant_id, name, price_minor_units) VALUES ($1::uuid, $2, $3, $4)", [randomUUID(), tenantA, "Over maximum", "100000000000000000"]))).rejects.toThrow();
    await expect(adminPool.query("UPDATE tenants SET currency_code = $1, currency_minor_unit_exponent = $2 WHERE id = $3", ["EUR", 2, tenantA])).rejects.toThrow();
    const persisted = await adminPool.query<{ currency_code: string; product_count: string }>("SELECT tenants.currency_code, (SELECT count(*)::text FROM products WHERE tenant_id = tenants.id) AS product_count FROM tenants WHERE tenants.id = $1", [tenantA]);
    expect(persisted.rows).toEqual([{ currency_code: "USD", product_count: "2" }]);
  });

  it("serves and mutates Store profile and Products through authorized tenant routes", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-store-owner",
      userId: adminUserId
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createRinovyxStoreRouter(appPool));

    const profile = await request(app)
      .get("/store/profile")
      .query({ tenantId: tenantA });
    expect(profile.status).toBe(200);
    expect(profile.body.store).toMatchObject({
      id: tenantA,
      name: "Tenant A Updated",
      currencyCode: "USD",
      currencyMinorUnitExponent: 2
    });

    const profileUpdate = await request(app)
      .patch("/store/profile")
      .query({ tenantId: tenantA })
      .send({
        businessDescription: "Independent online shop",
        publicBusinessEmail: "shop@example.test",
        timezone: "Europe/London"
      });
    expect(profileUpdate.status).toBe(200);
    expect(profileUpdate.body).toEqual({ status: "updated" });

    const created = await request(app)
      .post("/store/products")
      .query({ tenantId: tenantA })
      .send({ name: "Handmade item", sku: "STORE-001", price: "12.34" });
    expect(created.status).toBe(201);
    expect(created.body.productId).toMatch(/^[0-9a-f-]{36}$/iu);

    const listed = await request(app)
      .get("/store/products")
      .query({ tenantId: tenantA });
    expect(listed.status).toBe(200);
    expect(listed.body.products).toEqual(expect.arrayContaining([expect.objectContaining({ productId: created.body.productId })]));
    expect(listed.body.products[0]).toMatchObject({
      productId: created.body.productId,
      name: "Handmade item",
      sku: "STORE-001",
      price: "12.34",
      currencyCode: "USD"
    });

    const updated = await request(app)
      .patch(`/store/products/${created.body.productId}`)
      .query({ tenantId: tenantA })
      .send({ description: "Updated description", price: "12.35" });
    expect(updated.status).toBe(200);
    expect(updated.body).toEqual({ status: "updated" });

    const archived = await request(app)
      .patch(`/store/products/${created.body.productId}/archive`)
      .query({ tenantId: tenantA })
      .send({ archived: true });
    expect(archived.status).toBe(200);
    expect(archived.body).toEqual({ status: "archived" });

    const activeOnly = await request(app)
      .get("/store/products")
      .query({ tenantId: tenantA });
    expect(activeOnly.body.products).not.toEqual(expect.arrayContaining([expect.objectContaining({ productId: created.body.productId })]));

    const includingArchived = await request(app)
      .get("/store/products")
      .query({ tenantId: tenantA, includeArchived: "true" });
    const archivedProduct = includingArchived.body.products.find((product: { productId: string }) => product.productId === created.body.productId);
    expect(archivedProduct).toMatchObject({ price: "12.35", archivedAt: expect.any(String) });

    const restored = await request(app)
      .patch(`/store/products/${created.body.productId}/archive`)
      .query({ tenantId: tenantA })
      .send({ archived: false });
    expect(restored.status).toBe(200);
    expect(restored.body).toEqual({ status: "restored" });

    const finalList = await request(app)
      .get("/store/products")
      .query({ tenantId: tenantA });
    expect(finalList.body.products).toEqual(expect.arrayContaining([expect.objectContaining({ productId: created.body.productId })]));

    const audit = await adminPool.query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM security_audit_events
        WHERE tenant_id = $1 AND event_type = 'privileged.action'
          AND resource_type IN ('tenant.settings', 'product')`,
      [tenantA]
    );
    expect(Number(audit.rows[0]?.count ?? "0")).toBeGreaterThanOrEqual(4);
    await adminPool.query("DELETE FROM products WHERE tenant_id = $1 AND product_id = $2::uuid", [tenantA, created.body.productId]);
  });


  it("serves manual Leads and Customers with tenant RLS, explicit conversion and privacy-minimized audit", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-customer-owner",
      userId: adminUserId
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createRinovyxCustomerRouter(appPool));

    const created = await request(app)
      .post("/store/customers")
      .query({ tenantId: tenantA })
      .send({
        recordType: "lead",
        name: "Sample prospect",
        email: "prospect@example.test",
        phone: "+441234567890",
        source: "instagram",
        notes: "Asked for product details"
      });
    expect(created.status).toBe(201);
    const customerId = created.body.customerId as string;
    expect(customerId).toMatch(/^[0-9a-f-]{36}$/iu);

    const listed = await request(app).get("/store/customers").query({ tenantId: tenantA });
    expect(listed.status).toBe(200);
    expect(listed.body.customers).toEqual(expect.arrayContaining([
      expect.objectContaining({
        customerId, recordType: "lead", source: "instagram",
        email: "prospect@example.test", name: "Sample prospect"
      })
    ]));

    const otherTenant = await request(app).get("/store/customers").query({ tenantId: tenantB });
    expect(otherTenant.status).toBe(404);
    expect(otherTenant.body).toEqual({ error: "tenant_not_found" });

    const converted = await request(app)
      .post(`/store/customers/${customerId}/convert`)
      .query({ tenantId: tenantA }).send({});
    expect(converted.status).toBe(200);
    expect(converted.body).toEqual({ status: "converted", recordType: "customer" });

    const updated = await request(app)
      .patch(`/store/customers/${customerId}`)
      .query({ tenantId: tenantA })
      .send({ notes: "Follow up next week", source: "referral" });
    expect(updated.status).toBe(200);

    const archived = await request(app)
      .patch(`/store/customers/${customerId}/archive`)
      .query({ tenantId: tenantA }).send({ archived: true });
    expect(archived.status).toBe(200);
    const active = await request(app).get("/store/customers").query({ tenantId: tenantA });
    expect(active.body.customers).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ customerId })
    ]));
    const restored = await request(app)
      .patch(`/store/customers/${customerId}/archive`)
      .query({ tenantId: tenantA }).send({ archived: false });
    expect(restored.status).toBe(200);

    const followUpApp = express();
    followUpApp.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    followUpApp.use(express.json());
    followUpApp.use(createRinovyxFollowUpRouter(appPool));
    const dueAt = "2026-12-07T10:30:00.000Z";
    const followUpCreated = await request(followUpApp)
      .post("/store/follow-ups").query({ tenantId: tenantA })
      .send({ customerId, title: "Follow up about the catalogue", dueAt, notes: "Customer asked for details" });
    expect(followUpCreated.status).toBe(201);
    expect(followUpCreated.body.followUpId).toMatch(/^[0-9a-f-]{36}$/iu);
    const followUps = await request(followUpApp).get("/store/follow-ups")
      .query({ tenantId: tenantA, status: "open", customerId });
    expect(followUps.status).toBe(200);
    expect(followUps.body.followUps).toEqual([
      expect.objectContaining({ customerId, title: "Follow up about the catalogue", status: "open" })
    ]);
    const crossTenantFollowUps = await request(followUpApp).get("/store/follow-ups")
      .query({ tenantId: tenantB });
    expect(crossTenantFollowUps.status).toBe(404);
    const followUpAudit = await adminPool.query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM security_audit_events
        WHERE tenant_id = $1 AND resource_type = 'customer_follow_up'`,
      [tenantA]
    );
    expect(Number(followUpAudit.rows[0]?.count ?? "0")).toBeGreaterThanOrEqual(1);

    const audit = await adminPool.query<{ count: string; contains_contact: boolean }>(
      `SELECT count(*)::text AS count,
              bool_or(resource_id = $2) AS contains_contact
         FROM security_audit_events
        WHERE tenant_id = $1 AND resource_type = 'customer'`,
      [tenantA, "prospect@example.test"]
    );
    expect(Number(audit.rows[0]?.count ?? "0")).toBeGreaterThanOrEqual(5);
    expect(audit.rows[0]?.contains_contact).toBe(false);

    const persisted = await adminPool.query<{ record_type: string; source: string; notes: string }>(
      "SELECT record_type, source, notes FROM customers WHERE tenant_id = $1 AND customer_id = $2::uuid",
      [tenantA, customerId]
    );
    expect(persisted.rows).toEqual([{
      record_type: "customer", source: "referral", notes: "Follow up next week"
    }]);
  });


  it("creates tenant-isolated draft Orders, freezes product snapshots on confirmation, and enforces lifecycle", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-order-owner",
      userId: adminUserId
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createRinovyxStoreRouter(appPool));
    app.use(createRinovyxOrderRouter(appPool));
    app.use(createRinovyxDashboardRouter(appPool));

    const product = await request(app).post("/store/products").query({ tenantId: tenantA })
      .send({ name: "Snapshot item", sku: "ORDER-SNAPSHOT", price: "12.50" });
    expect(product.status).toBe(201);
    const productId = product.body.productId as string;

    const created = await request(app).post("/store/orders").query({ tenantId: tenantA })
      .send({ notes: "Manual order", items: [{ productId, quantity: 2 }] });
    expect(created.status).toBe(201);
    const orderId = created.body.orderId as string;

    const listed = await request(app).get("/store/orders").query({ tenantId: tenantA, status: "draft" });
    expect(listed.status).toBe(200);
    expect(listed.body.orders).toEqual([
      expect.objectContaining({ orderId, status: "draft", currencyCode: "USD", subtotal: "25.00", total: "25.00" })
    ]);

    const dashboard = await request(app).get("/store/dashboard").query({ tenantId: tenantA });
    expect(dashboard.status).toBe(200);
    expect(dashboard.body.store).toEqual(expect.objectContaining({
      currencyCode: "USD", currencyMinorUnitExponent: 2
    }));
    expect(dashboard.body.products.activeProducts).toBeGreaterThanOrEqual(1);
    expect(dashboard.body.orders.draft).toBeGreaterThanOrEqual(1);
    expect(dashboard.body.orders.recordedTotals).toEqual([]);
    expect(dashboard.body.recentOrders).toEqual(expect.arrayContaining([
      expect.objectContaining({ orderId, status: "draft", currencyCode: "USD", total: "25.00" })
    ]));
    const otherTenant = await request(app).get("/store/orders").query({ tenantId: tenantB });
    expect(otherTenant.status).toBe(404);

    const detail = await request(app).get(`/store/orders/${orderId}`).query({ tenantId: tenantA });
    expect(detail.status).toBe(200);
    expect(detail.body.items).toEqual([
      expect.objectContaining({
        productId, productName: "Snapshot item", sku: "ORDER-SNAPSHOT",
        quantity: 2, unitPrice: "12.50", lineTotal: "25.00", currencyCode: "USD"
      })
    ]);

    const confirmed = await request(app).post(`/store/orders/${orderId}/confirm`)
      .query({ tenantId: tenantA }).send({});
    expect(confirmed.status).toBe(200);
    const confirmedDashboard = await request(app).get("/store/dashboard").query({ tenantId: tenantA });
    expect(confirmedDashboard.status).toBe(200);
    expect(confirmedDashboard.body.orders.recordedTotals).toEqual([
      { currencyCode: "USD", orderCount: 1, total: "25.00" }
    ]);
    const changedProduct = await request(app).patch(`/store/products/${productId}`)
      .query({ tenantId: tenantA }).send({ name: "Renamed item", price: "20.00" });
    expect(changedProduct.status).toBe(200);

    const snapshot = await adminPool.query<{
      product_name_snapshot: string; sku_snapshot: string; quantity: number;
      unit_price_minor_units: string; line_total_minor_units: string; currency_code: string;
    }>(
      `SELECT product_name_snapshot, sku_snapshot, quantity,
              unit_price_minor_units::text, line_total_minor_units::text, currency_code
         FROM order_items WHERE tenant_id = $1 AND order_id = $2::uuid`,
      [tenantA, orderId]
    );
    expect(snapshot.rows).toEqual([{
      product_name_snapshot: "Snapshot item", sku_snapshot: "ORDER-SNAPSHOT",
      quantity: 2, unit_price_minor_units: "1250", line_total_minor_units: "2500",
      currency_code: "USD"
    }]);

    await expect(adminPool.query(
      "DELETE FROM order_items WHERE tenant_id = $1 AND order_id = $2::uuid",
      [tenantA, orderId]
    )).rejects.toThrow();

    const immutable = await request(app).patch(`/store/orders/${orderId}`)
      .query({ tenantId: tenantA }).send({ notes: "Attempted rewrite" });
    expect(immutable.status).toBe(409);
    const fulfilled = await request(app).post(`/store/orders/${orderId}/fulfill`)
      .query({ tenantId: tenantA }).send({});
    expect(fulfilled.status).toBe(200);
    const terminal = await request(app).post(`/store/orders/${orderId}/cancel`)
      .query({ tenantId: tenantA }).send({});
    expect(terminal.status).toBe(409);

    const cancelledDraft = await request(app).post("/store/orders").query({ tenantId: tenantA })
      .send({ items: [{ productId, quantity: 1 }] });
    expect(cancelledDraft.status).toBe(201);
    const cancelled = await request(app).post(`/store/orders/${cancelledDraft.body.orderId}/cancel`)
      .query({ tenantId: tenantA }).send({});
    expect(cancelled.status).toBe(200);
  });

  it("discovers only the verified user's active Stores under real PostgreSQL RLS", async () => {
    const userA = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "workspace-directory-user-a",
      userId: directoryUserId
    });
    const userB = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "workspace-directory-user-b",
      userId: targetUserId
    });

    const aWorkspaces = await listActiveUserWorkspaces(createTenantSqlPool(appPool), userA);
    expect(aWorkspaces.map(item => item.tenantId).sort()).toEqual([tenantC, tenantD].sort());
    expect(aWorkspaces.every(item => item.role === "viewer")).toBe(true);

    const bWorkspaces = await listActiveUserWorkspaces(createTenantSqlPool(appPool), userB);
    expect(bWorkspaces.map(item => item.tenantId)).toEqual([tenantC]);

    // With no transaction-local user context, the user-directory policies
    // expose no membership or Store rows to the NOBYPASSRLS application role.
    const client = await appPool.connect();
    try {
      await client.query("BEGIN READ ONLY");
      const memberships = await client.query(
        "SELECT tenant_id FROM tenant_memberships ORDER BY tenant_id"
      );
      const stores = await client.query("SELECT id FROM tenants ORDER BY id");
      expect(memberships.rows).toEqual([]);
      expect(stores.rows).toEqual([]);
      await client.query("COMMIT");
    } finally {
      client.release();
    }
  });


  it("creates a Store and owner membership under real tenant RLS", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-store-onboarding-rls",
      userId: directoryUserId
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createTenantRouter(appPool));

    const response = await request(app).post("/tenant")
      .send({ name: "RINOVYX onboarding RLS test", timezone: "Asia/Tehran", currencyCode: "IRR" });
    expect(response.status).toBe(201);
    expect(response.body.role).toBe("owner");
    const created = await adminPool.query(
      "SELECT id, name, timezone FROM tenants WHERE id = $1",
      [response.body.tenantId]
    );
    expect(created.rows).toEqual([{
      id: response.body.tenantId, name: "RINOVYX onboarding RLS test", timezone: "Asia/Tehran"
    }]);
    const membership = await adminPool.query(
      "SELECT role, status, internal_user_id::text AS internal_user_id FROM tenant_memberships WHERE tenant_id = $1 AND user_id = $2",
      [response.body.tenantId, directoryUserId]
    );
    expect(membership.rows).toEqual([{
      role: "owner", status: "active", internal_user_id: directoryUserId
    }]);
    const workspaces = await listActiveUserWorkspaces(createTenantSqlPool(appPool), principal);
    expect(workspaces).toEqual(expect.arrayContaining([
      expect.objectContaining({ tenantId: response.body.tenantId, name: "RINOVYX onboarding RLS test", role: "owner" })
    ]));
  });

  it("RINOVYX seller journey — authenticated workspace through dashboard", async () => {
    const journeyTenantId = await createIsolatedTenant("RINOVYX Seller Journey Tenant");
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-e2e-seller-journey",
      userId: adminUserId
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createRinovyxStoreRouter(appPool));
    app.use(createRinovyxCustomerRouter(appPool));
    app.use(createRinovyxFollowUpRouter(appPool));
    app.use(createRinovyxOrderRouter(appPool));
    app.use("/api", createRinovyxAuthenticatedApiRouter(appPool, testPlatformFinanceMfaPolicy, undefined, financePool, financeMfaAssertionIssuer));

    const workspaces = await request(app).get("/api/workspaces");
    expect(workspaces.status).toBe(200);
    expect(workspaces.headers["cache-control"]).toBe("no-store");
    expect(workspaces.body.workspaces).toEqual(expect.arrayContaining([
      expect.objectContaining({ tenantId: journeyTenantId, name: "RINOVYX Seller Journey Tenant", role: "owner" })
    ]));

    const before = await request(app).get(`/api/workspaces/${journeyTenantId}/dashboard`);
    expect(before.status).toBe(200);
    expect(before.headers["cache-control"]).toBe("no-store");
    const beforeProducts = before.body.products.activeProducts as number;
    const beforeCustomers = before.body.customers.activeCustomers as number;
    const beforeFollowUps = before.body.followUps.open as number;
    const beforeUsd = (before.body.orders.recordedTotals as Array<{currencyCode:string;orderCount:number;total:string}>)
      .find(item => item.currencyCode === "USD");
    const toMinor = (value: string) => BigInt(value.replace(".", ""));

    const product = await request(app).post("/store/products").query({ tenantId: journeyTenantId })
      .send({ name: "E2E Sample Product", sku: `E2E-${randomUUID()}`, price: "19.95" });
    expect(product.status).toBe(201);
    const productId = product.body.productId as string;

    const customer = await request(app).post("/store/customers").query({ tenantId: journeyTenantId })
      .send({
        recordType: "customer",
        name: "E2E Sample Customer",
        email: "e2e-private-contact@example.test",
        phone: "+441234567890",
        source: "manual",
        notes: "E2E_PRIVATE_CUSTOMER_NOTE"
      });
    expect(customer.status).toBe(201);
    const customerId = customer.body.customerId as string;

    const dueAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const followUp = await request(app).post("/store/follow-ups").query({ tenantId: journeyTenantId })
      .send({
        customerId,
        title: "E2E customer follow-up",
        dueAt,
        notes: "E2E_PRIVATE_FOLLOWUP_NOTE"
      });
    expect(followUp.status).toBe(201);
    expect(followUp.body.followUpId).toMatch(/^[0-9a-f-]{36}$/iu);

    const order = await request(app).post("/store/orders").query({ tenantId: journeyTenantId })
      .send({
        customerId,
        notes: "E2E_PRIVATE_ORDER_NOTE",
        items: [{ productId, quantity: 2 }]
      });
    expect(order.status).toBe(201);
    const orderId = order.body.orderId as string;

    const confirmation = await request(app).post(`/store/orders/${orderId}/confirm`)
      .query({ tenantId: journeyTenantId }).send({});
    expect(confirmation.status).toBe(200);

    const after = await request(app).get(`/api/workspaces/${journeyTenantId}/dashboard`);
    expect(after.status).toBe(200);
    expect(after.body.products.activeProducts).toBe(beforeProducts + 1);
    expect(after.body.customers.activeCustomers).toBe(beforeCustomers + 1);
    expect(after.body.followUps.open).toBe(beforeFollowUps + 1);
    expect(after.body.followUps.upcoming).toEqual(expect.arrayContaining([
      expect.objectContaining({ title: "E2E customer follow-up" })
    ]));
    expect(after.body.orders.confirmed).toBeGreaterThanOrEqual(1);
    expect(after.body.recentOrders).toEqual(expect.arrayContaining([
      expect.objectContaining({ orderId, status: "confirmed", total: "39.90", currencyCode: "USD" })
    ]));
    const afterUsd = (after.body.orders.recordedTotals as Array<{currencyCode:string;orderCount:number;total:string}>)
      .find(item => item.currencyCode === "USD");
    expect(afterUsd).toBeDefined();
    expect(afterUsd!.orderCount).toBe((beforeUsd?.orderCount ?? 0) + 1);
    expect(toMinor(afterUsd!.total)).toBe((beforeUsd ? toMinor(beforeUsd.total) : 0n) + 3990n);
    expect(after.body.followUps.upcoming).toEqual(expect.arrayContaining([
      expect.objectContaining({ customerName: "E2E Sample Customer", title: "E2E customer follow-up" })
    ]));

    const serializedDashboard = JSON.stringify(after.body);
    expect(serializedDashboard).not.toContain("e2e-private-contact@example.test");
    expect(serializedDashboard).not.toContain("+441234567890");
    expect(serializedDashboard).not.toContain("E2E_PRIVATE_CUSTOMER_NOTE");
    expect(serializedDashboard).not.toContain("E2E_PRIVATE_FOLLOWUP_NOTE");
    expect(serializedDashboard).not.toContain("E2E_PRIVATE_ORDER_NOTE");

    const foreignWorkspace = await request(app).get(`/api/workspaces/${tenantB}/dashboard`);
    expect(foreignWorkspace.status).toBe(404);
    expect(foreignWorkspace.body).toEqual({ error: "tenant_not_found" });

    const anonymousApp = express();
    anonymousApp.use("/api", createRinovyxAuthenticatedApiRouter(appPool, testPlatformFinanceMfaPolicy, undefined, financePool, financeMfaAssertionIssuer));
    const anonymous = await request(anonymousApp).get("/api/workspaces");
    expect(anonymous.status).toBe(401);
    expect(anonymous.body).toEqual({ error: "unauthorized" });
  });



  it("bootstraps a new tenant for the verified user with owner membership and tenant audit under forced RLS", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "tenant-bootstrap-integration",
      userId: directoryUserId
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createTenantRouter(appPool));

    const created = await request(app).post("/tenant").send({
      name: "RLS Bootstrap Store",
      timezone: "Asia/Tehran",
      currencyCode: "IRR"
    });
    expect(created.status).toBe(201);
    expect(created.body.role).toBe("owner");
    const tenantId = created.body.tenantId as string;

    const persisted = await adminPool.query(
      `SELECT tenant.id, tenant.name, tenant.timezone,
              tenant.currency_code, tenant.currency_minor_unit_exponent,
              membership.role, membership.status,
              membership.internal_user_id::text AS internal_user_id
         FROM tenants AS tenant
         JOIN tenant_memberships AS membership ON membership.tenant_id = tenant.id
        WHERE tenant.id = $1`,
      [tenantId]
    );
    expect(persisted.rows).toEqual([{
      id: tenantId,
      name: "RLS Bootstrap Store",
      timezone: "Asia/Tehran",
      currency_code: "IRR",
      currency_minor_unit_exponent: 0,
      role: "owner",
      status: "active",
      internal_user_id: directoryUserId
    }]);

    const audit = await adminPool.query(
      `SELECT event_type, outcome, actor_user_id::text AS actor_user_id,
              tenant_id, resource_type, resource_id
         FROM security_audit_events
        WHERE tenant_id = $1 AND resource_type = 'tenant' AND resource_id = $1`,
      [tenantId]
    );
    expect(audit.rows).toEqual([{
      event_type: "privileged.action",
      outcome: "succeeded",
      actor_user_id: directoryUserId,
      tenant_id: tenantId,
      resource_type: "tenant",
      resource_id: tenantId
    }]);

    const profileApp = express();
    profileApp.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    profileApp.use(express.json());
    profileApp.use(createRinovyxStoreRouter(appPool));
    const currencyUpdate = await request(profileApp).patch("/store/profile")
      .query({ tenantId }).send({ currencyCode: "EUR" });
    expect(currencyUpdate.status).toBe(200);
    const changedCurrency = await adminPool.query(
      "SELECT currency_code, currency_minor_unit_exponent FROM tenants WHERE id = $1",
      [tenantId]
    );
    expect(changedCurrency.rows).toEqual([{ currency_code: "EUR", currency_minor_unit_exponent: 2 }]);

    const workspaces = await listActiveUserWorkspaces(appPool, principal);
    expect(workspaces).toEqual(expect.arrayContaining([
      expect.objectContaining({ tenantId, name: "RLS Bootstrap Store", role: "owner" })
    ]));
  });


  it("keeps settlement verification independent and blocks tenant suspension in V0.1", async () => {
    const statementId = randomUUID();
    await adminPool.query(
      `INSERT INTO rinovyx_daily_settlement_statements
         (statement_id, tenant_id, settlement_date, currency_code,
          currency_minor_unit_exponent, gross_commission_minor_units,
          amount_due_minor_units, state, closed_at)
       VALUES ($1::uuid, $2, '2026-12-02', 'USD', 2, 500, 500, 'closed', now())`,
      [statementId, tenantA]
    );

    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-suspension-postgres-integration",
      userId: adminUserId
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use("/api", createRinovyxAuthenticatedApiRouter(appPool, testPlatformFinanceMfaPolicy, undefined, financePool, financeMfaAssertionIssuer));

    const start = await request(app).post("/api/commission/suspensions/start")
      .query({ tenantId: tenantA }).send({});
    expect(start.status).toBe(409);
    expect(start.body).toEqual({ error: "independent_finance_review_required" });

    const statements = await request(app).get("/api/commission/statements")
      .query({ tenantId: tenantA });
    expect(statements.status).toBe(200);
    expect(statements.body.statements).toEqual(expect.arrayContaining([
      expect.objectContaining({ statement_id: statementId })
    ]));

    const campaignWhilePending = await request(app).post("/api/marketing/campaigns")
      .query({ tenantId: tenantA })
      .send({ name: "Campaign remains available", objective: "No automatic restriction", channel: "instagram" });
    expect(campaignWhilePending.status).toBe(201);

    const dashboard = await request(app).get(`/api/workspaces/${tenantA}/dashboard`);
    expect(dashboard.status).toBe(200);

    const payment = await request(app).post(`/api/commission/statements/${statementId}/payment-submissions`)
      .query({ tenantId: tenantA })
      .send({ amountMinorUnits: "500", currencyCode: "USD", paymentReference: "bank-transfer-test", idempotencyKey: "test-suspension-payment-500" });
    expect(payment.status).toBe(201);
    expect(payment.body.verificationRequired).toBe(true);
    const paymentSubmissionId = payment.body.submission.payment_submission_id as string;

    const legacyOwnerVerification = await request(app)
      .post(`/api/commission/payment-submissions/${paymentSubmissionId}/verify`)
      .query({ tenantId: tenantA }).send({});
    expect(legacyOwnerVerification.status).toBe(404);
    const paymentAfterLegacyAttempt = await adminPool.query<{ state: string }>(
      `SELECT state FROM rinovyx_settlement_payment_submissions
        WHERE tenant_id = $1 AND payment_submission_id = $2::uuid`,
      [tenantA, paymentSubmissionId]
    );
    expect(paymentAfterLegacyAttempt.rows[0]?.state).toBe("submitted");

    const tenantOwnerPlatformAttempt = await request(app)
      .post(`/api/platform/finance/payment-submissions/${paymentSubmissionId}/verify`)
      .query({ tenantId: tenantA }).send({});
    expect(tenantOwnerPlatformAttempt.status).toBe(404);
    const paymentAfterPlatformDenial = await adminPool.query<{ state: string }>(
      `SELECT state FROM rinovyx_settlement_payment_submissions
        WHERE tenant_id = $1 AND payment_submission_id = $2::uuid`,
      [tenantA, paymentSubmissionId]
    );
    expect(paymentAfterPlatformDenial.rows[0]?.state).toBe("submitted");

    const verifierId = randomUUID();
    await adminPool.query("INSERT INTO users (id) VALUES ($1)", [verifierId]);
    await adminPool.query(
      "INSERT INTO platform_staff_accounts (user_id, created_by_user_id) VALUES ($1::uuid, $2::uuid)",
      [verifierId, adminUserId]
    );
    await adminPool.query(
      "INSERT INTO platform_staff_role_assignments (user_id, role_key, assigned_by_user_id) VALUES ($1::uuid, 'platform_finance_verifier', $2::uuid)",
      [verifierId, adminUserId]
    );
    await adminPool.query(
      `INSERT INTO tenant_memberships (tenant_id, user_id, internal_user_id, role)
       VALUES ($1, $2::text, $2::uuid, 'owner')`,
      [tenantA, verifierId]
    );
    const verifierSessionDigest = randomBytes(32).toString("hex");
    const verifierPrincipal = await createTestPlatformFinancePrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-suspension-payment-verifier",
      userId: verifierId,
      sessionBindingDigest: verifierSessionDigest
    });
    await seedFinanceSession(
      verifierId, "https://issuer.infinyx.test",
      "rinovyx-suspension-payment-verifier", verifierSessionDigest
    );
    expect(await readFinancePermission(verifierId, "platform.finance.payment.read")).toBe("allowed");
    const verifierApp = express();
    verifierApp.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = verifierPrincipal;
      next();
    });
    verifierApp.use(express.json());
    verifierApp.use("/api", createRinovyxAuthenticatedApiRouter(appPool, testPlatformFinanceMfaPolicy, undefined, financePool, financeMfaAssertionIssuer));

    const paymentQueue = await request(verifierApp)
      .get("/api/platform/finance/payment-submissions");
    expect(paymentQueue.status).toBe(200);
    expect(paymentQueue.body.submissions).toEqual(expect.arrayContaining([
      expect.objectContaining({ paymentSubmissionId })
    ]));

    const verified = await request(verifierApp)
      .post(`/api/platform/finance/payment-submissions/${paymentSubmissionId}/verify`)
      .query({ tenantId: tenantA }).send({});
    expect(verified.status).toBe(200);
    expect(verified.body.verified).toBe(true);

    // A signed assertion is one-use within its transaction and cannot be
    // replayed in a new transaction after the original transaction rolls back.
    const replayClient = await financePool.connect();
    const foreignClient = await adminPool.connect();
    try {
      await replayClient.query("BEGIN");
      await replayClient.query(
        "SELECT set_config('app.user_id', $1, true), set_config('app.tenant_id', '', true)",
        [verifierId]
      );
      const binding = await replayClient.query<{
        transaction_id: string;
        backend_pid: number;
      }>("SELECT pg_current_xact_id()::text AS transaction_id, pg_backend_pid() AS backend_pid");
      const transactionBinding = binding.rows[0];
      if (!transactionBinding) throw new Error("Missing finance transaction binding in replay test.");
      const financeListSql =
        "SELECT public.platform_list_payment_submissions($1::uuid, $2::text, $3::text) AS result";
      const issue = (permission: "platform.finance.payment.read" | "platform.finance.settlement.read",
        operation: string, resourceId: string | null = null) => financeMfaAssertionIssuer.issue({
          principal: verifierPrincipal,
          permission,
          operation,
          resourceId,
          transactionId: transactionBinding.transaction_id,
          backendPid: transactionBinding.backend_pid
        });
      const signClaims = (overrides: Record<string, unknown>) => {
        const baseClaims = JSON.parse(issue(
          "platform.finance.payment.read", "platform_list_payment_submissions"
        ).payload) as Record<string, unknown>;
        const payload = JSON.stringify({ ...baseClaims, ...overrides, jti: randomUUID() });
        return {
          payload,
          signature: createHmac("sha256", financeMfaSigningKey).update(payload, "utf8").digest("base64url")
        };
      };
      const expectDenied = async (assertion: { payload: string; signature: string }) => {
        await replayClient.query("SAVEPOINT finance_mfa_negative");
        await expect(replayClient.query(financeListSql, [
          verifierId, assertion.payload, assertion.signature
        ])).rejects.toMatchObject({ code: "42501" });
        await replayClient.query("ROLLBACK TO SAVEPOINT finance_mfa_negative");
        await replayClient.query("RELEASE SAVEPOINT finance_mfa_negative");
      };

      await expectDenied({ ...issue("platform.finance.payment.read", "platform_list_payment_submissions"), signature: "A".repeat(43) });
      await expectDenied({ payload: "{malformed-json", signature: "A".repeat(43) });
      await expectDenied(issue("platform.finance.settlement.read", "platform_list_payment_submissions"));
      await expectDenied(issue("platform.finance.payment.read", "platform_list_settlements"));
      await expectDenied(issue("platform.finance.payment.read", "platform_list_payment_submissions", randomUUID()));
      await expectDenied(signClaims({ aud: "wrong-database-audience" }));
      await expectDenied(signClaims({ user_id: randomUUID() }));
      await expectDenied(signClaims({ oidc_issuer: "https://untrusted-issuer.invalid" }));
      await expectDenied(signClaims({ session_binding: "ab".repeat(32) }));
      await expectDenied(signClaims({ amr: [] }));
      const nowEpoch = Math.floor(Date.now() / 1000);
      await expectDenied(signClaims({
        auth_time: nowEpoch - 20, iat: nowEpoch - 10, exp: nowEpoch - 1
      }));
      await expectDenied(signClaims({
        auth_time: nowEpoch + 10, iat: nowEpoch + 10, exp: nowEpoch + 20
      }));

      const validAssertion = issue("platform.finance.payment.read", "platform_list_payment_submissions");
      // A different backend/transaction cannot use an assertion bound to this
      // still-open transaction; the original backend can then consume it once.
      await foreignClient.query("BEGIN");
      await foreignClient.query(
        "SELECT set_config('app.user_id', $1, true), set_config('app.tenant_id', '', true)",
        [verifierId]
      );
      await expect(foreignClient.query(financeListSql, [
        verifierId, validAssertion.payload, validAssertion.signature
      ])).rejects.toMatchObject({ code: "42501" });
      await foreignClient.query("ROLLBACK");
      await replayClient.query(financeListSql, [
        verifierId, validAssertion.payload, validAssertion.signature
      ]);
      await expect(replayClient.query(financeListSql, [
        verifierId, validAssertion.payload, validAssertion.signature
      ])).rejects.toMatchObject({ code: "42501" });
      await replayClient.query("ROLLBACK");

      await replayClient.query("BEGIN");
      await replayClient.query(
        "SELECT set_config('app.user_id', $1, true), set_config('app.tenant_id', '', true)",
        [verifierId]
      );
      await expect(replayClient.query(financeListSql, [
        verifierId, validAssertion.payload, validAssertion.signature
      ])).rejects.toMatchObject({ code: "42501" });
      await replayClient.query("ROLLBACK");
    } finally {
      replayClient.release();
      foreignClient.release();
    }

    // Race a finance read against account suspension. Acquire locks in the
    // same session-then-account order used by the MFA verifier to avoid
    // manufacturing a lock-order inversion in this concurrency test.
    const suspendClient = await adminPool.connect();
    const accountRaceFinance = await financePool.connect();
    let suspensionCommitted = false;
    try {
      const sessionHash = Buffer.from(verifierSessionDigest, "hex");
      await suspendClient.query("BEGIN");
      const lockedSession = await suspendClient.query(
        "SELECT 1 FROM web_sessions WHERE session_id_hash = $1::bytea FOR UPDATE",
        [sessionHash]
      );
      expect(lockedSession.rowCount).toBe(1);
      const lockedAccount = await suspendClient.query(
        "SELECT 1 FROM user_account_security WHERE user_id = $1::uuid FOR UPDATE",
        [verifierId]
      );
      expect(lockedAccount.rowCount).toBe(1);

      await accountRaceFinance.query("BEGIN");
      await accountRaceFinance.query(
        "SELECT set_config('app.user_id', $1, true), set_config('app.tenant_id', '', true)",
        [verifierId]
      );
      const accountBinding = await accountRaceFinance.query<{
        transaction_id: string;
        backend_pid: number;
      }>("SELECT pg_current_xact_id()::text AS transaction_id, pg_backend_pid() AS backend_pid");
      const accountTransaction = accountBinding.rows[0];
      if (!accountTransaction) throw new Error("Missing finance transaction binding in account suspension race test.");
      const accountAssertion = financeMfaAssertionIssuer.issue({
        principal: verifierPrincipal,
        permission: "platform.finance.payment.read",
        operation: "platform_list_payment_submissions",
        resourceId: null,
        transactionId: accountTransaction.transaction_id,
        backendPid: accountTransaction.backend_pid
      });
      const accountAttempt = accountRaceFinance.query(
        "SELECT public.platform_list_payment_submissions($1::uuid, $2::text, $3::text)",
        [verifierId, accountAssertion.payload, accountAssertion.signature]
      );

      let waitingForAccountLock = false;
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const activity = await adminPool.query<{ wait_event_type: string | null }>(
          "SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1",
          [accountTransaction.backend_pid]
        );
        if (activity.rows[0]?.wait_event_type === "Lock") {
          waitingForAccountLock = true;
          break;
        }
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      expect(waitingForAccountLock).toBe(true);

      await suspendClient.query(
        `UPDATE user_account_security
            SET status = 'suspended', version = version + 1,
                updated_at = clock_timestamp(), status_changed_by = $2::uuid,
                status_change_reason = 'finance_mfa_race_test',
                status_change_correlation_id = $3::uuid
          WHERE user_id = $1::uuid`,
        [verifierId, adminUserId, randomUUID()]
      );
      await suspendClient.query("COMMIT");
      suspensionCommitted = true;
      await expect(accountAttempt).rejects.toMatchObject({ code: "42501" });
      await accountRaceFinance.query("ROLLBACK");
    } finally {
      if (!suspensionCommitted) await suspendClient.query("ROLLBACK").catch(() => undefined);
      await accountRaceFinance.query("ROLLBACK").catch(() => undefined);
      suspendClient.release();
      accountRaceFinance.release();
    }

    // Restore the disposable fixture account so the independent session
    // revocation race below exercises its own lifecycle boundary.
    await adminPool.query(
      `UPDATE user_account_security
          SET status = 'active', version = version + 1,
              updated_at = clock_timestamp(), status_changed_by = $2::uuid,
              status_change_reason = 'finance_mfa_race_restore',
              status_change_correlation_id = $3::uuid
        WHERE user_id = $1::uuid`,
      [verifierId, adminUserId, randomUUID()]
    );

    // Race a finance read against session revocation. The revoker owns the
    // session row lock first; the MFA verifier must wait, then reject after
    // the revocation commits rather than using the middleware's stale session.
    const revokeClient = await adminPool.connect();
    const racingFinanceClient = await financePool.connect();
    let revocationCommitted = false;
    try {
      const sessionHash = Buffer.from(verifierSessionDigest, "hex");
      await revokeClient.query("BEGIN");
      const lockedSession = await revokeClient.query(
        "SELECT 1 FROM web_sessions WHERE session_id_hash = $1::bytea FOR UPDATE",
        [sessionHash]
      );
      expect(lockedSession.rowCount).toBe(1);

      await racingFinanceClient.query("BEGIN");
      await racingFinanceClient.query(
        "SELECT set_config('app.user_id', $1, true), set_config('app.tenant_id', '', true)",
        [verifierId]
      );
      const raceBinding = await racingFinanceClient.query<{
        transaction_id: string;
        backend_pid: number;
      }>("SELECT pg_current_xact_id()::text AS transaction_id, pg_backend_pid() AS backend_pid");
      const raceTransaction = raceBinding.rows[0];
      if (!raceTransaction) throw new Error("Missing finance transaction binding in revocation race test.");
      const raceAssertion = financeMfaAssertionIssuer.issue({
        principal: verifierPrincipal,
        permission: "platform.finance.payment.read",
        operation: "platform_list_payment_submissions",
        resourceId: null,
        transactionId: raceTransaction.transaction_id,
        backendPid: raceTransaction.backend_pid
      });
      const financeAttempt = racingFinanceClient.query(
        "SELECT public.platform_list_payment_submissions($1::uuid, $2::text, $3::text)",
        [verifierId, raceAssertion.payload, raceAssertion.signature]
      );

      let waitingForSessionLock = false;
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const activity = await adminPool.query<{ wait_event_type: string | null }>(
          "SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1",
          [raceTransaction.backend_pid]
        );
        if (activity.rows[0]?.wait_event_type === "Lock") {
          waitingForSessionLock = true;
          break;
        }
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      expect(waitingForSessionLock).toBe(true);

      await revokeClient.query(
        "UPDATE web_sessions SET revoked_at = clock_timestamp() WHERE session_id_hash = $1::bytea",
        [sessionHash]
      );
      await revokeClient.query("COMMIT");
      revocationCommitted = true;
      await expect(financeAttempt).rejects.toMatchObject({ code: "42501" });
      await racingFinanceClient.query("ROLLBACK");
    } finally {
      if (!revocationCommitted) await revokeClient.query("ROLLBACK").catch(() => undefined);
      await racingFinanceClient.query("ROLLBACK").catch(() => undefined);
      revokeClient.release();
      racingFinanceClient.release();
    }

    const repeatedPayment = await request(app)
      .post(`/api/commission/statements/${statementId}/payment-submissions`)
      .query({ tenantId: tenantA })
      .send({
        amountMinorUnits: "500",
        currencyCode: "USD",
        paymentReference: "bank-transfer-test",
        idempotencyKey: "test-suspension-payment-500"
      });
    expect(repeatedPayment.status).toBe(200);
    expect(repeatedPayment.body.idempotent).toBe(true);
    expect(repeatedPayment.body.verificationRequired).toBe(false);

    const reactivated = await request(app).post("/api/commission/suspensions/reactivate")
      .query({ tenantId: tenantA }).send({});
    expect(reactivated.status).toBe(409);
    expect(reactivated.body).toEqual({ error: "independent_finance_review_required" });

    const campaignAfterReactivation = await request(app).post("/api/marketing/campaigns")
      .query({ tenantId: tenantA })
      .send({ name: "Reactivated campaign", objective: "Test resumed service", channel: "instagram" });
    expect(campaignAfterReactivation.status).toBe(201);

    const noSuspension = await adminPool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM rinovyx_merchant_service_suspensions WHERE tenant_id = $1",
      [tenantA]
    );
    expect(noSuspension.rows[0]!.count).toBe(0);
  });


  it("freezes disputed commissions, restricts review to owners, and keeps approval financially inert", async () => {
    const disputeTenantId = await createIsolatedTenant("RINOVYX Dispute Test Tenant");
    const submitterId = randomUUID();
    const disputeSubmitterOwnerId = randomUUID();
    await adminPool.query("INSERT INTO users (id) VALUES ($1), ($2)", [submitterId, disputeSubmitterOwnerId]);
    await adminPool.query(
      `INSERT INTO tenant_memberships (tenant_id, user_id, internal_user_id, role)
       VALUES ($1, $2::text, $2::uuid, 'manager'),
              ($1, $3::text, $3::uuid, 'owner')`,
      [disputeTenantId, submitterId, disputeSubmitterOwnerId]
    );

    const campaignId = randomUUID();
    await adminPool.query(
      `INSERT INTO marketing_campaigns
         (campaign_id, tenant_id, name, objective, channel, status, source_code)
       VALUES ($1::uuid, $2, 'Dispute integration fixture', 'RLS dispute test', 'other', 'draft', $3)`,
      [campaignId, disputeTenantId, "DSP" + randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()]
    );

    const disputeProductId = randomUUID();
    await adminPool.query(
      `INSERT INTO products (product_id, tenant_id, name, sku, price_minor_units)
       VALUES ($1::uuid, $2, 'Dispute fixture product', $3, 600)`,
      [disputeProductId, disputeTenantId, "DSP" + randomUUID().replaceAll("-", "").slice(0, 10)]
    );
    const assessmentIds = [randomUUID(), randomUUID()];
    const statementIds = [randomUUID(), randomUUID()];
    const assessmentAmounts = ["300", "200"];
    const settlementDates = ["2026-12-07", "2026-12-08"];
    for (let index = 0; index < assessmentIds.length; index += 1) {
      const assessmentId = assessmentIds[index]!;
      const orderId = randomUUID();
      const amount = assessmentAmounts[index]!;
      const settlementDate = settlementDates[index]!;
const fixtureClient = await adminPool.connect();
    try {
      await fixtureClient.query("BEGIN");
      await fixtureClient.query(
        `INSERT INTO orders
           (order_id, tenant_id, status, currency_code, currency_minor_unit_exponent,
            subtotal_minor_units, total_minor_units, campaign_id)
         VALUES ($1::uuid, $2, 'draft', 'USD', 2, $4::bigint, $4::bigint, $3::uuid)`,
        [orderId, disputeTenantId, campaignId, String(Number(amount) * 2)]
      );
      await fixtureClient.query(
        `INSERT INTO order_items
           (order_item_id, tenant_id, order_id, product_id, product_name_snapshot,
            sku_snapshot, quantity, unit_price_minor_units, line_total_minor_units,
            currency_code, currency_minor_unit_exponent)
         VALUES ($1::uuid, $2, $3::uuid, $4::uuid, 'Dispute fixture product',
                 NULL, 1, $5::bigint, $5::bigint, 'USD', 2)`,
        [randomUUID(), disputeTenantId, orderId, disputeProductId, String(Number(amount) * 2)]
      );
      await fixtureClient.query(
        `UPDATE orders SET subtotal_minor_units = $3::bigint, total_minor_units = $3::bigint
          WHERE tenant_id = $1 AND order_id = $2::uuid`,
        [disputeTenantId, orderId, String(Number(amount) * 2)]
      );
      await fixtureClient.query(
        `UPDATE orders SET status = 'confirmed', confirmed_at = now()
          WHERE tenant_id = $1 AND order_id = $2::uuid`,
        [disputeTenantId, orderId]
      );
      await fixtureClient.query(
        `UPDATE orders SET status = 'fulfilled', fulfilled_at = now()
          WHERE tenant_id = $1 AND order_id = $2::uuid`,
        [disputeTenantId, orderId]
      );
      await fixtureClient.query("COMMIT");
    } catch (error) {
      await fixtureClient.query("ROLLBACK");
      throw error;
    } finally {
      fixtureClient.release();
    }

      await adminPool.query(
        `INSERT INTO rinovyx_commission_assessments
           (assessment_id, tenant_id, order_id, campaign_id, currency_code,
            currency_minor_unit_exponent, commissionable_merchandise_minor_units, rate_bps,
            commission_minor_units, settlement_date, state)
         VALUES ($1::uuid, $2, $3::uuid, $4::uuid, 'USD', 2, $5::bigint, 500, $6::bigint, $7::date, 'payable')`,
        [assessmentId, disputeTenantId, orderId, campaignId, String(Number(amount) * 2), amount, settlementDate]
      );
      await adminPool.query(
        `INSERT INTO rinovyx_daily_settlement_statements
           (statement_id, tenant_id, settlement_date, currency_code,
            currency_minor_unit_exponent, gross_commission_minor_units,
            amount_due_minor_units, state, closed_at)
         VALUES ($1::uuid, $2, $3::date, 'USD', 2, 1000, 1000, 'closed', now())`,
        [statementIds[index], disputeTenantId, settlementDate]
      );
      await adminPool.query(
        `INSERT INTO rinovyx_daily_settlement_items
           (tenant_id, statement_id, assessment_id, amount_minor_units)
         VALUES ($1, $2::uuid, $3::uuid, $4::bigint)`,
        [disputeTenantId, statementIds[index], assessmentId, amount]
      );
    }

    const submitter = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-dispute-submitter",
      userId: submitterId
    });
    const owner = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-dispute-reviewer",
      userId: adminUserId
    });
    const disputeSubmitterOwner = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-dispute-owner-submitter",
      userId: disputeSubmitterOwnerId
    });
    const verifierId = randomUUID();
    await adminPool.query("INSERT INTO users (id) VALUES ($1)", [verifierId]);
    await adminPool.query(
      "INSERT INTO platform_staff_accounts (user_id, created_by_user_id) VALUES ($1::uuid, $2::uuid)",
      [verifierId, adminUserId]
    );
    await adminPool.query(
      "INSERT INTO platform_staff_role_assignments (user_id, role_key, assigned_by_user_id) VALUES ($1::uuid, 'platform_finance_verifier', $2::uuid)",
      [verifierId, adminUserId]
    );
    await adminPool.query(
      `INSERT INTO tenant_memberships (tenant_id, user_id, internal_user_id, role)
       VALUES ($1, $2::text, $2::uuid, 'owner')`,
      [disputeTenantId, verifierId]
    );
    const verifierSessionDigest = randomBytes(32).toString("hex");
    const verifier = await createTestPlatformFinancePrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-dispute-payment-verifier",
      userId: verifierId,
      sessionBindingDigest: verifierSessionDigest
    });
    await seedFinanceSession(
      verifierId, "https://issuer.infinyx.test",
      "rinovyx-dispute-payment-verifier", verifierSessionDigest
    );
    expect(await readFinancePermission(verifierId, "platform.finance.payment.read")).toBe("allowed");
    const app = express();
    let currentPrincipal = submitter;
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = currentPrincipal;
      next();
    });
    app.use(express.json());
    app.use("/api", createRinovyxAuthenticatedApiRouter(appPool, testPlatformFinanceMfaPolicy, undefined, financePool, financeMfaAssertionIssuer));

    const deniedManagerSubmission = await request(app)
      .post(`/api/commission/assessments/${assessmentIds[0]}/disputes`)
      .query({ tenantId: disputeTenantId })
      .send({ reasonCode: "order_refunded", description: "The customer returned the order and the seller issued a refund." });
    expect(deniedManagerSubmission.status).toBe(404);

    currentPrincipal = disputeSubmitterOwner;
    const approvedSubmission = await request(app)
      .post(`/api/commission/assessments/${assessmentIds[0]}/disputes`)
      .query({ tenantId: disputeTenantId })
      .send({ reasonCode: "order_refunded", description: "The customer returned the order and the seller issued a refund." });
    expect(approvedSubmission.status).toBe(201);
    const approvedId = approvedSubmission.body.disputeId as string;

    currentPrincipal = submitter;
    const managerReview = await request(app)
      .post(`/api/commission/disputes/${approvedId}/review`)
      .query({ tenantId: disputeTenantId })
      .send({ decision: "approve", reason: "Attempted review by the submitting manager." });
    expect(managerReview.status).toBe(404);

    currentPrincipal = owner;
    const approved = await request(app)
      .post(`/api/commission/disputes/${approvedId}/review`)
      .query({ tenantId: disputeTenantId })
      .send({ decision: "approve", reason: "Refund evidence accepted; financial posting is a separate action." });
    expect(approved.status).toBe(200);
    expect(approved.body).toMatchObject({ state: "approved", financialAdjustmentPosted: false });

    const approvedStatement = await adminPool.query<{
      amount_due_minor_units: string; disputed_amount_minor_units: string;
      payable_amount_minor_units: string;
    }>(
      `SELECT amount_due_minor_units::text AS amount_due_minor_units,
              disputed_amount_minor_units::text AS disputed_amount_minor_units,
              (amount_due_minor_units - disputed_amount_minor_units)::text AS payable_amount_minor_units
         FROM rinovyx_daily_settlement_statements
        WHERE tenant_id = $1 AND statement_id = $2::uuid`,
      [disputeTenantId, statementIds[0]]
    );
    expect(approvedStatement.rows[0]).toEqual({
      amount_due_minor_units: "1000",
      disputed_amount_minor_units: "300",
      payable_amount_minor_units: "700"
    });

    currentPrincipal = disputeSubmitterOwner;
    const rejectedSubmission = await request(app)
      .post(`/api/commission/assessments/${assessmentIds[1]}/disputes`)
      .query({ tenantId: disputeTenantId })
      .send({ reasonCode: "incorrect_amount", description: "The assessed commission amount does not match the agreed order basis." });
    expect(rejectedSubmission.status).toBe(201);
    const rejectedId = rejectedSubmission.body.disputeId as string;
    currentPrincipal = owner;
    const partialPayment = await request(app)
      .post(`/api/commission/statements/${statementIds[1]}/payment-submissions`)
      .query({ tenantId: disputeTenantId })
      .send({
        amountMinorUnits: "800",
        currencyCode: "USD",
        paymentReference: "undisputed-balance",
        idempotencyKey: "dispute-undisputed-payment-800"
      });
    expect(partialPayment.status).toBe(201);
    currentPrincipal = verifier;
    const partialVerification = await request(app)
      .post(`/api/platform/finance/payment-submissions/${partialPayment.body.submission.payment_submission_id}/verify`)
      .query({ tenantId: disputeTenantId }).send({});
    expect(partialVerification.status).toBe(200);
    currentPrincipal = owner;

    const rejected = await request(app)
      .post(`/api/commission/disputes/${rejectedId}/review`)
      .query({ tenantId: disputeTenantId })
      .send({ decision: "reject", reason: "The submitted evidence does not support a commission correction." });
    expect(rejected.status).toBe(200);
    expect(rejected.body.state).toBe("rejected");

    const rejectedStatement = await adminPool.query<{
      amount_due_minor_units: string; disputed_amount_minor_units: string;
      payable_amount_minor_units: string;
    }>(
      `SELECT amount_due_minor_units::text AS amount_due_minor_units,
              disputed_amount_minor_units::text AS disputed_amount_minor_units,
              (amount_due_minor_units - disputed_amount_minor_units - COALESCE((
                SELECT SUM(p.amount_minor_units)
                  FROM rinovyx_settlement_payment_submissions p
                 WHERE p.tenant_id = rinovyx_daily_settlement_statements.tenant_id
                   AND p.statement_id = rinovyx_daily_settlement_statements.statement_id
                   AND p.state = 'verified'
              ), 0))::text AS payable_amount_minor_units,
              state
         FROM rinovyx_daily_settlement_statements
        WHERE tenant_id = $1 AND statement_id = $2::uuid`,
      [disputeTenantId, statementIds[1]]
    );
    expect(rejectedStatement.rows[0]).toEqual({
      amount_due_minor_units: "1000",
      disputed_amount_minor_units: "0",
      payable_amount_minor_units: "200",
      state: "closed"
    });

    const remainderPayment = await request(app)
      .post(`/api/commission/statements/${statementIds[1]}/payment-submissions`)
      .query({ tenantId: disputeTenantId })
      .send({
        amountMinorUnits: "200",
        currencyCode: "USD",
        paymentReference: "released-dispute-balance",
        idempotencyKey: "dispute-released-payment-200"
      });
    expect(remainderPayment.status).toBe(201);
    currentPrincipal = verifier;
    const remainderVerification = await request(app)
      .post(`/api/platform/finance/payment-submissions/${remainderPayment.body.submission.payment_submission_id}/verify`)
      .query({ tenantId: disputeTenantId }).send({});
    expect(remainderVerification.status).toBe(200);
    currentPrincipal = owner;
    const finalStatement = await adminPool.query(
      `SELECT state, disputed_amount_minor_units::text AS disputed_amount_minor_units,
              (amount_due_minor_units - disputed_amount_minor_units - COALESCE((
                SELECT SUM(p.amount_minor_units)
                  FROM rinovyx_settlement_payment_submissions p
                 WHERE p.tenant_id = rinovyx_daily_settlement_statements.tenant_id
                   AND p.statement_id = rinovyx_daily_settlement_statements.statement_id
                   AND p.state = 'verified'
              ), 0))::text AS payable_amount_minor_units
         FROM rinovyx_daily_settlement_statements
        WHERE tenant_id = $1 AND statement_id = $2::uuid`,
      [disputeTenantId, statementIds[1]]
    );
    expect(finalStatement.rows[0]).toEqual({
      state: "settled",
      disputed_amount_minor_units: "0",
      payable_amount_minor_units: "0"
    });

    const states = await adminPool.query(
      `SELECT assessment_id::text AS assessment_id, state
         FROM rinovyx_commission_assessments
        WHERE tenant_id = $1 AND assessment_id = ANY($2::uuid[])
        ORDER BY assessment_id`,
      [disputeTenantId, assessmentIds]
    );
    const byId = new Map(states.rows.map(row => [row.assessment_id, row.state]));
    expect(byId.get(assessmentIds[0])).toBe("disputed");
    expect(byId.get(assessmentIds[1])).toBe("payable");

    const financialEntries = await adminPool.query(
      `SELECT count(*)::int AS count FROM rinovyx_financial_ledger
        WHERE tenant_id = $1 AND reference_id = ANY($2::uuid[])`,
      [disputeTenantId, assessmentIds]
    );
    expect(financialEntries.rows[0]!.count).toBe(0);
  });


  it("blocks tenant suspension even when a statement is fully disputed", async () => {
    await adminPool.query(
      `INSERT INTO tenant_memberships (tenant_id, user_id, internal_user_id, role)
       VALUES ($1, $2::text, $2::uuid, 'owner')`,
      [tenantB, adminUserId]
    );
    const statementId = randomUUID();
    await adminPool.query(
      `INSERT INTO rinovyx_daily_settlement_statements
         (statement_id, tenant_id, settlement_date, currency_code,
          currency_minor_unit_exponent, gross_commission_minor_units,
          amount_due_minor_units, disputed_amount_minor_units, state, closed_at)
       VALUES ($1::uuid, $2, '2026-11-30', 'USD', 2, 100, 100, 100, 'closed', now())`,
      [statementId, tenantB]
    );
    const owner = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-full-dispute-suspension-owner",
      userId: adminUserId
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = owner;
      next();
    });
    app.use(express.json());
    app.use("/api", createRinovyxAuthenticatedApiRouter(appPool, testPlatformFinanceMfaPolicy, undefined, financePool, financeMfaAssertionIssuer));

    const response = await request(app)
      .post("/api/commission/suspensions/start")
      .query({ tenantId: tenantB })
      .send({});
    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: "independent_finance_review_required" });

    const suspensions = await adminPool.query(
      `SELECT count(*)::int AS count
         FROM rinovyx_merchant_service_suspensions
        WHERE tenant_id = $1 AND lifted_at IS NULL`,
      [tenantB]
    );
    expect(suspensions.rows[0]!.count).toBe(0);
  });

  it("fails closed until verified receipt, financial snapshot and accepted agreement exist", async () => {
    const rateTenant = `rate-assessment-${randomUUID()}`;
    const campaignId = randomUUID();
    const orderId = randomUUID();
    const rateProductId = randomUUID();
    await adminPool.query(
      "INSERT INTO tenants (id, name, currency_code, currency_minor_unit_exponent) VALUES ($1, $2, 'USD', 2)",
      [rateTenant, "Evidence-gated commission assessment tenant"]
    );
    await adminPool.query(
      `INSERT INTO tenant_memberships (tenant_id, user_id, internal_user_id, role)
       VALUES ($1, $2::text, $2::uuid, 'owner')`,
      [rateTenant, adminUserId]
    );
    await adminPool.query(
      `INSERT INTO products (product_id, tenant_id, name, sku, price_minor_units)
       VALUES ($1::uuid, $2, 'Rate fixture product', $3, 10000)`,
      [rateProductId, rateTenant, "RTE" + randomUUID().replaceAll("-", "").slice(0, 10)]
    );
    await adminPool.query(
      `INSERT INTO marketing_campaigns
         (campaign_id, tenant_id, name, objective, channel, status, source_code)
       VALUES ($1::uuid, $2, 'Rate integration fixture', 'Evidence gate test', 'other', 'active', $3)`,
      [campaignId, rateTenant, "RATE" + randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()]
    );
    const fixtureClient = await adminPool.connect();
    try {
      await fixtureClient.query("BEGIN");
      await fixtureClient.query(
        `INSERT INTO orders
           (order_id, tenant_id, status, currency_code, currency_minor_unit_exponent,
            subtotal_minor_units, total_minor_units, campaign_id)
         VALUES ($1::uuid, $2, 'draft', 'USD', 2, 10000, 10000, $3::uuid)`,
        [orderId, rateTenant, campaignId]
      );
      await fixtureClient.query(
        `INSERT INTO order_items
           (order_item_id, tenant_id, order_id, product_id, product_name_snapshot,
            sku_snapshot, quantity, unit_price_minor_units, line_total_minor_units,
            currency_code, currency_minor_unit_exponent)
         VALUES ($1::uuid, $2, $3::uuid, $4::uuid, 'Rate fixture product',
                 NULL, 1, 10000, 10000, 'USD', 2)`,
        [randomUUID(), rateTenant, orderId, rateProductId]
      );
      await fixtureClient.query(
        `UPDATE orders SET status = 'confirmed', confirmed_at = now()
          WHERE tenant_id = $1 AND order_id = $2::uuid`,
        [rateTenant, orderId]
      );
      await fixtureClient.query(
        `UPDATE orders SET status = 'fulfilled', fulfilled_at = now()
          WHERE tenant_id = $1 AND order_id = $2::uuid`,
        [rateTenant, orderId]
      );
      await fixtureClient.query("COMMIT");
    } catch (error) {
      await fixtureClient.query("ROLLBACK");
      throw error;
    } finally {
      fixtureClient.release();
    }

    const owner = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-rate-owner",
      userId: adminUserId
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = owner;
      next();
    });
    app.use(express.json());
    app.use("/api", createRinovyxAuthenticatedApiRouter(appPool, testPlatformFinanceMfaPolicy, undefined, financePool, financeMfaAssertionIssuer));

    const withoutRate = await request(app)
      .post(`/api/commission/orders/${orderId}/assess`)
      .query({ tenantId: rateTenant })
      .send({ salePaymentConfirmed: true });
    expect(withoutRate.status).toBe(409);
    expect(withoutRate.body).toEqual({ error: "commission_assessment_evidence_not_ready" });

    // A configured rate alone cannot bypass receipt, financial-snapshot and agreement gates.
    await adminPool.query(
      `INSERT INTO rinovyx_store_commission_rate_rules
         (rate_rule_id, tenant_id, version, rate_bps, effective_at, created_by_user_id, reason)
       VALUES ($1::uuid, $2, 1, 500, now() - interval '1 day', $3::uuid, 'Synthetic integration fixture')`,
      [randomUUID(), rateTenant, adminUserId]
    );
    const withRateOnly = await request(app)
      .post(`/api/commission/orders/${orderId}/assess`)
      .query({ tenantId: rateTenant })
      .send({ salePaymentConfirmed: true });
    expect(withRateOnly.status).toBe(409);
    expect(withRateOnly.body).toEqual({ error: "commission_assessment_evidence_not_ready" });

    const noAssessment = await adminPool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM rinovyx_commission_assessments WHERE tenant_id = $1 AND order_id = $2::uuid",
      [rateTenant, orderId]
    );
    expect(noAssessment.rows[0]!.count).toBe(0);
    const noCommissionLedger = await adminPool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM rinovyx_financial_ledger WHERE tenant_id = $1 AND entry_type = 'commission_assessed'",
      [rateTenant]
    );
    expect(noCommissionLedger.rows[0]!.count).toBe(0);
  });


  it("posts an approved commission adjustment once and carries its credit into a future statement", async () => {
    const submitterId = randomUUID();
    const proposerId = randomUUID();
    await adminPool.query("INSERT INTO users (id) VALUES ($1), ($2)", [submitterId, proposerId]);
    await adminPool.query(
      `INSERT INTO tenant_memberships (tenant_id, user_id, internal_user_id, role)
       VALUES ($1, $2::text, $2::uuid, 'manager'),
              ($1, $3::text, $3::uuid, 'manager')`,
      [tenantA, submitterId, proposerId]
    );
    const campaignId = randomUUID();
    await adminPool.query(
      `INSERT INTO marketing_campaigns
         (campaign_id, tenant_id, name, objective, channel, status, source_code)
       VALUES ($1::uuid, $2, 'Adjustment integration fixture', 'RLS adjustment test', 'other', 'draft', $3)`,
      [campaignId, tenantA, "ADJ" + randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()]
    );
    const disputedAssessmentId = randomUUID();
    const disputedOrderId = randomUUID();
    const futureAssessmentId = randomUUID();
    const futureOrderId = randomUUID();
    const nextAssessmentId = randomUUID();
    const nextOrderId = randomUUID();
    await adminPool.query(
      `INSERT INTO orders
         (order_id, tenant_id, status, currency_code, currency_minor_unit_exponent,
          subtotal_minor_units, total_minor_units, confirmed_at, fulfilled_at, campaign_id)
       VALUES ($1::uuid, $2, 'fulfilled', 'USD', 2, 0, 0, now(), now(), $3::uuid),
              ($4::uuid, $2, 'fulfilled', 'USD', 2, 0, 0, now(), now(), $3::uuid),
              ($5::uuid, $2, 'fulfilled', 'USD', 2, 0, 0, now(), now(), $3::uuid)`,
      [disputedOrderId, tenantA, campaignId, futureOrderId, nextOrderId]
    );
    const disputedStatementId = randomUUID();
    await adminPool.query(
      `INSERT INTO rinovyx_daily_settlement_statements
         (statement_id, tenant_id, settlement_date, currency_code,
          currency_minor_unit_exponent, gross_commission_minor_units,
          amount_due_minor_units, state, closed_at)
       VALUES ($1::uuid, $2, '2026-12-03', 'USD', 2, 800, 800, 'closed', now())`,
      [disputedStatementId, tenantA]
    );
    await adminPool.query(
      `INSERT INTO rinovyx_commission_assessments
         (assessment_id, tenant_id, order_id, campaign_id, currency_code,
          currency_minor_unit_exponent, commissionable_merchandise_minor_units, rate_bps,
          commission_minor_units, settlement_date, state)
       VALUES ($1::uuid, $2, $3::uuid, $4::uuid, 'USD', 2, 16000, 500, 800, '2026-12-03', 'payable'),
              ($5::uuid, $2, $6::uuid, $4::uuid, 'USD', 2, 10000, 500, 500, '2026-12-04', 'payable'),
              ($7::uuid, $2, $8::uuid, $4::uuid, 'USD', 2, 4000, 500, 200, '2026-12-05', 'payable')`,
      [disputedAssessmentId, tenantA, disputedOrderId, campaignId, futureAssessmentId, futureOrderId, nextAssessmentId, nextOrderId]
    );

    await adminPool.query(
      `INSERT INTO rinovyx_daily_settlement_items
         (tenant_id, statement_id, assessment_id, amount_minor_units)
       VALUES ($1, $2::uuid, $3::uuid, 800)`,
      [tenantA, disputedStatementId, disputedAssessmentId]
    );

    const submitter = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test", audience: "infinyx-test",
      subject: "rinovyx-adjustment-dispute-submitter", userId: submitterId
    });
    const proposer = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test", audience: "infinyx-test",
      subject: "rinovyx-adjustment-proposer", userId: proposerId
    });
    const adjustmentSubmitterOwnerId = randomUUID();
    const adjustmentProposerOwnerId = randomUUID();
    const adjustmentReviewerOwnerId = randomUUID();
    await adminPool.query("INSERT INTO users (id) VALUES ($1), ($2), ($3)", [
      adjustmentSubmitterOwnerId, adjustmentProposerOwnerId, adjustmentReviewerOwnerId
    ]);
    await adminPool.query(
      `INSERT INTO tenant_memberships (tenant_id, user_id, internal_user_id, role)
       VALUES ($1, $2::text, $2::uuid, 'owner'),
              ($1, $3::text, $3::uuid, 'owner'),
              ($1, $4::text, $4::uuid, 'owner')`,
      [tenantA, adjustmentSubmitterOwnerId, adjustmentProposerOwnerId, adjustmentReviewerOwnerId]
    );
    const owner = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test", audience: "infinyx-test",
      subject: "rinovyx-adjustment-owner", userId: adminUserId
    });
    const adjustmentSubmitterOwner = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test", audience: "infinyx-test",
      subject: "rinovyx-adjustment-owner-submitter", userId: adjustmentSubmitterOwnerId
    });
    const adjustmentProposerOwner = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test", audience: "infinyx-test",
      subject: "rinovyx-adjustment-owner-proposer", userId: adjustmentProposerOwnerId
    });
    const adjustmentReviewerOwner = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test", audience: "infinyx-test",
      subject: "rinovyx-adjustment-owner-reviewer", userId: adjustmentReviewerOwnerId
    });
    const app = express();
    let currentPrincipal = submitter;
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = currentPrincipal;
      next();
    });
    app.use(express.json());
    app.use("/api", createRinovyxAuthenticatedApiRouter(appPool, testPlatformFinanceMfaPolicy, undefined, financePool, financeMfaAssertionIssuer));

    const deniedManagerDispute = await request(app)
      .post(`/api/commission/assessments/${disputedAssessmentId}/disputes`)
      .query({ tenantId: tenantA })
      .send({ reasonCode: "order_refunded", description: "The customer returned the order and the merchant confirmed a refund." });
    expect(deniedManagerDispute.status).toBe(404);

    currentPrincipal = adjustmentSubmitterOwner;
    const disputeResponse = await request(app)
      .post(`/api/commission/assessments/${disputedAssessmentId}/disputes`)
      .query({ tenantId: tenantA })
      .send({ reasonCode: "order_refunded", description: "The customer returned the order and the merchant confirmed a refund." });
    expect(disputeResponse.status).toBe(201);
    const disputeId = disputeResponse.body.disputeId as string;

    currentPrincipal = adjustmentReviewerOwner;
    const disputeReview = await request(app)
      .post(`/api/commission/disputes/${disputeId}/review`)
      .query({ tenantId: tenantA })
      .send({ decision: "approve", reason: "The refund evidence was independently reviewed by the owner." });
    expect(disputeReview.status).toBe(200);
    expect(disputeReview.body.financialAdjustmentPosted).toBe(false);

    currentPrincipal = proposer;
    const deniedProposal = await request(app)
      .post(`/api/commission/disputes/${disputeId}/adjustments`)
      .query({ tenantId: tenantA })
      .send({ amountMinorUnits: "800", reason: "Full commission credit for the verified returned order." });
    expect(deniedProposal.status).toBe(404);

    currentPrincipal = adjustmentProposerOwner;
    const proposal = await request(app)
      .post(`/api/commission/disputes/${disputeId}/adjustments`)
      .query({ tenantId: tenantA })
      .send({ amountMinorUnits: "800", reason: "Full commission credit for the verified returned order." });
    expect(proposal.status, JSON.stringify(proposal.body)).toBe(201);
    const adjustmentId = proposal.body.adjustmentId as string;

    // A different owner must approve and post; proposal self-approval is forbidden.
    currentPrincipal = adjustmentReviewerOwner;
    const approval = await request(app)
      .post(`/api/commission/adjustments/${adjustmentId}/approve`)
      .query({ tenantId: tenantA })
      .send({ reason: "The proposed amount is supported by the reviewed refund record." });
    expect(approval.status).toBe(200);
    expect(approval.body.financialLedgerChanged).toBe(false);

    const posting = await request(app)
      .post(`/api/commission/adjustments/${adjustmentId}/post`)
      .query({ tenantId: tenantA }).send({});
    expect(posting.status).toBe(200);
    expect(posting.body).toMatchObject({ state: "posted", financialLedgerChanged: true, statementBalanceChanged: false });
    const repeatedPosting = await request(app)
      .post(`/api/commission/adjustments/${adjustmentId}/post`)
      .query({ tenantId: tenantA }).send({});
    expect(repeatedPosting.status).toBe(200);
    expect(repeatedPosting.body.idempotent).toBe(true);
    const resolved = await adminPool.query<{ dispute_state: string; assessment_state: string }>(
      `SELECT d.state AS dispute_state, a.state AS assessment_state
         FROM rinovyx_commission_disputes d
         JOIN rinovyx_commission_assessments a
           ON a.tenant_id = d.tenant_id AND a.assessment_id = d.assessment_id
        WHERE d.tenant_id = $1 AND d.dispute_id = $2::uuid`,
      [tenantA, disputeId]
    );
    expect(resolved.rows[0]).toMatchObject({ dispute_state: "adjusted", assessment_state: "payable" });
    const releasedHold = await adminPool.query(
      `SELECT state, disputed_amount_minor_units::text AS disputed_amount_minor_units
         FROM rinovyx_daily_settlement_statements
        WHERE tenant_id = $1 AND statement_id = $2::uuid`,
      [tenantA, disputedStatementId]
    );
    expect(releasedHold.rows[0]).toEqual({
      state: "closed",
      disputed_amount_minor_units: "0"
    });

    const closed = await request(app)
      .post("/api/commission/settlements/close")
      .query({ tenantId: tenantA }).send({ settlementDate: "2026-12-04" });
    expect(closed.status).toBe(200);
    const statement = await adminPool.query<{
      gross_commission_minor_units: string; adjustment_minor_units: string;
      amount_due_minor_units: string; state: string;
    }>(
      `SELECT gross_commission_minor_units::text, adjustment_minor_units::text,
              amount_due_minor_units::text, state
         FROM rinovyx_daily_settlement_statements
        WHERE tenant_id = $1 AND settlement_date = '2026-12-04' AND currency_code = 'USD'`,
      [tenantA]
    );
    expect(statement.rows[0]).toMatchObject({
      gross_commission_minor_units: "500",
      adjustment_minor_units: "-500",
      amount_due_minor_units: "0",
      state: "closed"
    });
    const secondClosed = await request(app)
      .post("/api/commission/settlements/close")
      .query({ tenantId: tenantA }).send({ settlementDate: "2026-12-05" });
    expect(secondClosed.status).toBe(200);
    const secondStatement = await adminPool.query<{
      gross_commission_minor_units: string; adjustment_minor_units: string;
      amount_due_minor_units: string; state: string;
    }>(
      `SELECT gross_commission_minor_units::text, adjustment_minor_units::text,
              amount_due_minor_units::text, state
         FROM rinovyx_daily_settlement_statements
        WHERE tenant_id = $1 AND settlement_date = '2026-12-05' AND currency_code = 'USD'`,
      [tenantA]
    );
    expect(secondStatement.rows[0]).toMatchObject({
      gross_commission_minor_units: "200",
      adjustment_minor_units: "-200",
      amount_due_minor_units: "0",
      state: "closed"
    });
    const ledger = await adminPool.query<{ count: number; amount: string }>(
      `SELECT count(*)::int AS count, SUM(amount_minor_units)::text AS amount
         FROM rinovyx_financial_ledger
        WHERE tenant_id = $1 AND entry_type = 'commission_adjusted' AND reference_id = $2::uuid`,
      [tenantA, adjustmentId]
    );
    expect(ledger.rows[0]).toMatchObject({ count: 1, amount: "-800" });
    const allocation = await adminPool.query<{ total_allocated: string }>(
      `SELECT SUM(amount_minor_units)::text AS total_allocated
         FROM rinovyx_daily_settlement_adjustment_allocations
        WHERE tenant_id = $1 AND adjustment_id = $2::uuid`,
      [tenantA, adjustmentId]
    );
    expect(allocation.rows[0]?.total_allocated).toBe("700");
    const unallocated = await adminPool.query<{ remaining: string }>(
      `SELECT (a.amount_minor_units - COALESCE(SUM(x.amount_minor_units), 0))::text AS remaining
         FROM rinovyx_commission_adjustments a
         LEFT JOIN rinovyx_daily_settlement_adjustment_allocations x
           ON x.tenant_id = a.tenant_id AND x.adjustment_id = a.adjustment_id
        WHERE a.tenant_id = $1 AND a.adjustment_id = $2::uuid
        GROUP BY a.amount_minor_units`,
      [tenantA, adjustmentId]
    );
    expect(unallocated.rows[0]?.remaining).toBe("100");
    await expect(adminPool.query(
      `UPDATE rinovyx_commission_adjustments SET amount_minor_units = 1
        WHERE tenant_id = $1 AND adjustment_id = $2::uuid`,
      [tenantA, adjustmentId]
    )).rejects.toThrow(/adjustment terms are immutable/u);
    await expect(adminPool.query(
      `DELETE FROM rinovyx_daily_settlement_adjustment_allocations
        WHERE tenant_id = $1 AND adjustment_id = $2::uuid`,
      [tenantA, adjustmentId]
    )).rejects.toThrow(/allocations are immutable/u);
  });

  it("propagates an active tenant campaign source from lead to order and rejects another tenant's source", async () => {
    const attributionTenantId = await createIsolatedTenant("RINOVYX Attribution Tenant");
    const owner = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-attribution-owner",
      userId: adminUserId
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = owner;
      next();
    });
    app.use(express.json());
    app.use("/api", createRinovyxAuthenticatedApiRouter(appPool, testPlatformFinanceMfaPolicy, undefined, financePool, financeMfaAssertionIssuer));

    const campaignId = randomUUID();
    const secondCampaignId = randomUUID();
    const foreignCampaignId = randomUUID();
    const sourceCode = "ATTR" + randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase();
    const secondSourceCode = "ATTR" + randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase();
    const foreignSourceCode = "FOREIGN" + randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase();
    await adminPool.query(
      `INSERT INTO marketing_campaigns
         (campaign_id, tenant_id, name, objective, channel, status, source_code)
       VALUES ($1::uuid, $2, 'Attribution integration', 'Verify source to order', 'other', 'active', $3),
              ($4::uuid, $2, 'Second attribution integration', 'Verify customer reassignment', 'other', 'active', $5),
              ($6::uuid, $7, 'Foreign attribution integration', 'Reject cross-tenant source', 'other', 'active', $8)`,
      [campaignId, attributionTenantId, sourceCode, secondCampaignId, secondSourceCode,
        foreignCampaignId, tenantB, foreignSourceCode]
    );

    const productId = randomUUID();
    await adminPool.query(
      `INSERT INTO products (product_id, tenant_id, name, price_minor_units)
       VALUES ($1::uuid, $2, 'Attribution test product', 12500)`,
      [productId, attributionTenantId]
    );

    const lead = await request(app)
      .post("/api/store/customers")
      .query({ tenantId: attributionTenantId })
      .send({ recordType: "lead", name: "Campaign attributed lead", sourceCode });
    expect(lead.status, JSON.stringify(lead.body)).toBe(201);
    const customerId = lead.body.customerId as string;

    const order = await request(app)
      .post("/api/store/orders")
      .query({ tenantId: attributionTenantId })
      .send({ customerId, items: [{ productId, quantity: 1 }] });
    expect(order.status).toBe(201);

    const attribution = await adminPool.query<{
      customer_campaign_id: string | null;
      order_campaign_id: string | null;
    }>(
      `SELECT c.campaign_id::text AS customer_campaign_id,
              o.campaign_id::text AS order_campaign_id
         FROM customers c
         JOIN orders o ON o.tenant_id = c.tenant_id AND o.customer_id = c.customer_id
        WHERE c.tenant_id = $1 AND c.customer_id = $2::uuid`,
      [attributionTenantId, customerId]
    );
    expect(attribution.rows).toHaveLength(1);
    expect(attribution.rows[0]).toEqual({
      customer_campaign_id: campaignId,
      order_campaign_id: campaignId
    });

    const secondLead = await request(app)
      .post("/api/store/customers")
      .query({ tenantId: attributionTenantId })
      .send({ recordType: "lead", name: "Second campaign lead", sourceCode: secondSourceCode });
    expect(secondLead.status).toBe(201);
    const reassigned = await request(app)
      .patch(`/api/store/orders/${order.body.orderId}`)
      .query({ tenantId: attributionTenantId })
      .send({ customerId: secondLead.body.customerId });
    expect(reassigned.status).toBe(200);
    const reassignedAttribution = await adminPool.query<{
      customer_campaign_id: string | null;
      order_campaign_id: string | null;
    }>(
      `SELECT c.campaign_id::text AS customer_campaign_id,
              o.campaign_id::text AS order_campaign_id
         FROM customers c
         JOIN orders o ON o.tenant_id = c.tenant_id AND o.customer_id = c.customer_id
        WHERE c.tenant_id = $1 AND c.customer_id = $2::uuid`,
      [attributionTenantId, secondLead.body.customerId]
    );
    expect(reassignedAttribution.rows).toHaveLength(1);
    expect(reassignedAttribution.rows[0]).toEqual({
      customer_campaign_id: secondCampaignId,
      order_campaign_id: secondCampaignId
    });

    const crossTenant = await request(app)
      .post("/api/store/customers")
      .query({ tenantId: attributionTenantId })
      .send({ recordType: "lead", name: "Foreign source must fail", sourceCode: foreignSourceCode });
    expect(crossTenant.status).toBe(422);
    expect(crossTenant.body).toEqual({ error: "campaign_not_attributable" });
  });

  it("preserves campaign attribution but blocks commission until verified financial evidence is integrated", async () => {
    const revenueTenantId = await createIsolatedTenant("RINOVYX Revenue Flow Tenant");
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-revenue-flow-owner",
      userId: adminUserId
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createRinovyxStoreRouter(appPool));
    app.use(createRinovyxCustomerRouter(appPool));
    app.use(createRinovyxOrderRouter(appPool));
    app.use("/api", createRinovyxAuthenticatedApiRouter(appPool, testPlatformFinanceMfaPolicy, undefined, financePool, financeMfaAssertionIssuer));

    const createdCampaign = await request(app)
      .post("/api/marketing/campaigns").query({ tenantId: revenueTenantId })
      .send({ name: "Revenue flow campaign", objective: "Verify attributed sale and evidence gate", channel: "instagram" });
    expect(createdCampaign.status, JSON.stringify(createdCampaign.body)).toBe(201);
    const campaignId = createdCampaign.body.campaign.campaignId as string;
    const sourceCode = createdCampaign.body.campaign.sourceCode as string;

    const activated = await request(app)
      .patch(`/api/marketing/campaigns/${campaignId}`).query({ tenantId: revenueTenantId })
      .send({ status: "active" });
    expect(activated.status, JSON.stringify(activated.body)).toBe(200);

    const draft = await request(app)
      .post(`/api/marketing/campaigns/${campaignId}/generate-draft`).query({ tenantId: revenueTenantId })
      .send({});
    expect(draft.status, JSON.stringify(draft.body)).toBe(200);
    expect(draft.body.campaign.contentDraft).toEqual(expect.any(String));

    const product = await request(app).post("/store/products").query({ tenantId: revenueTenantId })
      .send({ name: "Revenue flow product", sku: `REV-${randomUUID()}`, price: "100.00" });
    expect(product.status, JSON.stringify(product.body)).toBe(201);
    const productId = product.body.productId as string;

    const lead = await request(app).post("/store/customers").query({ tenantId: revenueTenantId })
      .send({ recordType: "lead", name: "Campaign-attributed lead", sourceCode });
    expect(lead.status, JSON.stringify(lead.body)).toBe(201);
    const customerId = lead.body.customerId as string;

    const order = await request(app).post("/store/orders").query({ tenantId: revenueTenantId })
      .send({ customerId, items: [{ productId, quantity: 1 }] });
    expect(order.status, JSON.stringify(order.body)).toBe(201);
    const orderId = order.body.orderId as string;

    const confirmed = await request(app).post(`/store/orders/${orderId}/confirm`)
      .query({ tenantId: revenueTenantId }).send({});
    expect(confirmed.status).toBe(200);
    const fulfilled = await request(app).post(`/store/orders/${orderId}/fulfill`)
      .query({ tenantId: revenueTenantId }).send({});
    expect(fulfilled.status).toBe(200);

    const attribution = await adminPool.query(
      `SELECT c.campaign_id::text AS customer_campaign_id,
              o.campaign_id::text AS order_campaign_id
         FROM customers c
         JOIN orders o ON o.tenant_id = c.tenant_id AND o.customer_id = c.customer_id
        WHERE c.tenant_id = $1 AND c.customer_id = $2::uuid AND o.order_id = $3::uuid`,
      [revenueTenantId, customerId, orderId]
    );
    expect(attribution.rows).toEqual([{
      customer_campaign_id: campaignId,
      order_campaign_id: campaignId
    }]);

    const assessment = await request(app)
      .post(`/api/commission/orders/${orderId}/assess`).query({ tenantId: revenueTenantId })
      .send({ salePaymentConfirmed: true });
    expect(assessment.status).toBe(409);
    expect(assessment.body).toEqual({ error: "commission_assessment_evidence_not_ready" });

    const noAssessment = await adminPool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM rinovyx_commission_assessments WHERE tenant_id = $1 AND order_id = $2::uuid",
      [revenueTenantId, orderId]
    );
    expect(noAssessment.rows[0]!.count).toBe(0);
    const noLedger = await adminPool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM rinovyx_financial_ledger WHERE tenant_id = $1 AND reference_id = $2::uuid",
      [revenueTenantId, orderId]
    );
    expect(noLedger.rows[0]!.count).toBe(0);
  });


  it("requires independent finance review for suspension requests in V0.1", async () => {
    const owner = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-suspension-review-gate",
      userId: adminUserId
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = owner;
      next();
    });
    app.use(express.json());
    app.use("/api", createRinovyxAuthenticatedApiRouter(appPool, testPlatformFinanceMfaPolicy, undefined, financePool, financeMfaAssertionIssuer));

    const response = await request(app)
      .post("/api/commission/suspensions/start")
      .query({ tenantId: tenantA })
      .send({});
    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: "independent_finance_review_required" });

    const reactivation = await request(app)
      .post("/api/commission/suspensions/reactivate")
      .query({ tenantId: tenantA })
      .send({});
    expect(reactivation.status).toBe(409);
    expect(reactivation.body).toEqual({ error: "independent_finance_review_required" });

    const suspensions = await adminPool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM rinovyx_merchant_service_suspensions WHERE tenant_id = $1",
      [tenantA]
    );
    expect(suspensions.rows[0]!.count).toBe(0);
  });

  it("removes effective application EXECUTE on trusted upload state transitions", async () => {
    const privileges = await adminPool.query<{
      app_product_transition: boolean;
      app_buyer_receipt_transition: boolean;
      test_role_product_transition: boolean;
      test_role_buyer_receipt_transition: boolean;
    }>(`
      SELECT
        has_function_privilege(
          'infinyx_app',
          'public.rinovyx_transition_product_image_scan(text, uuid, varchar)'::regprocedure,
          'EXECUTE'
        ) AS app_product_transition,
        has_function_privilege(
          'infinyx_app',
          'public.rinovyx_buyer_record_clean_receipt(bytea, uuid, varchar, char, varchar, bigint, uuid)'::regprocedure,
          'EXECUTE'
        ) AS app_buyer_receipt_transition,
        has_function_privilege(
          $1::name,
          'public.rinovyx_transition_product_image_scan(text, uuid, varchar)'::regprocedure,
          'EXECUTE'
        ) AS test_role_product_transition,
        has_function_privilege(
          $1::name,
          'public.rinovyx_buyer_record_clean_receipt(bytea, uuid, varchar, char, varchar, bigint, uuid)'::regprocedure,
          'EXECUTE'
        ) AS test_role_buyer_receipt_transition
    `, [roleName]);

    expect(privileges.rows[0]).toEqual({
      app_product_transition: false,
      app_buyer_receipt_transition: false,
      test_role_product_transition: false,
      test_role_buyer_receipt_transition: false
    });
  });

  it("denies direct SQL attempts by the tenant application role to forge clean uploads", async () => {
    await expect(appPool.query(
      "SELECT public.rinovyx_transition_product_image_scan($1, $2::uuid, 'clean')",
      [tenantA, randomUUID()]
    )).rejects.toThrow(/permission denied/i);

    await expect(appPool.query(
      "SELECT public.rinovyx_buyer_record_clean_receipt($1::bytea, $2::uuid, $3, $4, $5, $6::bigint, $7::uuid)",
      [Buffer.alloc(32, 1), randomUUID(), randomUUID(), "a".repeat(64), "image/png", 128, randomUUID()]
    )).rejects.toThrow(/permission denied/i);
  });

});
