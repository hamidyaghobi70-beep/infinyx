import { createHmac, randomBytes, randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Pool } from "pg";
import { CoreEngine } from "../../src/core/core-engine.js";
import { createRinovyxOrderInventoryCapability } from "../../src/core/rinovyx-order-inventory-capability.js";
import { createRinovyxOrderReadCapability } from "../../src/core/rinovyx-order-read-capability.js";
import { createRinovyxOrderDraftCapability } from "../../src/core/rinovyx-order-draft-capability.js";
import { createRinovyxOrderPaymentReceiptCapability } from "../../src/core/rinovyx-order-payment-receipt-capability.js";
import { createRinovyxOrderCaseCapability } from "../../src/core/rinovyx-order-case-capability.js";
import { createRinovyxSellerStoreCapability } from "../../src/core/rinovyx-seller-store-capability.js";
import { createRinovyxCustomerReadCapability } from "../../src/core/rinovyx-customer-read-capability.js";
import { createRinovyxCustomerWriteCapability } from "../../src/core/rinovyx-customer-write-capability.js";
import { createRinovyxFollowUpCapability } from "../../src/core/rinovyx-follow-up-capability.js";
import { createRinovyxGrowthReadCapability } from "../../src/core/rinovyx-growth-read-capability.js";
import { createRinovyxDashboardReadCapability } from "../../src/core/rinovyx-dashboard-read-capability.js";
import { createRinovyxBusinessReadinessModules } from "../../src/core/rinovyx-business-readiness-modules.js";
import { createRinovyxOrderStateTransitionCapability } from "../../src/core/rinovyx-order-state-transition-capability.js";
import { createRinovyxOrderFulfillmentCapability } from "../../src/core/rinovyx-order-fulfillment-capability.js";
import { createPostgresPool } from "../../src/persistence/postgres-pool.js";
import { assertRinovyxSchemaReady } from "../../src/persistence/rinovyx-schema-readiness.js";
import { createTenantSqlPool } from "../../src/persistence/postgres-pool-adapter.js";
import {
  MerchantSuspendedError,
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
import { createRinovyxFulfillmentRouter } from "../../src/api/rinovyx-fulfillment-router.js";
import { createRinovyxDashboardRouter } from "../../src/api/rinovyx-dashboard-router.js";
import { createRinovyxPublicStorefrontRouter } from "../../src/api/rinovyx-public-storefront-router.js";
import { createRinovyxAuthenticatedApiRouter } from "../../src/api/rinovyx-authenticated-router.js";
import { listActiveUserWorkspaces } from "../../src/persistence/workspace-directory.js";

const testPlatformFinanceMfaPolicy = {
  requiredAcr: "urn:rinovyx:loa:2",
  requiredAmr: "otp",
  maxAgeSeconds: 300
};
const databaseUrl = process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe = describe.skipIf(!databaseUrl);
const originalPilotStoreIds = process.env.RINOVYX_PILOT_STORE_IDS;

postgresDescribe("PostgreSQL tenant RLS integration", () => {
  let adminPool: Pool;
  let appPool: Pool;
  let roleName: string;
  let tenantA: string;
  let tenantB: string;
  let tenantC: string;
  let tenantD: string;
  let userId: string;
  let directoryUserId: string;
  let adminUserId: string;
  let targetUserId: string;
  let targetMembershipId: string;
  let sharedOrderCore: CoreEngine | undefined;
  let sharedOrderReadCapability: ReturnType<typeof createRinovyxOrderReadCapability>;
  let sharedOrderDraftCapability: ReturnType<typeof createRinovyxOrderDraftCapability>;
  let sharedOrderPaymentReceiptCapability: ReturnType<typeof createRinovyxOrderPaymentReceiptCapability>;
  let sharedOrderCaseCapability: ReturnType<typeof createRinovyxOrderCaseCapability>;
  let sharedSellerStoreCapability: ReturnType<typeof createRinovyxSellerStoreCapability>;
  let sharedCustomerReadCapability: ReturnType<typeof createRinovyxCustomerReadCapability>;
  let sharedCustomerWriteCapability: ReturnType<typeof createRinovyxCustomerWriteCapability>;
  let sharedFollowUpCapability: ReturnType<typeof createRinovyxFollowUpCapability>;
  let sharedGrowthReadCapability: ReturnType<typeof createRinovyxGrowthReadCapability>;
  let sharedDashboardReadCapability: ReturnType<typeof createRinovyxDashboardReadCapability>;
  let sharedOrderInventoryCapability: ReturnType<typeof createRinovyxOrderInventoryCapability>;
  let sharedOrderStateTransitionCapability: ReturnType<typeof createRinovyxOrderStateTransitionCapability>;
  let sharedOrderFulfillmentCapability: ReturnType<typeof createRinovyxOrderFulfillmentCapability>;

  const createAuthenticatedApiRouter = () => createRinovyxAuthenticatedApiRouter(
    appPool, testPlatformFinanceMfaPolicy,
    undefined, sharedSellerStoreCapability.port,
    sharedOrderReadCapability.port,
    sharedOrderDraftCapability.port,
    sharedOrderFulfillmentCapability.port,
    sharedOrderInventoryCapability.port,
    undefined, undefined, undefined, sharedOrderPaymentReceiptCapability.port,
    sharedOrderStateTransitionCapability.port,
    sharedOrderCaseCapability.port,
    sharedCustomerReadCapability.port,
    sharedCustomerWriteCapability.port,
    sharedFollowUpCapability.port,
    sharedGrowthReadCapability.port,
    sharedDashboardReadCapability.port
  );



  it("keeps private product image metadata tenant-forced with least-privilege app grants", async () => {
    const result = await adminPool.query<{
      rls_enabled: boolean;
      rls_forced: boolean;
      can_select: boolean;
      can_insert: boolean;
      can_update: boolean;
      can_delete: boolean;
    }>(
      `SELECT relation.relrowsecurity AS rls_enabled,
              relation.relforcerowsecurity AS rls_forced,
              has_table_privilege('infinyx_app', relation.oid, 'SELECT') AS can_select,
              has_table_privilege('infinyx_app', relation.oid, 'INSERT') AS can_insert,
              has_table_privilege('infinyx_app', relation.oid, 'UPDATE') AS can_update,
              has_table_privilege('infinyx_app', relation.oid, 'DELETE') AS can_delete
         FROM pg_class relation
        WHERE relation.oid = 'public.rinovyx_private_product_images'::regclass`
    );
    expect(result.rows).toEqual([{
      rls_enabled: true,
      rls_forced: true,
      can_select: true,
      can_insert: true,
      can_update: true,
      can_delete: false
    }]);
  });

  it("binds private product image metadata policies to the transaction tenant context", async () => {
    const result = await adminPool.query<{
      command: string;
      using_expression: string | null;
      check_expression: string | null;
    }>(
      `SELECT cmd AS command, qual AS using_expression, with_check AS check_expression
         FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'rinovyx_private_product_images'
          AND policyname = 'rinovyx_private_product_images_tenant_scope'`
    );
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]!.command).toBe("ALL");
    expect(result.rows[0]!.using_expression).toContain("app.tenant_id");
    expect(result.rows[0]!.check_expression).toContain("app.tenant_id");
  });


  it("uploads, verifies, replaces and serves private product images only through the tenant API", async () => {
    const productId = randomUUID();
    const imageOtherTenantId = `tenant-private-image-${randomUUID()}`;
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: `rinovyx-private-image-${adminUserId}`,
      userId: adminUserId
    });
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==",
      "base64"
    );
    const objects = new Map<string, { bytes: Buffer; contentType: string; cacheControl: string }>();
    const deletedKeys: string[] = [];
    let mismatchNextHeadResponse = false;
    let oversizedNextGetResponse = false;
    let corruptedNextGetResponse = false;
    const previousEnvironment = {
      endpoint: process.env.RINOVYX_OBJECT_STORAGE_ENDPOINT,
      bucket: process.env.RINOVYX_OBJECT_STORAGE_BUCKET,
      accessKeyId: process.env.RINOVYX_OBJECT_STORAGE_ACCESS_KEY_ID,
      secretAccessKey: process.env.RINOVYX_OBJECT_STORAGE_SECRET_ACCESS_KEY,
      region: process.env.RINOVYX_OBJECT_STORAGE_REGION,
      privateBucketConfirmed: process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED
    };
    const storageEnvironment = {
      RINOVYX_OBJECT_STORAGE_ENDPOINT: "https://storage.example.test",
      RINOVYX_OBJECT_STORAGE_BUCKET: "private-assets",
      RINOVYX_OBJECT_STORAGE_ACCESS_KEY_ID: "integration-access",
      RINOVYX_OBJECT_STORAGE_SECRET_ACCESS_KEY: "integration-secret",
      RINOVYX_OBJECT_STORAGE_REGION: "eu-central-1",
      RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED: "true"
    };

    await adminPool.query(
      `INSERT INTO products
         (product_id, tenant_id, name, price_minor_units, category_code,
          availability_status, stock_quantity)
       VALUES ($1::uuid, $2, 'Private Image Integration Product', 1000,
               'apparel_bags_shoes', 'active', 1)`,
      [productId, tenantA]
    );
    await adminPool.query(
      `INSERT INTO tenants (id, name, currency_code, currency_minor_unit_exponent)
       VALUES ($1, 'Private Image Isolation Tenant', 'USD', 2)`,
      [imageOtherTenantId]
    );
    await adminPool.query(
      `INSERT INTO tenant_memberships (tenant_id, user_id, internal_user_id, role)
       VALUES ($1, $2::text, $2::uuid, 'owner')`,
      [imageOtherTenantId, adminUserId]
    );
    Object.assign(process.env, storageEnvironment);

    const fakeFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
      const objectKey = url.pathname.split("/").slice(2).map(decodeURIComponent).join("/");
      const method = init?.method ?? "GET";
      if (method === "PUT") {
        const body = init?.body;
        if (!(body instanceof Uint8Array)) throw new Error("Expected server-proxied Uint8Array upload.");
        const headers = new Headers(init?.headers);
        objects.set(objectKey, {
          bytes: Buffer.from(body),
          contentType: headers.get("content-type") ?? "",
          cacheControl: headers.get("cache-control") ?? ""
        });
        return new Response(null, { status: 200 });
      }
      if (method === "HEAD") {
        const object = objects.get(objectKey);
        if (!object) return new Response(null, { status: 404 });
        const headers = new Headers({
          "content-length": String(object.bytes.length),
          "content-type": object.contentType,
          "cache-control": object.cacheControl
        });
        if (mismatchNextHeadResponse) {
          mismatchNextHeadResponse = false;
          headers.set("content-type", "text/html");
        }
        return new Response(null, { status: 200, headers });
      }
      if (method === "GET") {
        const object = objects.get(objectKey);
        if (!object) return new Response(null, { status: 404 });
        const headers = {
          "content-length": String(object.bytes.length),
          "content-type": object.contentType,
          "cache-control": object.cacheControl
        };
        if (oversizedNextGetResponse) {
          oversizedNextGetResponse = false;
          return new Response(Buffer.concat([object.bytes, Buffer.alloc(1024)]), { status: 200, headers });
        }
        if (corruptedNextGetResponse) {
          corruptedNextGetResponse = false;
          const corrupted = Buffer.from(object.bytes);
          corrupted[corrupted.length - 1] ^= 0xff;
          return new Response(corrupted, { status: 200, headers });
        }
        return new Response(object.bytes, { status: 200, headers });
      }
      if (method === "DELETE") {
        deletedKeys.push(objectKey);
        objects.delete(objectKey);
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected private object storage method: ${method}`);
    });

    vi.stubGlobal("fetch", fakeFetch);
    try {
      const app = express();
      app.use((_request, response, next) => {
        response.locals.authenticatedPrincipal = principal;
        next();
      });
      app.use(express.json());
      app.use(createRinovyxStoreRouter(appPool, sharedSellerStoreCapability.port));

      const upload = () => request(app)
        .post(`/store/products/${productId}/image`)
        .query({ tenantId: tenantA })
        .set("Content-Type", "image/png")
        .send(png);

      const firstUpload = await upload();
      expect(firstUpload.status, JSON.stringify(firstUpload.body)).toBe(200);
      expect(firstUpload.body).toEqual({ status: "ready", contentType: "image/png", byteSize: png.length });
      expect(fakeFetch.mock.calls.map(call => call[1]?.method)).toEqual(["PUT", "HEAD"]);

      const firstRow = await adminPool.query<{ object_key: string; sha256: Buffer }>(
        `SELECT object_key, sha256 FROM rinovyx_private_product_images
          WHERE tenant_id = $1 AND product_id = $2::uuid`,
        [tenantA, productId]
      );
      expect(firstRow.rows).toHaveLength(1);
      expect(firstRow.rows[0]!.object_key).toMatch(/^product-images\/[0-9a-f-]{36}$/u);
      expect(firstRow.rows[0]!.sha256).toHaveLength(32);
      expect(objects.has(firstRow.rows[0]!.object_key)).toBe(true);

      const secondUpload = await upload();
      expect(secondUpload.status, JSON.stringify(secondUpload.body)).toBe(200);
      const secondRow = await adminPool.query<{ object_key: string }>(
        `SELECT object_key FROM rinovyx_private_product_images
          WHERE tenant_id = $1 AND product_id = $2::uuid`,
        [tenantA, productId]
      );
      expect(secondRow.rows).toHaveLength(1);
      expect(secondRow.rows[0]!.object_key).not.toBe(firstRow.rows[0]!.object_key);
      expect(deletedKeys).toEqual([firstRow.rows[0]!.object_key]);
      expect(objects.has(firstRow.rows[0]!.object_key)).toBe(false);

      mismatchNextHeadResponse = true;
      const rejectedReplacement = await upload();
      expect(rejectedReplacement.status).toBe(503);
      const afterRejectedReplacement = await adminPool.query<{ object_key: string }>(
        `SELECT object_key FROM rinovyx_private_product_images
          WHERE tenant_id = $1 AND product_id = $2::uuid`,
        [tenantA, productId]
      );
      expect(afterRejectedReplacement.rows).toEqual(secondRow.rows);
      expect(objects.has(secondRow.rows[0]!.object_key)).toBe(true);
      expect(deletedKeys).toHaveLength(2);
      expect(deletedKeys[1]).not.toBe(secondRow.rows[0]!.object_key);
      expect(objects.has(deletedKeys[1]!)).toBe(false);

      oversizedNextGetResponse = true;
      const oversizedRead = await request(app)
        .get(`/store/products/${productId}/image`)
        .query({ tenantId: tenantA });
      expect(oversizedRead.status).toBe(503);
      expect(oversizedRead.body).toEqual({ error: "private_product_image_read_unavailable" });

      corruptedNextGetResponse = true;
      const corruptedRead = await request(app)
        .get(`/store/products/${productId}/image`)
        .query({ tenantId: tenantA });
      expect(corruptedRead.status).toBe(503);
      expect(corruptedRead.body).toEqual({ error: "private_product_image_read_unavailable" });

      const read = await request(app)
        .get(`/store/products/${productId}/image`)
        .query({ tenantId: tenantA });
      expect(read.status).toBe(200);
      expect(Buffer.isBuffer(read.body)).toBe(true);
      expect(read.body.equals(png)).toBe(true);
      expect(read.headers["content-type"]).toContain("image/png");
      expect(read.headers["cache-control"]).toContain("no-store");
      expect(read.headers["x-content-type-options"]).toBe("nosniff");
      expect(read.headers["content-security-policy"]).toContain("sandbox");
      expect(read.text ?? "").not.toContain("X-Amz-Signature");

      const crossTenantRead = await request(app)
        .get(`/store/products/${productId}/image`)
        .query({ tenantId: imageOtherTenantId });
      const crossTenantUpload = await request(app)
        .post(`/store/products/${productId}/image`)
        .query({ tenantId: imageOtherTenantId })
        .set("Content-Type", "image/png")
        .send(png);
      expect(crossTenantRead.status).toBe(404);
      expect(crossTenantRead.body).toEqual({ error: "product_image_not_found" });
      expect(crossTenantUpload.status).toBe(404);
      expect(crossTenantUpload.body).toEqual({ error: "product_not_found" });
      expect(fakeFetch.mock.calls.map(call => call[1]?.method)).toEqual(["PUT", "HEAD", "PUT", "HEAD", "DELETE", "PUT", "HEAD", "DELETE", "GET", "GET", "GET"]);
    } finally {
      vi.unstubAllGlobals();
      await adminPool.query(
        "DELETE FROM products WHERE tenant_id = $1 AND product_id = $2::uuid",
        [tenantA, productId]
      );
      for (const [key, value] of Object.entries(previousEnvironment)) {
        const environmentKey = ({
          endpoint: "RINOVYX_OBJECT_STORAGE_ENDPOINT",
          bucket: "RINOVYX_OBJECT_STORAGE_BUCKET",
          accessKeyId: "RINOVYX_OBJECT_STORAGE_ACCESS_KEY_ID",
          secretAccessKey: "RINOVYX_OBJECT_STORAGE_SECRET_ACCESS_KEY",
          region: "RINOVYX_OBJECT_STORAGE_REGION",
          privateBucketConfirmed: "RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED"
        } as const)[key as keyof typeof previousEnvironment];
        if (value === undefined) delete process.env[environmentKey];
        else process.env[environmentKey] = value;
      }
    }
  });

  it("keeps the commission suspension outbox tenant-forced and dormant for the app role", async () => {
    const result = await adminPool.query<{
      rls_enabled: boolean;
      rls_forced: boolean;
      can_insert: boolean;
      can_select: boolean;
      can_update: boolean;
      can_delete: boolean;
    }>(
      `SELECT relation.relrowsecurity AS rls_enabled,
              relation.relforcerowsecurity AS rls_forced,
              has_table_privilege('infinyx_app', relation.oid, 'INSERT') AS can_insert,
              has_table_privilege('infinyx_app', relation.oid, 'SELECT') AS can_select,
              has_table_privilege('infinyx_app', relation.oid, 'UPDATE') AS can_update,
              has_table_privilege('infinyx_app', relation.oid, 'DELETE') AS can_delete
         FROM pg_class relation
        WHERE relation.oid = 'public.rinovyx_commission_suspension_outbox'::regclass`
    );
    expect(result.rows).toEqual([{
      rls_enabled: true,
      rls_forced: true,
      can_insert: true,
      can_select: false,
      can_update: false,
      can_delete: false
    }]);
  });

  it("binds commission suspension outbox row security to the active tenant context", async () => {
    const result = await adminPool.query<{
      policy_name: string;
      command: string;
      using_expression: string | null;
      check_expression: string | null;
    }>(
      `SELECT
         policyname AS policy_name,
         cmd AS command,
         qual AS using_expression,
         with_check AS check_expression
       FROM pg_policies
       WHERE schemaname = 'public'
         AND tablename = 'rinovyx_commission_suspension_outbox'
         AND policyname = 'rinovyx_commission_suspension_outbox_tenant_scope'`
    );

    expect(result.rows).toHaveLength(1);
    const [policy] = result.rows;
    expect(policy.command).toBe("ALL");
    expect(policy.using_expression).toContain("tenant_id");
    expect(policy.using_expression).toContain("current_setting");
    expect(policy.using_expression).toContain("app.tenant_id");
    expect(policy.check_expression).toContain("tenant_id");
    expect(policy.check_expression).toContain("current_setting");
    expect(policy.check_expression).toContain("app.tenant_id");
  });

  it("keeps suspension outbox lifecycle functions invoker-only and non-executable by PUBLIC or the app role", async () => {
    const result = await adminPool.query<{
      proname: string;
      owner_name: string;
      app_is_owner: boolean;
      app_is_owner_member: boolean;
      security_definer: boolean;
      app_can_execute: boolean;
      public_can_execute: boolean;
      app_is_superuser: boolean;
      app_bypasses_rls: boolean;
    }>(
      `SELECT
         procedure.proname,
         owner_role.rolname AS owner_name,
         procedure.proowner = app_role.oid AS app_is_owner,
         pg_has_role(app_role.oid, procedure.proowner, 'MEMBER') AS app_is_owner_member,
         procedure.prosecdef AS security_definer,
         has_function_privilege(app_role.oid, procedure.oid, 'EXECUTE') AS app_can_execute,
         EXISTS (
           SELECT 1
             FROM aclexplode(COALESCE(
               procedure.proacl,
               acldefault('f', procedure.proowner)
             )) AS privilege
            WHERE privilege.grantee = 0
              AND privilege.privilege_type = 'EXECUTE'
         ) AS public_can_execute,
         app_role.rolsuper AS app_is_superuser,
         app_role.rolbypassrls AS app_bypasses_rls
       FROM pg_proc AS procedure
       JOIN pg_namespace AS namespace
         ON namespace.oid = procedure.pronamespace
       JOIN pg_roles AS owner_role
         ON owner_role.oid = procedure.proowner
       CROSS JOIN pg_roles AS app_role
       WHERE namespace.nspname = 'public'
         AND app_role.rolname = 'infinyx_app'
         AND (
           (procedure.proname = 'claim_rinovyx_commission_suspension_outbox'
             AND pg_get_function_identity_arguments(procedure.oid) = 'p_tenant_id text, p_worker_id text, p_batch_size integer, p_lease_seconds integer')
           OR
           (procedure.proname = 'recover_expired_rinovyx_commission_suspension_outbox'
             AND pg_get_function_identity_arguments(procedure.oid) = 'p_tenant_id text, p_batch_size integer')
           OR
           (procedure.proname = 'transition_rinovyx_commission_suspension_outbox_lease'
             AND pg_get_function_identity_arguments(procedure.oid) = 'p_tenant_id text, p_job_id uuid, p_worker_id text, p_lease_token uuid, p_action text, p_lease_seconds integer, p_retry_at timestamp with time zone, p_error_code text')
         )
       ORDER BY procedure.proname`
    );

    expect(result.rows).toHaveLength(3);
    for (const row of result.rows) {
      expect(row.app_is_owner).toBe(false);
      expect(row.app_is_owner_member).toBe(false);
      expect(row.security_definer).toBe(false);
      expect(row.app_can_execute).toBe(false);
      expect(row.public_can_execute).toBe(false);
      expect(row.app_is_superuser).toBe(false);
      expect(row.app_bypasses_rls).toBe(false);
      expect(row.owner_name).not.toBe("infinyx_app");
    }
    expect(result.rows.map(row => row.proname)).toEqual([
      "claim_rinovyx_commission_suspension_outbox",
      "recover_expired_rinovyx_commission_suspension_outbox",
      "transition_rinovyx_commission_suspension_outbox_lease"
    ]);
  });

  beforeAll(async () => {
    adminPool = new Pool({ connectionString: databaseUrl, ssl: false });
    roleName = `infinyx_test_${randomUUID().replaceAll("-", "")}`;
    const password = randomBytes(32).toString("hex");
    tenantA = `tenant-a-${randomUUID()}`;
    // The shared tenantA fixture exercises the pilot entitlement in this suite.
    // Keep the production/default Free limit covered by the focused unit tests.
    process.env.RINOVYX_PILOT_STORE_IDS = tenantA;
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
    await adminPool.query("GRANT SELECT, INSERT, UPDATE ON TABLE rinovyx_daily_settlement_statements TO " + roleName);
    await adminPool.query("GRANT SELECT, INSERT, UPDATE ON TABLE rinovyx_settlement_payment_submissions TO " + roleName);
    await adminPool.query("GRANT SELECT, INSERT, UPDATE ON TABLE rinovyx_merchant_service_suspensions TO " + roleName);
    await adminPool.query("GRANT INSERT ON TABLE rinovyx_financial_ledger TO " + roleName);
    await adminPool.query("GRANT SELECT, INSERT, UPDATE ON TABLE marketing_campaigns TO " + roleName);
    await adminPool.query("GRANT EXECUTE ON FUNCTION public.rinovyx_record_seller_campaign_acquisition(text, uuid, uuid) TO " + roleName);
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
              ($4, $2::text, $3::uuid, 'viewer', 1, 'active'),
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
    sharedOrderCore = new CoreEngine();
    sharedOrderReadCapability = createRinovyxOrderReadCapability();
    sharedOrderDraftCapability = createRinovyxOrderDraftCapability();
    sharedOrderPaymentReceiptCapability = createRinovyxOrderPaymentReceiptCapability();
    sharedOrderCaseCapability = createRinovyxOrderCaseCapability();
    sharedSellerStoreCapability = createRinovyxSellerStoreCapability();
    sharedCustomerReadCapability = createRinovyxCustomerReadCapability();
    sharedCustomerWriteCapability = createRinovyxCustomerWriteCapability();
    sharedFollowUpCapability = createRinovyxFollowUpCapability();
    sharedGrowthReadCapability = createRinovyxGrowthReadCapability();
    sharedDashboardReadCapability = createRinovyxDashboardReadCapability();
    sharedOrderInventoryCapability = createRinovyxOrderInventoryCapability();
    sharedOrderStateTransitionCapability = createRinovyxOrderStateTransitionCapability();
    sharedOrderFulfillmentCapability = createRinovyxOrderFulfillmentCapability(sharedOrderStateTransitionCapability.port);
    sharedOrderCore.register({
      id: "rinovyx-postgres-pool",
      version: "1.0.0",
      start: async () => undefined
    });
    for (const module of createRinovyxBusinessReadinessModules(appPool)) {
      sharedOrderCore.register(module);
    }
    sharedOrderCore.register(sharedOrderReadCapability.module);
    sharedOrderCore.register(sharedOrderDraftCapability.module);
    sharedOrderCore.register(sharedOrderPaymentReceiptCapability.module);
    sharedOrderCore.register(sharedOrderCaseCapability.module);
    sharedOrderCore.register(sharedSellerStoreCapability.module);
    sharedOrderCore.register(sharedCustomerReadCapability.module);
    sharedOrderCore.register(sharedCustomerWriteCapability.module);
    sharedOrderCore.register(sharedFollowUpCapability.module);
    sharedOrderCore.register(sharedGrowthReadCapability.module);
    sharedOrderCore.register(sharedDashboardReadCapability.module);
    sharedOrderCore.register(sharedOrderInventoryCapability.module);
    sharedOrderCore.register(sharedOrderStateTransitionCapability.module);
    sharedOrderCore.register(sharedOrderFulfillmentCapability.module);
    await sharedOrderCore.initialize();
    await sharedOrderCore.start();
    await expect(appPool.query("SELECT user_id FROM platform_staff_accounts"))
      .rejects.toThrow(/permission denied/i);
  }, 30_000);

  afterAll(async () => {
    await sharedOrderCore?.stop();
    if (originalPilotStoreIds === undefined) delete process.env.RINOVYX_PILOT_STORE_IDS;
    else process.env.RINOVYX_PILOT_STORE_IDS = originalPilotStoreIds;
    await appPool?.end();
    if (adminPool) {
      // Tenant and governance fixtures are intentionally retained in the
      // disposable CI database; database triggers enforce append-only history.
      if (roleName) {
        await adminPool.query("DROP OWNED BY " + roleName);
        await adminPool.query("DROP ROLE " + roleName);
      }
      await adminPool.end();
    }
  });

  it("confirms all required private-pilot tables exist after migrations", async () => {
    await expect(assertRinovyxSchemaReady(adminPool)).resolves.toBeUndefined();
  });

  it("grants the application role append-only audit access without broad audit reads", async () => {
    const privileges = await adminPool.query<{
      can_insert: boolean;
      can_read_event_id: boolean;
      can_read_reason: boolean;
      can_update: boolean;
      can_delete: boolean;
    }>(`
      SELECT
        has_table_privilege('infinyx_app', 'public.security_audit_events', 'INSERT') AS can_insert,
        has_column_privilege('infinyx_app', 'public.security_audit_events', 'event_id', 'SELECT') AS can_read_event_id,
        has_column_privilege('infinyx_app', 'public.security_audit_events', 'reason_code', 'SELECT') AS can_read_reason,
        has_table_privilege('infinyx_app', 'public.security_audit_events', 'UPDATE') AS can_update,
        has_table_privilege('infinyx_app', 'public.security_audit_events', 'DELETE') AS can_delete
    `);
    expect(privileges.rows).toEqual([{
      can_insert: true,
      can_read_event_id: true,
      can_read_reason: false,
      can_update: false,
      can_delete: false
    }]);
  });

  it("records consented public growth visits over HTTP through the app role without weakening tenant RLS", async () => {
    const slug = `growth-${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    const linkId = randomUUID();
    const linkCode = randomBytes(12).toString("hex").toUpperCase();
    const rawVisitorKey = randomBytes(32).toString("base64url");
    const firstEventId = randomUUID();
    const previousDomain = process.env.RINOVYX_BASE_DOMAIN;
    const previousHmacKey = process.env.RINOVYX_GROWTH_VISITOR_HMAC_KEY;
    const hmacKey = randomBytes(32).toString("hex");
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.test";
    process.env.RINOVYX_GROWTH_VISITOR_HMAC_KEY = hmacKey;
    try {
      await adminPool.query(
        `UPDATE tenants
            SET storefront_slug = $2,
                storefront_status = 'published',
                storefront_published_at = clock_timestamp()
          WHERE id = $1`,
        [tenantA, slug]
      );
      await adminPool.query(
        `INSERT INTO rinovyx_growth_links
           (link_id, tenant_id, link_code, link_kind, channel, created_by_user_id)
         VALUES ($1::uuid, $2, $3, 'store', 'seller_social', $4::uuid)`,
        [linkId, tenantA, linkCode, adminUserId]
      );

      const publicApp = express();
      publicApp.use(express.json());
      publicApp.use(createRinovyxPublicStorefrontRouter(appPool));
      const submitLanding = (eventId: string, analyticsConsent: boolean) =>
        request(publicApp)
          .post(`/api/public/growth/landing?rvx_ref=${linkCode}`)
          .set("Host", `${slug}.rinovyx.test`)
          .send({
            eventId,
            visitorKey: rawVisitorKey,
            analyticsConsent,
            landingPath: "/"
          });

      const first = await submitLanding(firstEventId, true);
      const duplicate = await submitLanding(firstEventId, true);
      expect(first.status, JSON.stringify(first.body)).toBe(202);
      expect(first.body).toEqual({ accepted: true });
      expect(first.headers["cache-control"]).toBe("no-store");
      expect(first.headers["referrer-policy"]).toBe("no-referrer");
      expect(duplicate.status).toBe(202);

      const noConsent = await submitLanding(randomUUID(), false);
      expect(noConsent.status).toBe(400);

      const persisted = await adminPool.query<{ count: string; channel: string; visitor_hash: string }>(
        `SELECT count(*)::text AS count, min(channel) AS channel, min(visitor_hash) AS visitor_hash
           FROM rinovyx_growth_attribution_events
          WHERE tenant_id = $1 AND event_id = $2::uuid`,
        [tenantA, firstEventId]
      );
      const expectedVisitorHash = createHmac("sha256", Buffer.from(hmacKey, "hex"))
        .update(rawVisitorKey, "utf8").digest("hex");
      expect(persisted.rows).toEqual([{
        count: "1", channel: "seller_social", visitor_hash: expectedVisitorHash
      }]);
      expect(persisted.rows[0]?.visitor_hash).not.toBe(rawVisitorKey);

      const reportClient = await appPool.connect();
      try {
        await reportClient.query("BEGIN");
        await reportClient.query("SELECT set_config('app.tenant_id', $1, true)", [tenantA]);
        const channelReport = await reportClient.query<{
          channel: string; landing_views: string; unique_visitors: string;
        }>(
          `SELECT channel, count(*)::text AS landing_views,
                  count(DISTINCT visitor_hash)::text AS unique_visitors
             FROM rinovyx_growth_attribution_events
            WHERE tenant_id = $1 AND event_type = 'landing_view'
            GROUP BY channel`,
          [tenantA]
        );
        expect(channelReport.rows).toContainEqual({
          channel: "seller_social", landing_views: "1", unique_visitors: "1"
        });
        await reportClient.query("COMMIT");
      } finally {
        reportClient.release();
      }

      await adminPool.query(
        "UPDATE rinovyx_growth_links SET disabled_at = clock_timestamp() WHERE link_id = $1::uuid",
        [linkId]
      );
      const rejected = await submitLanding(randomUUID(), true);
      expect(rejected.status).toBe(404);
      const afterRejection = await adminPool.query<{ count: string }>(
        `SELECT count(*)::text AS count
           FROM rinovyx_growth_attribution_events
          WHERE tenant_id = $1 AND link_code = $2`,
        [tenantA, linkCode]
      );
      expect(afterRejection.rows[0]?.count).toBe("1");
    } finally {
      if (previousDomain === undefined) delete process.env.RINOVYX_BASE_DOMAIN;
      else process.env.RINOVYX_BASE_DOMAIN = previousDomain;
      if (previousHmacKey === undefined) delete process.env.RINOVYX_GROWTH_VISITOR_HMAC_KEY;
      else process.env.RINOVYX_GROWTH_VISITOR_HMAC_KEY = previousHmacKey;
    }
  }, 15_000);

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
        expect(tenantEvent.eventId).toMatch(/^[0-9a-f-]{36}$/iu);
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
    const auditRows = await adminPool.query<{ tenant_id: string; event_id: string }>(
      "SELECT tenant_id, event_id::text AS event_id FROM security_audit_events WHERE resource_type = $1 ORDER BY tenant_id",
      ["invoice"]
    );
    expect(auditRows.rows).toEqual([{ tenant_id: tenantA, event_id: expect.any(String) }]);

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

  it("authorizes only the latest active membership generation through a scoped definer function", async () => {
    const historicalUserId = randomUUID();
    await adminPool.query("INSERT INTO users (id) VALUES ($1)", [historicalUserId]);
    await adminPool.query(
      `INSERT INTO tenant_memberships
         (tenant_id, user_id, internal_user_id, role, generation, status)
       VALUES ($1, $2::text, $2::uuid, 'viewer', 1, 'active'),
              ($1, $2::text, $2::uuid, 'viewer', 2, 'removed')`,
      [tenantA, historicalUserId]
    );

    const functionSecurity = await adminPool.query<{
      security_definer: boolean;
      app_can_execute: boolean;
      public_cannot_execute: boolean;
      configuration: string[] | null;
    }>(
      `SELECT procedure.prosecdef AS security_definer,
              has_function_privilege('infinyx_app', procedure.oid, 'EXECUTE') AS app_can_execute,
              NOT EXISTS (
                SELECT 1
                  FROM aclexplode(COALESCE(procedure.proacl, acldefault('f', procedure.proowner))) AS grant_entry
                 WHERE grant_entry.grantee = 0
                   AND grant_entry.privilege_type = 'EXECUTE'
              ) AS public_cannot_execute,
              procedure.proconfig AS configuration
         FROM pg_proc AS procedure
        WHERE procedure.oid =
          'public.infinyx_get_current_tenant_membership(text,uuid)'::regprocedure`
    );
    expect(functionSecurity.rows).toEqual([{
      security_definer: true,
      app_can_execute: true,
      public_cannot_execute: true,
      configuration: expect.arrayContaining([
        expect.stringContaining("search_path=pg_catalog, public"),
        "row_security=off"
      ])
    }]);

    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "tenant-removed-latest-generation",
      userId: historicalUserId
    });
    const execute = vi.fn(async () => "must-not-run");
    await expect(
      withTenantTransaction(createTenantSqlPool(appPool), principal, tenantA, execute)
    ).rejects.toBeInstanceOf(TenantAuthorizationError);
    expect(execute).not.toHaveBeenCalled();
  });

  it("lists only the latest membership generation for each user", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "tenant-directory-viewer",
      userId: directoryUserId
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
      .query({ tenantId: tenantD });
    expect(listed.status).toBe(200);
    expect(listed.body.members).toHaveLength(2);
    expect(listed.body.members.filter((member: { status: string }) => member.status === "suspended")).toHaveLength(0);
    expect(listed.body.members.filter((member: { status: string }) => member.status === "removed")).toHaveLength(1);
    expect(listed.body.members.filter((member: { status: string }) => member.status === "active")).toHaveLength(1);
    for (const member of listed.body.members) {
      expect(Object.keys(member).sort()).toEqual(["role", "status"]);
    }
  });

  it("refuses lifecycle changes against a historical membership generation", async () => {
    const historicalUserId = randomUUID();
    await adminPool.query("INSERT INTO users (id) VALUES ($1)", [historicalUserId]);
    await adminPool.query(
      `INSERT INTO tenant_memberships
         (tenant_id, user_id, internal_user_id, role, generation, status)
       VALUES ($1, $2::text, $2::uuid, 'viewer', 1, 'active'),
              ($1, $2::text, $2::uuid, 'viewer', 2, 'removed')`,
      [tenantA, historicalUserId]
    );
    const historicalMembership = await adminPool.query<{ membership_id: string }>(
      `SELECT membership_id::text AS membership_id
         FROM tenant_memberships
        WHERE tenant_id = $1 AND user_id = $2 AND generation = 1`,
      [tenantA, historicalUserId]
    );
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "tenant-owner-historical-membership-guard",
      userId: adminUserId
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createTenantRouter(appPool));

    const response = await request(app)
      .patch(`/tenant/members/${historicalMembership.rows[0]!.membership_id}/status`)
      .query({ tenantId: tenantA })
      .send({ status: "suspended" });

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "membership_not_found" });
    const persisted = await adminPool.query<{ status: string; version: string }>(
      `SELECT status, version::text AS version
         FROM tenant_memberships
        WHERE tenant_id = $1 AND user_id = $2 AND generation = 1`,
      [tenantA, historicalUserId]
    );
    expect(persisted.rows).toEqual([{ status: "active", version: "1" }]);
  });

  it("rejects membership management by a historical owner generation at the database boundary", async () => {
    const staleOwnerUserId = randomUUID();
    await adminPool.query("INSERT INTO users (id) VALUES ($1)", [staleOwnerUserId]);
    await adminPool.query(
      `INSERT INTO tenant_memberships
         (tenant_id, user_id, internal_user_id, role, generation, status)
       VALUES ($1, $2::text, $2::uuid, 'owner', 1, 'active'),
              ($1, $2::text, $2::uuid, 'owner', 2, 'removed')`,
      [tenantA, staleOwnerUserId]
    );

    const client = await appPool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantA]);
      await client.query("SELECT set_config('app.user_id', $1, true)", [staleOwnerUserId]);
      await expect(client.query(
        `SELECT membership_id
           FROM public.infinyx_lock_managed_tenant_membership($1, $2::uuid)`,
        [tenantA, targetMembershipId]
      )).rejects.toThrow("Tenant membership management denied");
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }

    const unchanged = await adminPool.query<{ status: string }>(
      "SELECT status FROM tenant_memberships WHERE tenant_id = $1 AND membership_id = $2::uuid",
      [tenantA, targetMembershipId]
    );
    expect(unchanged.rows).toEqual([{ status: "active" }]);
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
      expect.objectContaining({ role: "viewer", status: "active" })
    ]));
    for (const member of listed.body.members) {
      expect(member).not.toHaveProperty("membershipId");
      expect(member).not.toHaveProperty("userId");
      expect(member).not.toHaveProperty("generation");
      expect(member).not.toHaveProperty("version");
    }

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
    app.use(createRinovyxStoreRouter(appPool, sharedSellerStoreCapability.port));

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
    app.use(createRinovyxCustomerRouter(appPool, sharedCustomerReadCapability.port, sharedCustomerWriteCapability.port));
    app.use(createRinovyxFollowUpRouter(appPool, undefined, sharedFollowUpCapability.port));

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
        acquisitionClass: "unknown", acquisitionActor: "unverified",
        email: "prospect@example.test", phone: "+441234567890",
        notes: "Asked for product details", name: "Sample prospect"
      })
    ]));
    const campaignId = randomUUID();
    const campaignSourceCode = "SELLER" + randomBytes(4).toString("hex").toUpperCase();
    await adminPool.query(
      "INSERT INTO marketing_campaigns (campaign_id, tenant_id, name, objective, channel, status, source_code) VALUES ($1::uuid, $2, 'Seller Instagram campaign', 'Seller-owned channel attribution', 'instagram', 'active', $3)",
      [campaignId, tenantA, campaignSourceCode]
    );
    const sellerLead = await request(app)
      .post("/store/customers").query({ tenantId: tenantA })
      .send({ recordType: "lead", name: "Seller-owned Instagram prospect", email: "seller-prospect@example.test", phone: "+441111111111", source: "instagram", sourceCode: campaignSourceCode });
    expect(sellerLead.status).toBe(201);
    const attributedList = await request(app).get("/store/customers").query({ tenantId: tenantA });
    expect(attributedList.body.customers).toEqual(expect.arrayContaining([
      expect.objectContaining({
        customerId: sellerLead.body.customerId, acquisitionClass: "unknown",
        acquisitionActor: "unverified", email: "seller-prospect@example.test", phone: "+441111111111"
      })
    ]));
    const attributedPersisted = await adminPool.query(
      "SELECT acquisition_class, acquisition_channel, acquisition_actor, acquisition_evidence_id::text FROM customers WHERE tenant_id = $1 AND customer_id = $2::uuid",
      [tenantA, sellerLead.body.customerId]
    );
    expect(attributedPersisted.rows).toEqual([{ acquisition_class: "unknown", acquisition_channel: null, acquisition_actor: 'unverified', acquisition_evidence_id: null }]);
    const orderApp = express();
    orderApp.use((_request, response, next) => { response.locals.authenticatedPrincipal = principal; next(); });
    orderApp.use(express.json());
    orderApp.use(createRinovyxStoreRouter(appPool, sharedSellerStoreCapability.port));
    orderApp.use(createRinovyxOrderRouter(appPool, sharedOrderReadCapability.port, sharedOrderDraftCapability.port, sharedOrderInventoryCapability.port, undefined, sharedOrderStateTransitionCapability.port));
    const product = await request(orderApp).post("/store/products").query({ tenantId: tenantA })
      .send({ name: "Provenance snapshot item", sku: "PROV-" + randomUUID().slice(0, 8), price: "12.50", stockQuantity: 2 });
    expect(product.status).toBe(201);
    const provenanceOrder = await request(orderApp).post("/store/orders").query({ tenantId: tenantA })
      .send({ customerId: sellerLead.body.customerId, items: [{ productId: product.body.productId, quantity: 1 }] });
    expect(provenanceOrder.status).toBe(201);
    const orderRows = await adminPool.query(
      "SELECT acquisition_class_snapshot, acquisition_channel_snapshot, acquisition_actor_snapshot FROM orders WHERE tenant_id = $1 AND order_id = $2::uuid",
      [tenantA, provenanceOrder.body.orderId]
    );
    expect(orderRows.rows).toEqual([{ acquisition_class_snapshot: "unknown", acquisition_channel_snapshot: null, acquisition_actor_snapshot: 'unverified' }]);
    await expect(withTenantTransaction(
      createTenantSqlPool(appPool), principal, tenantA,
      transaction => transaction.query("UPDATE customers SET acquisition_class = 'rinovyx_agent' WHERE tenant_id = $1 AND customer_id = $2::uuid", [tenantA, sellerLead.body.customerId])
    )).rejects.toThrow("Tenant persistence operation failed.");
    // Delete the draft order first so its cascading item deletion observes no parent order;
    // deleting items independently violates the deferred exact-total consistency trigger.
    await adminPool.query("DELETE FROM orders WHERE tenant_id = $1 AND order_id = $2::uuid", [tenantA, provenanceOrder.body.orderId]);
    // Keep the product fixture: its append-only inventory event is intentionally retained.

    const otherTenant = await request(app).get("/store/customers").query({ tenantId: tenantB });
    expect(otherTenant.status).toBe(404);
    expect(otherTenant.body).toEqual({ error: "tenant_not_found" });

    const crossTenantUpdate = await request(app)
      .patch(`/store/customers/${customerId}`)
      .query({ tenantId: tenantB }).send({ notes: "Cross-tenant write must fail" });
    expect(crossTenantUpdate.status).toBe(404);
    expect(crossTenantUpdate.body).toEqual({ error: "tenant_not_found" });
    const originalTenantRecord = await adminPool.query(
      "SELECT notes FROM customers WHERE tenant_id = $1 AND customer_id = $2::uuid",
      [tenantA, customerId]
    );
    expect(originalTenantRecord.rows).toEqual([{ notes: "Asked for product details" }]);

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

    const followUp = await request(app).post("/store/follow-ups").query({ tenantId: tenantA })
      .send({ customerId, title: "Call prospect", dueAt: "2026-12-18T10:00:00Z", notes: "Discuss product fit" });
    expect(followUp.status).toBe(201);
    const followUpId = followUp.body.followUpId as string;
    const followUps = await request(app).get("/store/follow-ups").query({ tenantId: tenantA, customerId });
    expect(followUps.status).toBe(200);
    expect(followUps.body.followUps).toEqual(expect.arrayContaining([
      expect.objectContaining({ followUpId, customerId, title: "Call prospect", status: "open" })
    ]));
    const followUpUpdate = await request(app).patch(`/store/follow-ups/${followUpId}`)
      .query({ tenantId: tenantA }).send({ status: "completed" });
    expect(followUpUpdate.status).toBe(200);
    const crossTenantFollowUpUpdate = await request(app).patch(`/store/follow-ups/${followUpId}`)
      .query({ tenantId: tenantB }).send({ status: "cancelled" });
    expect(crossTenantFollowUpUpdate.status).toBe(404);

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
    followUpApp.use(createRinovyxFollowUpRouter(appPool, undefined, sharedFollowUpCapability.port));
    const dueAt = "2026-12-07T10:30:00.000Z";
    const followUpCreated = await request(followUpApp)
      .post("/store/follow-ups").query({ tenantId: tenantA })
      .send({ customerId, title: "Follow up about the catalogue", dueAt, notes: "Customer asked for details" });
    expect(followUpCreated.status).toBe(201);
    expect(followUpCreated.body.followUpId).toMatch(/^[0-9a-f-]{36}$/iu);
    const capabilityFollowUps = await request(followUpApp).get("/store/follow-ups")
      .query({ tenantId: tenantA, status: "open", customerId });
    expect(capabilityFollowUps.status).toBe(200);
    expect(capabilityFollowUps.body.followUps).toEqual([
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
    app.use(createRinovyxStoreRouter(appPool, sharedSellerStoreCapability.port));
    app.use(createRinovyxOrderRouter(appPool, sharedOrderReadCapability.port, sharedOrderDraftCapability.port, sharedOrderInventoryCapability.port, undefined, sharedOrderStateTransitionCapability.port));
    app.use(createRinovyxFulfillmentRouter(appPool, undefined, sharedOrderFulfillmentCapability.port));
    app.use(createRinovyxDashboardRouter(appPool, sharedDashboardReadCapability.port));

    const product = await request(app).post("/store/products").query({ tenantId: tenantA })
      .send({ name: "Snapshot item", sku: "ORDER-SNAPSHOT", price: "12.50", stockQuantity: 5 });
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
    const reservedStock = await adminPool.query<{ stock_quantity: number; availability_status: string }>(
      "SELECT stock_quantity, availability_status FROM products WHERE tenant_id = $1 AND product_id = $2::uuid",
      [tenantA, productId]
    );
    expect(reservedStock.rows[0]).toEqual({ stock_quantity: 3, availability_status: "active" });
    const reservation = await adminPool.query<{ quantity: number; released_at: Date | null }>(
      "SELECT quantity, released_at FROM rinovyx_order_stock_reservations WHERE tenant_id = $1 AND order_id = $2::uuid",
      [tenantA, orderId]
    );
    expect(reservation.rows).toEqual([{ quantity: 2, released_at: null }]);

    const cancellable = await request(app).post("/store/orders").query({ tenantId: tenantA })
      .send({ notes: "Reservation release test", items: [{ productId, quantity: 1 }] });
    expect(cancellable.status).toBe(201);
    const cancellableId = cancellable.body.orderId as string;
    const cancellableConfirmed = await request(app).post(`/store/orders/${cancellableId}/confirm`)
      .query({ tenantId: tenantA }).send({});
    expect(cancellableConfirmed.status).toBe(200);
    const cancelledReservationOrder = await request(app).post(`/store/orders/${cancellableId}/cancel`)
      .query({ tenantId: tenantA }).send({});
    expect(cancelledReservationOrder.status).toBe(200);
    const releasedStock = await adminPool.query<{ stock_quantity: number }>(
      "SELECT stock_quantity FROM products WHERE tenant_id = $1 AND product_id = $2::uuid",
      [tenantA, productId]
    );
    expect(releasedStock.rows[0]?.stock_quantity).toBe(3);

    const excessive = await request(app).post("/store/orders").query({ tenantId: tenantA })
      .send({ notes: "Insufficient stock test", items: [{ productId, quantity: 4 }] });
    expect(excessive.status).toBe(201);
    const excessiveConfirm = await request(app).post(`/store/orders/${excessive.body.orderId}/confirm`)
      .query({ tenantId: tenantA }).send({});
    expect(excessiveConfirm.status).toBe(409);
    expect(excessiveConfirm.body).toEqual({ error: "insufficient_stock" });
    const unchangedStock = await adminPool.query<{ stock_quantity: number }>(
      "SELECT stock_quantity FROM products WHERE tenant_id = $1 AND product_id = $2::uuid",
      [tenantA, productId]
    );
    expect(unchangedStock.rows[0]?.stock_quantity).toBe(3);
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
    for (const expectedFulfillmentStatus of ["preparing", "dispatched", "completed"]) {
      const advanced = await request(app)
        .post(`/store/orders/${orderId}/fulfillment/advance`)
        .query({ tenantId: tenantA })
        .send({});
      expect(advanced.status, JSON.stringify(advanced.body)).toBe(200);
      expect(advanced.body.fulfillmentStatus).toBe(expectedFulfillmentStatus);
    }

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

  it("allows public storefront intents but confirms only one against the final stock unit", async () => {
    const slug = `intent-race-${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-storefront-intent-inventory-race",
      userId: adminUserId
    });
    const previousDomain = process.env.RINOVYX_BASE_DOMAIN;
    const previousEncryptionKey = process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY;
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.test";
    process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY = Buffer.alloc(32, 0x4b).toString("base64");

    const acceptanceClient = await adminPool.connect();
    try {
      await acceptanceClient.query("BEGIN");
      await acceptanceClient.query("SELECT set_config('app.tenant_id', $1, true)", [tenantA]);
      await acceptanceClient.query(
        `INSERT INTO rinovyx_store_commission_policy_acceptances
           (acceptance_id, tenant_id, policy_version, accepted_by_user_id, presented_terms_digest)
         VALUES ($1::uuid, $2, 'pilot-2026-12-v3', $3::uuid,
                 'bd926cf6d6ad09183b37d96dc00a7766743aef22561abc62127fbfc90b9672c0')
         ON CONFLICT (tenant_id, policy_version) DO NOTHING`,
        [randomUUID(), tenantA, adminUserId]
      );
      await acceptanceClient.query("COMMIT");
    } catch (error) {
      await acceptanceClient.query("ROLLBACK");
      throw error;
    } finally {
      acceptanceClient.release();
    }

    const core = new CoreEngine();
    const capability = createRinovyxOrderInventoryCapability();
    core.register({ id: "rinovyx-order-fulfillment", version: "1.0.0" });
    core.register(capability.module);
    await core.initialize();
    await core.start();
    try {
      await adminPool.query(
        `UPDATE tenants
            SET storefront_slug = $2,
                storefront_status = 'published',
                storefront_published_at = clock_timestamp()
          WHERE id = $1`,
        [tenantA, slug]
      );

      const sellerApp = express();
      sellerApp.use((_request, response, next) => {
        response.locals.authenticatedPrincipal = principal;
        next();
      });
      sellerApp.use(express.json());
      sellerApp.use(createRinovyxStoreRouter(appPool, sharedSellerStoreCapability.port));
      sellerApp.use(createRinovyxOrderRouter(appPool, sharedOrderReadCapability.port, sharedOrderDraftCapability.port, capability.port, undefined, sharedOrderStateTransitionCapability.port));

      const product = await request(sellerApp).post("/store/products").query({ tenantId: tenantA })
        .send({
          name: "Public intent final-stock item",
          sku: "INTENT-RACE-" + randomUUID(),
          categoryCode: "apparel_bags_shoes",
          price: "9.99",
          stockQuantity: 1
        });
      expect(product.status, JSON.stringify(product.body)).toBe(201);
      const productId = product.body.productId as string;

      const publicApp = express();
      publicApp.use(express.json());
      publicApp.use(createRinovyxPublicStorefrontRouter(appPool));
      const submitIntent = (suffix: string) => request(publicApp)
        .post("/api/public/storefront/orders")
        .set("Host", `${slug}.rinovyx.test`)
        .send({
          name: `Buyer ${suffix}`,
          phone: `+4412345678${suffix}`,
          address: "خیابان نمونه، پلاک ۱۲",
          items: [{ productId, quantity: 1 }],
          idempotencyKey: `public-intent-race-${suffix}-000001`,
          termsVersion: "storefront-direct-settlement-v1",
          termsAccepted: true,
          shareContactWithSeller: true
        });

      const intents = await Promise.all([submitIntent("1"), submitIntent("2")]);
      expect(intents.map(result => result.status)).toEqual([201, 201]);
      const orderIds = intents.map(result => result.body.orderId as string);
      expect(orderIds.every(orderId => typeof orderId === "string")).toBe(true);

      const confirmations = await Promise.all(orderIds.map(orderId =>
        request(sellerApp).post(`/store/orders/${orderId}/confirm`)
          .query({ tenantId: tenantA }).send({ confirmSubtotalOnly: true })
      ));
      expect(confirmations.map(result => result.status).sort()).toEqual([200, 409]);
      expect(confirmations.find(result => result.status === 409)?.body).toEqual({ error: "insufficient_stock" });
      expect(confirmations.find(result => result.status === 200)?.body).toEqual({ status: "confirmed" });

      const stock = await adminPool.query<{ stock_quantity: number }>(
        "SELECT stock_quantity FROM products WHERE tenant_id = $1 AND product_id = $2::uuid",
        [tenantA, productId]
      );
      expect(stock.rows).toEqual([{ stock_quantity: 0 }]);
      const reservations = await adminPool.query<{ count: string }>(
        `SELECT count(*)::text AS count
           FROM rinovyx_order_stock_reservations
          WHERE tenant_id = $1 AND product_id = $2::uuid AND released_at IS NULL`,
        [tenantA, productId]
      );
      expect(reservations.rows[0]?.count).toBe("1");
      const events = await adminPool.query<{ count: string }>(
        `SELECT count(*)::text AS count
           FROM rinovyx_inventory_events
          WHERE tenant_id = $1 AND product_id = $2::uuid AND reason = 'order_reservation'`,
        [tenantA, productId]
      );
      expect(events.rows[0]?.count).toBe("1");
      const snapshots = await adminPool.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM rinovyx_order_financial_snapshots WHERE tenant_id = $1 AND order_id = ANY($2::uuid[])",
        [tenantA, orderIds]
      );
      expect(snapshots.rows[0]?.count).toBe("1");
    } finally {
      await core.stop();
      if (previousDomain === undefined) delete process.env.RINOVYX_BASE_DOMAIN;
      else process.env.RINOVYX_BASE_DOMAIN = previousDomain;
      if (previousEncryptionKey === undefined) delete process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY;
      else process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY = previousEncryptionKey;
    }
  });

  it("serializes two concurrent order confirmations for the final stock unit in PostgreSQL", async () => {
    const principal = await createTestPrincipal({ issuer: "https://issuer.infinyx.test", audience: "infinyx-test", subject: "rinovyx-order-inventory-concurrency", userId: adminUserId });
    const core = new CoreEngine();
    const capability = createRinovyxOrderInventoryCapability();
    core.register({ id: "rinovyx-order-fulfillment", version: "1.0.0" });
    core.register(capability.module);
    await core.initialize();
    await core.start();
    try {
      const app = express();
      app.use((_request, response, next) => { response.locals.authenticatedPrincipal = principal; next(); });
      app.use(express.json());
      app.use(createRinovyxStoreRouter(appPool, sharedSellerStoreCapability.port));
      app.use(createRinovyxOrderRouter(appPool, sharedOrderReadCapability.port, sharedOrderDraftCapability.port, capability.port, undefined, sharedOrderStateTransitionCapability.port));
      const product = await request(app).post("/store/products").query({ tenantId: tenantA })
        .send({ name: "Concurrent final-stock item", sku: "CONCURRENT-" + randomUUID(), price: "9.99", stockQuantity: 1 });
      expect(product.status, JSON.stringify(product.body)).toBe(201);
      const productId = product.body.productId as string;
      const firstOrder = await request(app).post("/store/orders").query({ tenantId: tenantA })
        .send({ notes: "Concurrent confirmation A", items: [{ productId, quantity: 1 }] });
      const secondOrder = await request(app).post("/store/orders").query({ tenantId: tenantA })
        .send({ notes: "Concurrent confirmation B", items: [{ productId, quantity: 1 }] });
      expect(firstOrder.status, JSON.stringify(firstOrder.body)).toBe(201);
      expect(secondOrder.status, JSON.stringify(secondOrder.body)).toBe(201);

      const confirmations = await Promise.all([
        request(app).post(`/store/orders/${firstOrder.body.orderId}/confirm`).query({ tenantId: tenantA }).send({}),
        request(app).post(`/store/orders/${secondOrder.body.orderId}/confirm`).query({ tenantId: tenantA }).send({})
      ]);
      expect(confirmations.map(result => result.status).sort()).toEqual([200, 409]);
      expect(confirmations.find(result => result.status === 409)?.body).toEqual({ error: "insufficient_stock" });
      expect(confirmations.find(result => result.status === 200)?.body).toEqual({ status: "confirmed" });

      const stock = await adminPool.query<{ stock_quantity: number }>("SELECT stock_quantity FROM products WHERE tenant_id = $1 AND product_id = $2::uuid", [tenantA, productId]);
      expect(stock.rows).toEqual([{ stock_quantity: 0 }]);
      const reservations = await adminPool.query<{ count: string }>("SELECT count(*)::text AS count FROM rinovyx_order_stock_reservations WHERE tenant_id = $1 AND product_id = $2::uuid AND released_at IS NULL", [tenantA, productId]);
      expect(reservations.rows[0]?.count).toBe("1");
      const events = await adminPool.query<{ count: string }>("SELECT count(*)::text AS count FROM rinovyx_inventory_events WHERE tenant_id = $1 AND product_id = $2::uuid AND reason = $3", [tenantA, productId, "order_reservation"]);
      expect(events.rows[0]?.count).toBe("1");
      const snapshots = await adminPool.query<{ count: string }>("SELECT count(*)::text AS count FROM rinovyx_order_financial_snapshots WHERE tenant_id = $1 AND order_id = ANY($2::uuid[])", [tenantA, [firstOrder.body.orderId, secondOrder.body.orderId]]);
      expect(snapshots.rows[0]?.count).toBe("1");
    } finally { await core.stop(); }
  });

  it("restores reserved stock exactly once when an order is cancelled in PostgreSQL", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-order-inventory-release",
      userId: adminUserId
    });
    const core = new CoreEngine();
    const capability = createRinovyxOrderInventoryCapability();
    core.register({ id: "rinovyx-order-fulfillment", version: "1.0.0" });
    core.register(capability.module);
    await core.initialize();
    await core.start();
    try {
      const app = express();
      app.use((_request, response, next) => { response.locals.authenticatedPrincipal = principal; next(); });
      app.use(express.json());
      app.use(createRinovyxStoreRouter(appPool, sharedSellerStoreCapability.port));
      app.use(createRinovyxOrderRouter(appPool, sharedOrderReadCapability.port, sharedOrderDraftCapability.port, capability.port, undefined, sharedOrderStateTransitionCapability.port));
      const product = await request(app).post("/store/products").query({ tenantId: tenantA })
        .send({ name: "Cancellation release item", sku: "RELEASE-" + randomUUID(), price: "12.00", stockQuantity: 2 });
      expect(product.status, JSON.stringify(product.body)).toBe(201);
      const productId = product.body.productId as string;
      const order = await request(app).post("/store/orders").query({ tenantId: tenantA })
        .send({ notes: "Inventory release integration", items: [{ productId, quantity: 1 }] });
      expect(order.status, JSON.stringify(order.body)).toBe(201);
      const orderId = order.body.orderId as string;

      const confirmed = await request(app).post(`/store/orders/${orderId}/confirm`)
        .query({ tenantId: tenantA }).send({});
      expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
      expect(confirmed.body).toEqual({ status: "confirmed" });

      const beforeCancel = await adminPool.query<{ stock_quantity: number }>(
        "SELECT stock_quantity FROM products WHERE tenant_id = $1 AND product_id = $2::uuid",
        [tenantA, productId]
      );
      expect(beforeCancel.rows).toEqual([{ stock_quantity: 1 }]);

      const concurrentCancels = await Promise.all([
        request(app).post(`/store/orders/${orderId}/cancel`).query({ tenantId: tenantA }).send({}),
        request(app).post(`/store/orders/${orderId}/cancel`).query({ tenantId: tenantA }).send({})
      ]);
      expect(concurrentCancels.filter(result => result.status === 200)).toHaveLength(1);
      expect(concurrentCancels.filter(result => result.status === 409)).toHaveLength(1);
      expect(concurrentCancels.find(result => result.status === 200)?.body).toEqual({ status: "cancelled" });
      expect(concurrentCancels.find(result => result.status === 409)?.body).toEqual({
        error: "order_transition_not_allowed"
      });

      const repeatedCancel = await request(app).post(`/store/orders/${orderId}/cancel`)
        .query({ tenantId: tenantA }).send({});
      expect(repeatedCancel.status).toBe(409);

      const afterCancel = await adminPool.query<{ stock_quantity: number }>(
        "SELECT stock_quantity FROM products WHERE tenant_id = $1 AND product_id = $2::uuid",
        [tenantA, productId]
      );
      expect(afterCancel.rows).toEqual([{ stock_quantity: 2 }]);
      const reservations = await adminPool.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM rinovyx_order_stock_reservations WHERE tenant_id = $1 AND order_id = $2::uuid AND released_at IS NOT NULL",
        [tenantA, orderId]
      );
      expect(reservations.rows[0]?.count).toBe("1");
      const events = await adminPool.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM rinovyx_inventory_events WHERE tenant_id = $1 AND product_id = $2::uuid AND reason = 'order_release'",
        [tenantA, productId]
      );
      expect(events.rows[0]?.count).toBe("1");
    } finally {
      await core.stop();
    }
  });

  it("serializes concurrent order confirmation and cancellation without losing or duplicating inventory", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-order-confirm-cancel-race",
      userId: adminUserId
    });
    const core = new CoreEngine();
    const capability = createRinovyxOrderInventoryCapability();
    core.register({ id: "rinovyx-order-fulfillment", version: "1.0.0" });
    core.register(capability.module);
    await core.initialize();
    await core.start();
    try {
      const app = express();
      app.use((_request, response, next) => { response.locals.authenticatedPrincipal = principal; next(); });
      app.use(express.json());
      app.use(createRinovyxStoreRouter(appPool, sharedSellerStoreCapability.port));
      app.use(createRinovyxOrderRouter(appPool, sharedOrderReadCapability.port, sharedOrderDraftCapability.port, capability.port, undefined, sharedOrderStateTransitionCapability.port));

      const product = await request(app).post("/store/products").query({ tenantId: tenantA })
        .send({ name: "Confirm-cancel race item", sku: "RACE-" + randomUUID(), price: "9.00", stockQuantity: 2 });
      expect(product.status, JSON.stringify(product.body)).toBe(201);
      const productId = product.body.productId as string;
      const order = await request(app).post("/store/orders").query({ tenantId: tenantA })
        .send({ notes: "Concurrent confirmation and cancellation", items: [{ productId, quantity: 1 }] });
      expect(order.status, JSON.stringify(order.body)).toBe(201);
      const orderId = order.body.orderId as string;

      const [confirmation, cancellation] = await Promise.all([
        request(app).post(`/store/orders/${orderId}/confirm`).query({ tenantId: tenantA }).send({}),
        request(app).post(`/store/orders/${orderId}/cancel`).query({ tenantId: tenantA }).send({})
      ]);
      expect(cancellation.status, JSON.stringify(cancellation.body)).toBe(200);
      expect(cancellation.body).toEqual({ status: "cancelled" });
      expect([200, 409]).toContain(confirmation.status);
      if (confirmation.status === 200) {
        expect(confirmation.body).toEqual({ status: "confirmed" });
      } else {
        expect(confirmation.body).toEqual({ error: "order_transition_not_allowed" });
      }

      const finalState = await adminPool.query<{
        order_status: string;
        stock_quantity: number;
        reservations: string;
        active_reservations: string;
        reservation_events: string;
        release_events: string;
      }>(
        `SELECT orders.status AS order_status, products.stock_quantity,
                (SELECT count(*)::text FROM rinovyx_order_stock_reservations r
                  WHERE r.tenant_id = $1 AND r.order_id = $2::uuid) AS reservations,
                (SELECT count(*)::text FROM rinovyx_order_stock_reservations r
                  WHERE r.tenant_id = $1 AND r.order_id = $2::uuid AND r.released_at IS NULL) AS active_reservations,
                (SELECT count(*)::text FROM rinovyx_inventory_events e
                  WHERE e.tenant_id = $1 AND e.product_id = $3::uuid AND e.reason = 'order_reservation') AS reservation_events,
                (SELECT count(*)::text FROM rinovyx_inventory_events e
                  WHERE e.tenant_id = $1 AND e.product_id = $3::uuid AND e.reason = 'order_release') AS release_events
           FROM orders JOIN products ON products.tenant_id = orders.tenant_id
          WHERE orders.tenant_id = $1 AND orders.order_id = $2::uuid
            AND products.product_id = $3::uuid`,
        [tenantA, orderId, productId]
      );
      expect(finalState.rows).toHaveLength(1);
      const state = finalState.rows[0]!;
      expect(state).toMatchObject({
        order_status: "cancelled",
        stock_quantity: 2,
        active_reservations: "0"
      });
      const expectedReservationCount = confirmation.status === 200 ? "1" : "0";
      expect(state.reservations).toBe(expectedReservationCount);
      expect(state.reservation_events).toBe(expectedReservationCount);
      expect(state.release_events).toBe(expectedReservationCount);
    } finally {
      await core.stop();
    }
  });

  it("rejects cross-tenant order cancellation without changing the owning Store inventory", async () => {
    const tenantBUserId = randomUUID();
    await adminPool.query("INSERT INTO users (id) VALUES ($1)", [tenantBUserId]);
    await adminPool.query(
      `INSERT INTO tenant_memberships (tenant_id, user_id, internal_user_id, role)
       VALUES ($1, $2::text, $2::uuid, 'owner')`,
      [tenantB, tenantBUserId]
    );

    const tenantBPrincipal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-cross-tenant-cancel-owner",
      userId: tenantBUserId
    });
    const tenantAPrincipal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-cross-tenant-cancel-attacker",
      userId: adminUserId
    });

    const core = new CoreEngine();
    const capability = createRinovyxOrderInventoryCapability();
    core.register({ id: "rinovyx-order-fulfillment", version: "1.0.0" });
    core.register(capability.module);
    await core.initialize();
    await core.start();

    try {
      const tenantBApp = express();
      tenantBApp.use((_request, response, next) => {
        response.locals.authenticatedPrincipal = tenantBPrincipal;
        next();
      });
      tenantBApp.use(express.json());
      tenantBApp.use(createRinovyxStoreRouter(appPool, sharedSellerStoreCapability.port));
      tenantBApp.use(createRinovyxOrderRouter(appPool, sharedOrderReadCapability.port, sharedOrderDraftCapability.port, capability.port, undefined, sharedOrderStateTransitionCapability.port));

      const tenantAApp = express();
      tenantAApp.use((_request, response, next) => {
        response.locals.authenticatedPrincipal = tenantAPrincipal;
        next();
      });
      tenantAApp.use(express.json());
      tenantAApp.use(createRinovyxOrderRouter(appPool, sharedOrderReadCapability.port, sharedOrderDraftCapability.port, capability.port, undefined, sharedOrderStateTransitionCapability.port));

      const product = await request(tenantBApp).post("/store/products")
        .query({ tenantId: tenantB })
        .send({
          name: "Cross-tenant cancellation isolation item",
          sku: "CROSS-CANCEL-" + randomUUID(),
          price: "18.00",
          stockQuantity: 2
        });
      expect(product.status, JSON.stringify(product.body)).toBe(201);
      const productId = product.body.productId as string;

      const createdOrder = await request(tenantBApp).post("/store/orders")
        .query({ tenantId: tenantB })
        .send({
          notes: "Cross-tenant cancellation isolation",
          items: [{ productId, quantity: 1 }]
        });
      expect(createdOrder.status, JSON.stringify(createdOrder.body)).toBe(201);
      const orderId = createdOrder.body.orderId as string;

      const confirmed = await request(tenantBApp).post(`/store/orders/${orderId}/confirm`)
        .query({ tenantId: tenantB })
        .send({});
      expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
      expect(confirmed.body).toEqual({ status: "confirmed" });

      const beforeAttack = await adminPool.query<{
        stock_quantity: number;
        status: string;
        active_reservations: string;
      }>(
        `SELECT products.stock_quantity, orders.status,
                (SELECT count(*)::text
                   FROM rinovyx_order_stock_reservations reservations
                  WHERE reservations.tenant_id = $1
                    AND reservations.order_id = $2::uuid
                    AND reservations.released_at IS NULL) AS active_reservations
           FROM products
           JOIN orders ON orders.tenant_id = products.tenant_id
          WHERE products.tenant_id = $1
            AND products.product_id = $3::uuid
            AND orders.order_id = $2::uuid`,
        [tenantB, orderId, productId]
      );
      expect(beforeAttack.rows).toEqual([{
        stock_quantity: 1,
        status: "confirmed",
        active_reservations: "1"
      }]);

      const rejected = await request(tenantAApp).post(`/store/orders/${orderId}/cancel`)
        .query({ tenantId: tenantA })
        .send({});
      expect(rejected.status).toBe(404);
      expect(rejected.body).toEqual({ error: "order_not_found" });

      const afterAttack = await adminPool.query<{
        stock_quantity: number;
        status: string;
        active_reservations: string;
        released_reservations: string;
        release_events: string;
      }>(
        `SELECT products.stock_quantity, orders.status,
                (SELECT count(*)::text
                   FROM rinovyx_order_stock_reservations reservations
                  WHERE reservations.tenant_id = $1
                    AND reservations.order_id = $2::uuid
                    AND reservations.released_at IS NULL) AS active_reservations,
                (SELECT count(*)::text
                   FROM rinovyx_order_stock_reservations reservations
                  WHERE reservations.tenant_id = $1
                    AND reservations.order_id = $2::uuid
                    AND reservations.released_at IS NOT NULL) AS released_reservations,
                (SELECT count(*)::text
                   FROM rinovyx_inventory_events events
                  WHERE events.tenant_id = $1
                    AND events.product_id = $3::uuid
                    AND events.reason = 'order_release') AS release_events
           FROM products
           JOIN orders ON orders.tenant_id = products.tenant_id
          WHERE products.tenant_id = $1
            AND products.product_id = $3::uuid
            AND orders.order_id = $2::uuid`,
        [tenantB, orderId, productId]
      );
      expect(afterAttack.rows).toEqual([{
        stock_quantity: 1,
        status: "confirmed",
        active_reservations: "1",
        released_reservations: "0",
        release_events: "0"
      }]);
    } finally {
      await core.stop();
    }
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
    await expect(withTenantTransaction(
      createTenantSqlPool(appPool), userB, tenantD,
      transaction => transaction.query("SELECT 1")
    )).rejects.toBeInstanceOf(TenantAuthorizationError);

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
    app.use(createRinovyxStoreRouter(appPool, sharedSellerStoreCapability.port));
    app.use(createRinovyxCustomerRouter(appPool, sharedCustomerReadCapability.port, sharedCustomerWriteCapability.port));
    app.use(createRinovyxFollowUpRouter(appPool, undefined, sharedFollowUpCapability.port));
    app.use(createRinovyxOrderRouter(appPool, sharedOrderReadCapability.port, sharedOrderDraftCapability.port, sharedOrderInventoryCapability.port, undefined, sharedOrderStateTransitionCapability.port));
    app.use("/api", createAuthenticatedApiRouter());

    const workspaces = await request(app).get("/api/workspaces");
    expect(workspaces.status).toBe(200);
    expect(workspaces.headers["cache-control"]).toBe("no-store");
    expect(workspaces.body.workspaces).toEqual(expect.arrayContaining([
      expect.objectContaining({ tenantId: tenantA, name: "Tenant A Updated", role: "owner" })
    ]));

    const before = await request(app).get(`/api/workspaces/${tenantA}/dashboard`);
    expect(before.status).toBe(200);
    expect(before.headers["cache-control"]).toBe("no-store");
    const beforeProducts = before.body.products.activeProducts as number;
    const beforeCustomers = before.body.customers.activeCustomers as number;
    const beforeFollowUps = before.body.followUps.open as number;
    const beforeUsd = (before.body.orders.recordedTotals as Array<{currencyCode:string;orderCount:number;total:string}>)
      .find(item => item.currencyCode === "USD");
    const toMinor = (value: string) => BigInt(value.replace(".", ""));

    const product = await request(app).post("/store/products").query({ tenantId: tenantA })
      .send({ name: "E2E Sample Product", sku: `E2E-${randomUUID()}`, price: "19.95" });
    expect(product.status).toBe(201);
    const productId = product.body.productId as string;

    const customer = await request(app).post("/store/customers").query({ tenantId: tenantA })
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
    const followUp = await request(app).post("/store/follow-ups").query({ tenantId: tenantA })
      .send({
        customerId,
        title: "E2E customer follow-up",
        dueAt,
        notes: "E2E_PRIVATE_FOLLOWUP_NOTE"
      });
    expect(followUp.status).toBe(201);
    expect(followUp.body.followUpId).toMatch(/^[0-9a-f-]{36}$/iu);

    const order = await request(app).post("/store/orders").query({ tenantId: tenantA })
      .send({
        customerId,
        notes: "E2E_PRIVATE_ORDER_NOTE",
        items: [{ productId, quantity: 2 }]
      });
    expect(order.status).toBe(201);
    const orderId = order.body.orderId as string;

    const confirmation = await request(app).post(`/store/orders/${orderId}/confirm`)
      .query({ tenantId: tenantA }).send({});
    expect(confirmation.status).toBe(200);

    const after = await request(app).get(`/api/workspaces/${tenantA}/dashboard`);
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
    anonymousApp.use("/api", createAuthenticatedApiRouter());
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
    profileApp.use(createRinovyxStoreRouter(appPool, sharedSellerStoreCapability.port));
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


  it("keeps arrears-based suspension disabled while preserving verified settlement under real PostgreSQL RLS", async () => {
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
    app.use("/api", createAuthenticatedApiRouter());

    const start = await request(app).post("/api/commission/suspensions/start")
      .query({ tenantId: tenantA }).send({});
    expect(start.status).toBe(404);
    expect(start.body).toEqual({ error: "commission_suspension_not_enabled_in_v01" });
    const noSuspension = await adminPool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM rinovyx_merchant_service_suspensions WHERE tenant_id = $1", [tenantA]
    );
    expect(noSuspension.rows[0]?.count).toBe(0);
    const statements = await request(app).get("/api/commission/statements")
      .query({ tenantId: tenantA });
    expect(statements.status).toBe(200);
    expect(statements.body.statements).toEqual(expect.arrayContaining([
      expect.objectContaining({ statement_id: statementId })
    ]));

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
    const verifierPrincipal = await createTestPlatformFinancePrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-suspension-payment-verifier",
      userId: verifierId
    });
    const verifierApp = express();
    verifierApp.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = verifierPrincipal;
      next();
    });
    verifierApp.use(express.json());
    verifierApp.use("/api", createAuthenticatedApiRouter());

    const commissionReviews = await request(verifierApp)
      .get("/api/platform/finance/commission-reviews");
    expect(commissionReviews.status).toBe(200);
    expect(Array.isArray(commissionReviews.body.reviews)).toBe(true);
    for (const review of commissionReviews.body.reviews as Record<string, unknown>[]) {
      expect(review).not.toHaveProperty("buyerName");
      expect(review).not.toHaveProperty("buyerEmail");
      expect(review).not.toHaveProperty("buyerPhone");
      expect(review).not.toHaveProperty("objectKey");
    }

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
    expect(reactivated.body).toEqual({ error: "merchant_not_suspended" });
    const finalSuspensionCount = await adminPool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM rinovyx_merchant_service_suspensions WHERE tenant_id = $1", [tenantA]
    );
    expect(finalSuspensionCount.rows[0]?.count).toBe(0);
  });

  it("freezes disputed commissions, restricts review to owners, and keeps approval financially inert", async () => {
    const submitterId = randomUUID();
    const disputeSubmitterOwnerId = randomUUID();
    await adminPool.query("INSERT INTO users (id) VALUES ($1), ($2)", [submitterId, disputeSubmitterOwnerId]);
    await adminPool.query(
      `INSERT INTO tenant_memberships (tenant_id, user_id, internal_user_id, role)
       VALUES ($1, $2::text, $2::uuid, 'manager'),
              ($1, $3::text, $3::uuid, 'owner')`,
      [tenantA, submitterId, disputeSubmitterOwnerId]
    );

    const campaignId = randomUUID();
    await adminPool.query(
      `INSERT INTO marketing_campaigns
         (campaign_id, tenant_id, name, objective, channel, status, source_code)
       VALUES ($1::uuid, $2, 'Dispute integration fixture', 'RLS dispute test', 'other', 'draft', $3)`,
      [campaignId, tenantA, "DSP" + randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()]
    );

    const disputeProductId = randomUUID();
    await adminPool.query(
      `INSERT INTO products (product_id, tenant_id, name, sku, price_minor_units)
       VALUES ($1::uuid, $2, 'Dispute fixture product', $3, 600)`,
      [disputeProductId, tenantA, "DSP" + randomUUID().replaceAll("-", "").slice(0, 10)]
    );
    const assessmentIds = [randomUUID(), randomUUID()];
    const statementIds = [randomUUID(), randomUUID()];
    const assessmentAmounts = ["300", "200"];
    const settlementDates = ["2026-12-07", "2026-12-08"];
    for (let index = 0; index < assessmentIds.length; index += 1) {
      const assessmentId = assessmentIds[index]!;
      const orderId = randomUUID();
      const snapshotId = randomUUID();
      const amount = assessmentAmounts[index]!;
      const settlementDate = settlementDates[index]!;
const fixtureClient = await adminPool.connect();
    try {
      await fixtureClient.query("BEGIN");
      await fixtureClient.query(
        "SELECT set_config('app.tenant_id', $1, true)",
        [tenantA]
      );
      await fixtureClient.query(
        `INSERT INTO orders
           (order_id, tenant_id, status, currency_code, currency_minor_unit_exponent,
            subtotal_minor_units, total_minor_units, campaign_id)
         VALUES ($1::uuid, $2, 'draft', 'USD', 2, $4::bigint, $4::bigint, $3::uuid)`,
        [orderId, tenantA, campaignId, String(Number(amount) * 2)]
      );
      await fixtureClient.query(
        `INSERT INTO order_items
           (order_item_id, tenant_id, order_id, product_id, product_name_snapshot,
            sku_snapshot, quantity, unit_price_minor_units, line_total_minor_units,
            currency_code, currency_minor_unit_exponent)
         VALUES ($1::uuid, $2, $3::uuid, $4::uuid, 'Dispute fixture product',
                 NULL, 1, $5::bigint, $5::bigint, 'USD', 2)`,
        [randomUUID(), tenantA, orderId, disputeProductId, String(Number(amount) * 2)]
      );
      await fixtureClient.query(
        `UPDATE orders SET subtotal_minor_units = $3::bigint, total_minor_units = $3::bigint
          WHERE tenant_id = $1 AND order_id = $2::uuid`,
        [tenantA, orderId, String(Number(amount) * 2)]
      );
      await fixtureClient.query(
        `INSERT INTO rinovyx_order_financial_snapshots
           (snapshot_id, tenant_id, order_id, currency_code,
            currency_minor_unit_exponent, merchandise_subtotal_minor_units,
            discount_minor_units, tax_minor_units, shipping_minor_units,
            other_charge_minor_units, payable_total_minor_units, calculation_version)
         VALUES ($1::uuid, $2, $3::uuid, 'USD', 2, $4::bigint, 0, 0, 0, 0, $4::bigint,
                 'legacy-subtotal-only-v1')`,
        [snapshotId, tenantA, orderId, String(Number(amount) * 2)]
      );
      await fixtureClient.query(
        `UPDATE orders SET status = 'confirmed', confirmed_at = now()
          WHERE tenant_id = $1 AND order_id = $2::uuid`,
        [tenantA, orderId]
      );
      await fixtureClient.query(
        `UPDATE orders SET status = 'fulfilled', fulfilled_at = now()
          WHERE tenant_id = $1 AND order_id = $2::uuid`,
        [tenantA, orderId]
      );
      await fixtureClient.query(
        `INSERT INTO rinovyx_order_payment_receipts
           (receipt_id, tenant_id, order_id, amount_minor_units, currency_code,
            currency_minor_unit_exponent, recorded_by_user_id, idempotency_key,
            financial_snapshot_id, calculation_version)
         VALUES ($1::uuid, $2, $3::uuid, $4::bigint, 'USD', 2, $5::uuid, $6,
                 $7::uuid, 'legacy-subtotal-only-v1')`,
        [randomUUID(), tenantA, orderId, String(Number(amount) * 2), adminUserId,
         `dispute-receipt-${assessmentId}`, snapshotId]
      );
      await fixtureClient.query("COMMIT");
    } catch (error) {
      await fixtureClient.query("ROLLBACK");
      throw error;
    } finally {
      fixtureClient.release();
    }

      const assessmentClient = await adminPool.connect();
      try {
        await assessmentClient.query("BEGIN");
        await assessmentClient.query("SELECT set_config('app.tenant_id', $1, true)", [tenantA]);
        await assessmentClient.query(
          `INSERT INTO rinovyx_commission_assessments
             (assessment_id, tenant_id, order_id, campaign_id, currency_code,
              currency_minor_unit_exponent, eligible_net_minor_units, rate_bps,
              commission_minor_units, settlement_date, state,
              financial_snapshot_id, calculation_version)
           VALUES ($1::uuid, $2, $3::uuid, $4::uuid, 'USD', 2, $5::bigint, 500, $6::bigint, $7::date, 'payable',
                   $8::uuid, 'legacy-subtotal-only-v1')`,
          [assessmentId, tenantA, orderId, campaignId, String(Number(amount) * 2), amount,
           settlementDate, snapshotId]
        );
        await assessmentClient.query("COMMIT");
      } catch (error) {
        await assessmentClient.query("ROLLBACK"); throw error;
      } finally { assessmentClient.release(); }
      await adminPool.query(
        `INSERT INTO rinovyx_daily_settlement_statements
           (statement_id, tenant_id, settlement_date, currency_code,
            currency_minor_unit_exponent, gross_commission_minor_units,
            amount_due_minor_units, state, closed_at)
         VALUES ($1::uuid, $2, $3::date, 'USD', 2, 1000, 1000, 'closed', now())`,
        [statementIds[index], tenantA, settlementDate]
      );
      await adminPool.query(
        `INSERT INTO rinovyx_daily_settlement_items
           (tenant_id, statement_id, assessment_id, amount_minor_units)
         VALUES ($1, $2::uuid, $3::uuid, $4::bigint)`,
        [tenantA, statementIds[index], assessmentId, amount]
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
      [tenantA, verifierId]
    );
    const verifier = await createTestPlatformFinancePrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-dispute-payment-verifier",
      userId: verifierId
    });
    const app = express();
    let currentPrincipal = submitter;
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = currentPrincipal;
      next();
    });
    app.use(express.json());
    app.use("/api", createAuthenticatedApiRouter());

    const deniedManagerSubmission = await request(app)
      .post(`/api/commission/assessments/${assessmentIds[0]}/disputes`)
      .query({ tenantId: tenantA })
      .send({ reasonCode: "order_refunded", description: "The customer returned the order and the seller issued a refund." });
    expect(deniedManagerSubmission.status).toBe(404);

    currentPrincipal = disputeSubmitterOwner;
    const approvedSubmission = await request(app)
      .post(`/api/commission/assessments/${assessmentIds[0]}/disputes`)
      .query({ tenantId: tenantA })
      .send({ reasonCode: "order_refunded", description: "The customer returned the order and the seller issued a refund." });
    expect(approvedSubmission.status).toBe(201);
    const approvedId = approvedSubmission.body.disputeId as string;

    currentPrincipal = submitter;
    const managerReview = await request(app)
      .post(`/api/commission/disputes/${approvedId}/review`)
      .query({ tenantId: tenantA })
      .send({ decision: "approve", reason: "Attempted review by the submitting manager." });
    expect(managerReview.status).toBe(404);

    currentPrincipal = owner;
    const approved = await request(app)
      .post(`/api/commission/disputes/${approvedId}/review`)
      .query({ tenantId: tenantA })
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
      [tenantA, statementIds[0]]
    );
    expect(approvedStatement.rows[0]).toEqual({
      amount_due_minor_units: "1000",
      disputed_amount_minor_units: "300",
      payable_amount_minor_units: "700"
    });

    currentPrincipal = disputeSubmitterOwner;
    const rejectedSubmission = await request(app)
      .post(`/api/commission/assessments/${assessmentIds[1]}/disputes`)
      .query({ tenantId: tenantA })
      .send({ reasonCode: "incorrect_amount", description: "The assessed commission amount does not match the agreed order basis." });
    expect(rejectedSubmission.status).toBe(201);
    const rejectedId = rejectedSubmission.body.disputeId as string;
    currentPrincipal = owner;
    const partialPayment = await request(app)
      .post(`/api/commission/statements/${statementIds[1]}/payment-submissions`)
      .query({ tenantId: tenantA })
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
      .query({ tenantId: tenantA }).send({});
    expect(partialVerification.status).toBe(200);
    currentPrincipal = owner;

    const rejected = await request(app)
      .post(`/api/commission/disputes/${rejectedId}/review`)
      .query({ tenantId: tenantA })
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
      [tenantA, statementIds[1]]
    );
    expect(rejectedStatement.rows[0]).toEqual({
      amount_due_minor_units: "1000",
      disputed_amount_minor_units: "0",
      payable_amount_minor_units: "200",
      state: "closed"
    });

    const remainderPayment = await request(app)
      .post(`/api/commission/statements/${statementIds[1]}/payment-submissions`)
      .query({ tenantId: tenantA })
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
      .query({ tenantId: tenantA }).send({});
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
      [tenantA, statementIds[1]]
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
      [tenantA, assessmentIds]
    );
    const byId = new Map(states.rows.map(row => [row.assessment_id, row.state]));
    expect(byId.get(assessmentIds[0])).toBe("disputed");
    expect(byId.get(assessmentIds[1])).toBe("payable");

    const financialEntries = await adminPool.query(
      `SELECT count(*)::int AS count FROM rinovyx_financial_ledger
        WHERE tenant_id = $1 AND reference_id = ANY($2::uuid[])`,
      [tenantA, assessmentIds]
    );
    expect(financialEntries.rows[0]!.count).toBe(0);
  });


  it("keeps arrears-based suspension disabled even for a fully disputed statement balance", async () => {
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
    app.use("/api", createAuthenticatedApiRouter());

    const response = await request(app)
      .post("/api/commission/suspensions/start")
      .query({ tenantId: tenantB })
      .send({});
    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "commission_suspension_not_enabled_in_v01" });

    const suspensions = await adminPool.query(
      `SELECT count(*)::int AS count
         FROM rinovyx_merchant_service_suspensions
        WHERE tenant_id = $1 AND lifted_at IS NULL`,
      [tenantB]
    );
    expect(suspensions.rows[0]!.count).toBe(0);
  });

  it("fails closed without a configured commission rate and applies an explicit rate to the ledger", async () => {
    const rateTenant = `rate-assessment-${randomUUID()}`;
    const campaignId = randomUUID();
    const orderId = randomUUID();
    const rateProductId = randomUUID();
    await adminPool.query(
      "INSERT INTO tenants (id, name, currency_code, currency_minor_unit_exponent) VALUES ($1, $2, 'USD', 2)",
      [rateTenant, "Fixed Pilot Rate Assessment Tenant"]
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
       VALUES ($1::uuid, $2, 'Rate integration fixture', 'Versioned rate test', 'other', 'draft', $3)`,
      [campaignId, rateTenant, "RATE" + randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()]
    );
const fixtureClient = await adminPool.connect();
    try {
      await fixtureClient.query("BEGIN");
      await fixtureClient.query(
        "SELECT set_config('app.tenant_id', $1, true)",
        [rateTenant]
      );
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
      `UPDATE orders SET subtotal_minor_units = 10000, total_minor_units = 10000
        WHERE tenant_id = $1 AND order_id = $2::uuid`,
      [rateTenant, orderId]
    );
    await fixtureClient.query(
      `INSERT INTO rinovyx_order_financial_snapshots
         (snapshot_id, tenant_id, order_id, currency_code,
          currency_minor_unit_exponent, merchandise_subtotal_minor_units,
          discount_minor_units, tax_minor_units, shipping_minor_units,
          other_charge_minor_units, payable_total_minor_units, calculation_version)
       VALUES ($1::uuid, $2, $3::uuid, 'USD', 2, 10000, 0, 0, 0, 0, 10000,
               'legacy-subtotal-only-v1')`,
      [randomUUID(), rateTenant, orderId]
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
    app.use("/api", createAuthenticatedApiRouter());

    const paymentReceipt = await request(app)
      .post(`/api/store/orders/${orderId}/payment-receipt`)
      .query({ tenantId: rateTenant })
      .send({ idempotencyKey: `rate-fixture-receipt-${randomUUID()}` });
    expect(paymentReceipt.status, JSON.stringify(paymentReceipt.body)).toBe(201);

    const unconfigured = await request(app)
      .post(`/api/commission/orders/${orderId}/assess`)
      .query({ tenantId: rateTenant })
      .send({});
    expect(unconfigured.status).toBe(409);
    expect(unconfigured.body).toEqual({ error: "commission_rate_not_configured" });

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

    // Synthetic integration fixture only; production rates remain a Founder-approved policy decision.
    await adminPool.query(
      `INSERT INTO rinovyx_store_commission_rate_rules
         (rate_rule_id, tenant_id, version, rate_bps, effective_at, created_by_user_id, reason)
       VALUES ($1::uuid, $2, 1, 500, now() - interval '1 day', $3::uuid, 'Synthetic integration fixture')`,
      [randomUUID(), rateTenant, adminUserId]
    );

    const assessed = await request(app)
      .post(`/api/commission/orders/${orderId}/assess`)
      .query({ tenantId: rateTenant })
      .send({});
    expect(assessed.status, JSON.stringify(assessed.body)).toBe(201);
    expect(assessed.body.assessment).toMatchObject({
      rate_bps: 500,
      eligible_net_minor_units: "10000",
      commission_minor_units: "500"
    });

    const persisted = await adminPool.query<{
      rate_bps: number; commission_minor_units: string; ledger_rate_bps: string;
    }>(
      `SELECT a.rate_bps, a.commission_minor_units::text AS commission_minor_units,
              l.metadata->>'rateBps' AS ledger_rate_bps
         FROM rinovyx_commission_assessments a
         JOIN rinovyx_financial_ledger l
           ON l.tenant_id = a.tenant_id
          AND l.reference_id = a.assessment_id
          AND l.entry_type = 'commission_assessed'
        WHERE a.tenant_id = $1 AND a.order_id = $2::uuid`,
      [rateTenant, orderId]
    );
    expect(persisted.rows).toEqual([{
      rate_bps: 500,
      commission_minor_units: "500",
      ledger_rate_bps: "500"
    }]);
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
    const disputedSnapshotId = randomUUID();
    const futureAssessmentId = randomUUID();
    const futureOrderId = randomUUID();
    const futureSnapshotId = randomUUID();
    const nextAssessmentId = randomUUID();
    const nextOrderId = randomUUID();
    const nextSnapshotId = randomUUID();
    const adjustmentProductId = randomUUID();
    const adjustmentOrderFixtures = [
      { orderId: disputedOrderId, snapshotId: disputedSnapshotId, assessmentId: disputedAssessmentId, amount: "16000", receiptKey: "adjustment-disputed" },
      { orderId: futureOrderId, snapshotId: futureSnapshotId, assessmentId: futureAssessmentId, amount: "10000", receiptKey: "adjustment-future" },
      { orderId: nextOrderId, snapshotId: nextSnapshotId, assessmentId: nextAssessmentId, amount: "4000", receiptKey: "adjustment-next" }
    ];
    const adjustmentFixtureClient = await adminPool.connect();
    try {
      await adjustmentFixtureClient.query("BEGIN");
      await adjustmentFixtureClient.query("SELECT set_config('app.tenant_id', $1, true)", [tenantA]);
      await adjustmentFixtureClient.query(
        `INSERT INTO products (product_id, tenant_id, name, sku, price_minor_units)
         VALUES ($1::uuid, $2, 'Adjustment fixture product', $3, 16000)`,
        [adjustmentProductId, tenantA, "ADJ" + randomUUID().replaceAll("-", "").slice(0, 10)]
      );
      for (const fixture of adjustmentOrderFixtures) {
        await adjustmentFixtureClient.query(
          `INSERT INTO orders
             (order_id, tenant_id, status, currency_code, currency_minor_unit_exponent,
              subtotal_minor_units, total_minor_units, campaign_id)
           VALUES ($1::uuid, $2, 'draft', 'USD', 2, $3::bigint, $3::bigint, $4::uuid)`,
          [fixture.orderId, tenantA, fixture.amount, campaignId]
        );
        await adjustmentFixtureClient.query(
          `INSERT INTO order_items
             (order_item_id, tenant_id, order_id, product_id, product_name_snapshot,
              sku_snapshot, quantity, unit_price_minor_units, line_total_minor_units,
              currency_code, currency_minor_unit_exponent)
           VALUES ($1::uuid, $2, $3::uuid, $4::uuid, 'Adjustment fixture product',
                   NULL, 1, $5::bigint, $5::bigint, 'USD', 2)`,
          [randomUUID(), tenantA, fixture.orderId, adjustmentProductId, fixture.amount]
        );
        await adjustmentFixtureClient.query(
          `INSERT INTO rinovyx_order_financial_snapshots
             (snapshot_id, tenant_id, order_id, currency_code,
              currency_minor_unit_exponent, merchandise_subtotal_minor_units,
              discount_minor_units, tax_minor_units, shipping_minor_units,
              other_charge_minor_units, payable_total_minor_units, calculation_version)
           VALUES ($1::uuid, $2, $3::uuid, 'USD', 2, $4::bigint, 0, 0, 0, 0, $4::bigint,
                   'legacy-subtotal-only-v1')`,
          [fixture.snapshotId, tenantA, fixture.orderId, fixture.amount]
        );
        await adjustmentFixtureClient.query(
          `UPDATE orders SET status = 'confirmed', confirmed_at = now()
            WHERE tenant_id = $1 AND order_id = $2::uuid`,
          [tenantA, fixture.orderId]
        );
        await adjustmentFixtureClient.query(
          `UPDATE orders SET status = 'fulfilled', fulfilled_at = now()
            WHERE tenant_id = $1 AND order_id = $2::uuid`,
          [tenantA, fixture.orderId]
        );
        await adjustmentFixtureClient.query(
          `INSERT INTO rinovyx_order_payment_receipts
             (receipt_id, tenant_id, order_id, amount_minor_units, currency_code,
              currency_minor_unit_exponent, recorded_by_user_id, idempotency_key,
              financial_snapshot_id, calculation_version)
           VALUES ($1::uuid, $2, $3::uuid, $4::bigint, 'USD', 2, $5::uuid, $6,
                   $7::uuid, 'legacy-subtotal-only-v1')`,
          [randomUUID(), tenantA, fixture.orderId, fixture.amount, adminUserId,
           `${fixture.receiptKey}-${randomUUID()}`, fixture.snapshotId]
        );
      }
      await adjustmentFixtureClient.query("COMMIT");
    } catch (error) {
      await adjustmentFixtureClient.query("ROLLBACK");
      throw error;
    } finally {
      adjustmentFixtureClient.release();
    }
    const disputedStatementId = randomUUID();
    await adminPool.query(
      `INSERT INTO rinovyx_daily_settlement_statements
         (statement_id, tenant_id, settlement_date, currency_code,
          currency_minor_unit_exponent, gross_commission_minor_units,
          amount_due_minor_units, state, closed_at)
       VALUES ($1::uuid, $2, '2026-12-03', 'USD', 2, 800, 800, 'closed', now())`,
      [disputedStatementId, tenantA]
    );
    const assessmentClient = await adminPool.connect();
    try {
      await assessmentClient.query("BEGIN");
      await assessmentClient.query("SELECT set_config('app.tenant_id', $1, true)", [tenantA]);
      await assessmentClient.query(
        `INSERT INTO rinovyx_commission_assessments
           (assessment_id, tenant_id, order_id, campaign_id, currency_code,
            currency_minor_unit_exponent, eligible_net_minor_units, rate_bps,
            commission_minor_units, settlement_date, state,
            financial_snapshot_id, calculation_version)
         VALUES ($1::uuid, $2, $3::uuid, $4::uuid, 'USD', 2, 16000, 500, 800, '2026-12-03', 'payable', $9::uuid, 'legacy-subtotal-only-v1'),
                ($5::uuid, $2, $6::uuid, $4::uuid, 'USD', 2, 10000, 500, 500, '2026-12-04', 'payable', $10::uuid, 'legacy-subtotal-only-v1'),
                ($7::uuid, $2, $8::uuid, $4::uuid, 'USD', 2, 4000, 500, 200, '2026-12-05', 'payable', $11::uuid, 'legacy-subtotal-only-v1')`,
        [disputedAssessmentId, tenantA, disputedOrderId, campaignId, futureAssessmentId, futureOrderId,
         nextAssessmentId, nextOrderId, disputedSnapshotId, futureSnapshotId, nextSnapshotId]
      );
      await assessmentClient.query("COMMIT");
    } catch (error) {
      await assessmentClient.query("ROLLBACK"); throw error;
    } finally { assessmentClient.release(); }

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
    app.use("/api", createAuthenticatedApiRouter());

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
    app.use("/api", createAuthenticatedApiRouter());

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
      [campaignId, tenantA, sourceCode, secondCampaignId, secondSourceCode,
        foreignCampaignId, tenantB, foreignSourceCode]
    );

    const productId = randomUUID();
    await adminPool.query(
      `INSERT INTO products (product_id, tenant_id, name, price_minor_units)
       VALUES ($1::uuid, $2, 'Attribution test product', 12500)`,
      [productId, tenantA]
    );

    const lead = await request(app)
      .post("/api/store/customers")
      .query({ tenantId: tenantA })
      .send({ recordType: "lead", name: "Campaign attributed lead", sourceCode });
    expect(lead.status, JSON.stringify(lead.body)).toBe(201);
    const customerId = lead.body.customerId as string;

    const order = await request(app)
      .post("/api/store/orders")
      .query({ tenantId: tenantA })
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
      [tenantA, customerId]
    );
    expect(attribution.rows).toHaveLength(1);
    expect(attribution.rows[0]).toEqual({
      customer_campaign_id: campaignId,
      order_campaign_id: campaignId
    });

    const secondLead = await request(app)
      .post("/api/store/customers")
      .query({ tenantId: tenantA })
      .send({ recordType: "lead", name: "Second campaign lead", sourceCode: secondSourceCode });
    expect(secondLead.status).toBe(201);
    const reassigned = await request(app)
      .patch(`/api/store/orders/${order.body.orderId}`)
      .query({ tenantId: tenantA })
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
      [tenantA, secondLead.body.customerId]
    );
    expect(reassignedAttribution.rows).toHaveLength(1);
    expect(reassignedAttribution.rows[0]).toEqual({
      customer_campaign_id: secondCampaignId,
      order_campaign_id: secondCampaignId
    });

    const crossTenant = await request(app)
      .post("/api/store/customers")
      .query({ tenantId: tenantA })
      .send({ recordType: "lead", name: "Foreign source must fail", sourceCode: foreignSourceCode });
    expect(crossTenant.status).toBe(422);
    expect(crossTenant.body).toEqual({ error: "campaign_not_attributable" });
  });

  it("propagates an active tenant campaign source from lead to order and rejects another tenant's source", async () => {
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
    app.use("/api", createAuthenticatedApiRouter());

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
      [campaignId, tenantA, sourceCode, secondCampaignId, secondSourceCode,
        foreignCampaignId, tenantB, foreignSourceCode]
    );

    const productId = randomUUID();
    await adminPool.query(
      `INSERT INTO products (product_id, tenant_id, name, price_minor_units)
       VALUES ($1::uuid, $2, 'Attribution test product', 12500)`,
      [productId, tenantA]
    );

    const lead = await request(app)
      .post("/api/store/customers")
      .query({ tenantId: tenantA })
      .send({ recordType: "lead", name: "Campaign attributed lead", sourceCode });
    expect(lead.status, JSON.stringify(lead.body)).toBe(201);
    const customerId = lead.body.customerId as string;

    const order = await request(app)
      .post("/api/store/orders")
      .query({ tenantId: tenantA })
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
      [tenantA, customerId]
    );
    expect(attribution.rows).toHaveLength(1);
    expect(attribution.rows[0]).toEqual({
      customer_campaign_id: campaignId,
      order_campaign_id: campaignId
    });

    const secondLead = await request(app)
      .post("/api/store/customers")
      .query({ tenantId: tenantA })
      .send({ recordType: "lead", name: "Second campaign lead", sourceCode: secondSourceCode });
    expect(secondLead.status).toBe(201);
    const reassigned = await request(app)
      .patch(`/api/store/orders/${order.body.orderId}`)
      .query({ tenantId: tenantA })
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
      [tenantA, secondLead.body.customerId]
    );
    expect(reassignedAttribution.rows).toHaveLength(1);
    expect(reassignedAttribution.rows[0]).toEqual({
      customer_campaign_id: secondCampaignId,
      order_campaign_id: secondCampaignId
    });

    const crossTenant = await request(app)
      .post("/api/store/customers")
      .query({ tenantId: tenantA })
      .send({ recordType: "lead", name: "Foreign source must fail", sourceCode: foreignSourceCode });
    expect(crossTenant.status).toBe(422);
    expect(crossTenant.body).toEqual({ error: "campaign_not_attributable" });
  });

  it("propagates an active tenant campaign source from lead to order and rejects another tenant's source", async () => {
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
    app.use("/api", createAuthenticatedApiRouter());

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
      [campaignId, tenantA, sourceCode, secondCampaignId, secondSourceCode,
        foreignCampaignId, tenantB, foreignSourceCode]
    );

    const productId = randomUUID();
    await adminPool.query(
      `INSERT INTO products (product_id, tenant_id, name, price_minor_units)
       VALUES ($1::uuid, $2, 'Attribution test product', 12500)`,
      [productId, tenantA]
    );

    const lead = await request(app)
      .post("/api/store/customers")
      .query({ tenantId: tenantA })
      .send({ recordType: "lead", name: "Campaign attributed lead", sourceCode });
    expect(lead.status, JSON.stringify(lead.body)).toBe(201);
    const customerId = lead.body.customerId as string;

    const order = await request(app)
      .post("/api/store/orders")
      .query({ tenantId: tenantA })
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
      [tenantA, customerId]
    );
    expect(attribution.rows).toHaveLength(1);
    expect(attribution.rows[0]).toEqual({
      customer_campaign_id: campaignId,
      order_campaign_id: campaignId
    });

    const secondLead = await request(app)
      .post("/api/store/customers")
      .query({ tenantId: tenantA })
      .send({ recordType: "lead", name: "Second campaign lead", sourceCode: secondSourceCode });
    expect(secondLead.status).toBe(201);
    const reassigned = await request(app)
      .patch(`/api/store/orders/${order.body.orderId}`)
      .query({ tenantId: tenantA })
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
      [tenantA, secondLead.body.customerId]
    );
    expect(reassignedAttribution.rows).toHaveLength(1);
    expect(reassignedAttribution.rows[0]).toEqual({
      customer_campaign_id: secondCampaignId,
      order_campaign_id: secondCampaignId
    });

    const crossTenant = await request(app)
      .post("/api/store/customers")
      .query({ tenantId: tenantA })
      .send({ recordType: "lead", name: "Foreign source must fail", sourceCode: foreignSourceCode });
    expect(crossTenant.status).toBe(422);
    expect(crossTenant.body).toEqual({ error: "campaign_not_attributable" });
  });



  it("completes the campaign-to-order-to-commission-and-manual-settlement journey under real PostgreSQL RLS", async () => {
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
    app.use(createRinovyxStoreRouter(appPool, sharedSellerStoreCapability.port));
    app.use(createRinovyxCustomerRouter(appPool, sharedCustomerReadCapability.port, sharedCustomerWriteCapability.port));
    app.use(createRinovyxOrderRouter(appPool, sharedOrderReadCapability.port, sharedOrderDraftCapability.port, sharedOrderInventoryCapability.port, undefined, sharedOrderStateTransitionCapability.port));
    app.use("/api", createRinovyxAuthenticatedApiRouter(
      appPool, testPlatformFinanceMfaPolicy,
      undefined, sharedSellerStoreCapability.port,
      sharedOrderReadCapability.port,
      sharedOrderDraftCapability.port,
      sharedOrderFulfillmentCapability.port,
      sharedOrderInventoryCapability.port,
      undefined, undefined, undefined,
      sharedOrderPaymentReceiptCapability.port,
      sharedOrderStateTransitionCapability.port,
      sharedOrderCaseCapability.port,
      sharedCustomerReadCapability.port,
      sharedCustomerWriteCapability.port,
      sharedFollowUpCapability.port,
      sharedGrowthReadCapability.port
    ));

    const createdCampaign = await request(app)
      .post("/api/marketing/campaigns").query({ tenantId: tenantA })
      .send({ name: "Revenue flow campaign", objective: "Verify attributed sale and commission", channel: "instagram" });
    expect(createdCampaign.status, JSON.stringify(createdCampaign.body)).toBe(201);
    const campaignId = createdCampaign.body.campaign.campaignId as string;
    const sourceCode = createdCampaign.body.campaign.sourceCode as string;

    const activated = await request(app)
      .patch(`/api/marketing/campaigns/${campaignId}`).query({ tenantId: tenantA })
      .send({ status: "active" });
    expect(activated.status, JSON.stringify(activated.body)).toBe(200);

    const draft = await request(app)
      .post(`/api/marketing/campaigns/${campaignId}/generate-draft`).query({ tenantId: tenantA })
      .send({});
    expect(draft.status, JSON.stringify(draft.body)).toBe(200);
    expect(draft.body.campaign.contentDraft).toEqual(expect.any(String));

    const marketingAudit = await adminPool.query<{
      event_type: string; outcome: string; resource_id: string;
    }>(
      `SELECT event_type, outcome, resource_id
         FROM security_audit_events
        WHERE tenant_id = $1 AND resource_type = 'rinovyx.marketing_campaign'
          AND resource_id = $2
        ORDER BY occurred_at ASC`,
      [tenantA, campaignId]
    );
    expect(marketingAudit.rows).toHaveLength(3);
    expect(marketingAudit.rows.every(row =>
      row.event_type === "privileged.action" && row.outcome === "succeeded"
    )).toBe(true);

    const product = await request(app).post("/store/products").query({ tenantId: tenantA })
      .send({ name: "Revenue flow product", sku: `REV-${randomUUID()}`, price: "100.00" });
    expect(product.status).toBe(201);
    const productId = product.body.productId as string;

    const lead = await request(app).post("/store/customers").query({ tenantId: tenantA })
      .send({ recordType: "lead", name: "Campaign-attributed lead", sourceCode });
    expect(lead.status, JSON.stringify(lead.body)).toBe(201);
    const customerId = lead.body.customerId as string;

    const order = await request(app).post("/store/orders").query({ tenantId: tenantA })
      .send({ customerId, items: [{ productId, quantity: 1 }] });
    expect(order.status, JSON.stringify(order.body)).toBe(201);
    const orderId = order.body.orderId as string;

    const confirmed = await request(app).post(`/store/orders/${orderId}/confirm`)
      .query({ tenantId: tenantA }).send({});
    expect(confirmed.status).toBe(200);
    for (const expectedFulfillmentStatus of ["preparing", "dispatched", "completed"]) {
      const advanced = await request(app)
        .post(`/api/store/orders/${orderId}/fulfillment/advance`)
        .query({ tenantId: tenantA })
        .send({});
      expect(advanced.status, JSON.stringify(advanced.body)).toBe(200);
      expect(advanced.body.fulfillmentStatus).toBe(expectedFulfillmentStatus);
    }
    const fulfilled = await request(app).post(`/store/orders/${orderId}/fulfill`)
      .query({ tenantId: tenantA }).send({});
    expect(fulfilled.status).toBe(200);

    // Backdate only the synthetic fixture so the daily close endpoint accepts it.
    const fulfilledAt = new Date("2025-01-15T12:00:00.000Z");
    await adminPool.query(
      "UPDATE orders SET fulfilled_at = $3 WHERE tenant_id = $1 AND order_id = $2::uuid",
      [tenantA, orderId, fulfilledAt]
    );

    const paymentReceipt = await request(app)
      .post(`/api/store/orders/${orderId}/payment-receipt`)
      .query({ tenantId: tenantA })
      .send({ idempotencyKey: `revenue-fixture-receipt-${randomUUID()}` });
    expect(paymentReceipt.status, JSON.stringify(paymentReceipt.body)).toBe(201);

    // Synthetic integration fixture only; no production commission rate is approved.
    await adminPool.query(
      `INSERT INTO rinovyx_store_commission_rate_rules
         (rate_rule_id, tenant_id, version, rate_bps, effective_at, created_by_user_id, reason)
       VALUES ($1::uuid, $2, 1, 500, now() - interval '1 day', $3::uuid, 'Synthetic revenue-flow fixture')`,
      [randomUUID(), tenantA, adminUserId]
    );

    const assessmentResponse = await request(app)
      .post(`/api/commission/orders/${orderId}/assess`).query({ tenantId: tenantA })
      .send({});
    expect(assessmentResponse.status, JSON.stringify(assessmentResponse.body)).toBe(201);
    const assessment = assessmentResponse.body.assessment as {
      assessment_id: string; commission_minor_units: string; settlement_date: string; state: string;
    };
    expect(assessment.state).toBe("payable");
    expect(BigInt(assessment.commission_minor_units)).toBeGreaterThan(0n);

    const attribution = await adminPool.query(
      `SELECT c.campaign_id::text AS customer_campaign_id, o.campaign_id::text AS order_campaign_id
         FROM customers c JOIN orders o
           ON o.tenant_id = c.tenant_id AND o.customer_id = c.customer_id
        WHERE c.tenant_id = $1 AND c.customer_id = $2::uuid AND o.order_id = $3::uuid`,
      [tenantA, customerId, orderId]
    );
    expect(attribution.rows).toEqual([{
      customer_campaign_id: campaignId, order_campaign_id: campaignId
    }]);

    const closeResponses = await Promise.all([
      request(app).post("/api/commission/settlements/close")
        .query({ tenantId: tenantA }).send({ settlementDate: assessment.settlement_date }),
      request(app).post("/api/commission/settlements/close")
        .query({ tenantId: tenantA }).send({ settlementDate: assessment.settlement_date })
    ]);
    expect(closeResponses.every(response => response.status === 200)).toBe(true);
    expect(closeResponses[0]!.body.statements).toEqual(closeResponses[1]!.body.statements);
    const closed = closeResponses[0]!;
    const statementId = closed.body.statements.find(
      (item: { currencyCode: string }) => item.currencyCode === "USD"
    )?.statementId as string | undefined;
    expect(statementId).toBeTruthy();

    // Posted adjustment credits are carried forward FIFO and reduce the amount
    // payable. Submit the statement's actual remaining balance, not gross commission.
    const statementRead = await request(app)
      .get("/api/commission/statements").query({ tenantId: tenantA });
    expect(statementRead.status, JSON.stringify(statementRead.body)).toBe(200);
    const statement = statementRead.body.statements.find(
      (item: { statement_id: string }) => item.statement_id === statementId
    ) as { payable_amount_minor_units: string } | undefined;
    expect(statement).toBeDefined();
    expect(BigInt(statement!.payable_amount_minor_units)).toBeGreaterThan(0n);

    const paymentIdempotencyKey = `revenue-flow-${randomUUID()}`;
    const paymentSubmissionRequest = {
      amountMinorUnits: statement!.payable_amount_minor_units,
      currencyCode: "USD",
      paymentReference: "synthetic-manual-verification",
      idempotencyKey: paymentIdempotencyKey
    };
    const paymentSubmission = await request(app)
      .post(`/api/commission/statements/${statementId}/payment-submissions`)
      .query({ tenantId: tenantA }).send(paymentSubmissionRequest);
    expect(paymentSubmission.status, JSON.stringify(paymentSubmission.body)).toBe(201);
    const paymentSubmissionId = paymentSubmission.body.submission.payment_submission_id as string;

    const replayedSubmission = await request(app)
      .post(`/api/commission/statements/${statementId}/payment-submissions`)
      .query({ tenantId: tenantA }).send(paymentSubmissionRequest);
    expect(replayedSubmission.status, JSON.stringify(replayedSubmission.body)).toBe(200);
    expect(replayedSubmission.body.idempotent).toBe(true);
    expect(replayedSubmission.body.submission.payment_submission_id).toBe(paymentSubmissionId);

    const selfVerification = await request(app)
      .post(`/api/platform/finance/payment-submissions/${paymentSubmissionId}/verify`)
      .query({ tenantId: tenantA }).send({});
    expect(selfVerification.status, JSON.stringify(selfVerification.body)).toBe(404);
    expect(selfVerification.body).toEqual({ error: "platform_resource_not_found" });
    const paymentAfterSelfVerification = await adminPool.query<{ state: string }>(
      `SELECT state FROM rinovyx_settlement_payment_submissions
        WHERE tenant_id = $1 AND payment_submission_id = $2::uuid`,
      [tenantA, paymentSubmissionId]
    );
    expect(paymentAfterSelfVerification.rows[0]?.state).toBe("submitted");

    // Platform access administration is not finance authority.
    const accessAdminId = randomUUID();
    await adminPool.query("INSERT INTO users (id) VALUES ($1)", [accessAdminId]);
    await adminPool.query(
      "INSERT INTO platform_staff_accounts (user_id, created_by_user_id) VALUES ($1::uuid, $2::uuid)",
      [accessAdminId, adminUserId]
    );
    await adminPool.query(
      "INSERT INTO platform_staff_role_assignments (user_id, role_key, assigned_by_user_id) VALUES ($1::uuid, 'platform_access_admin', $2::uuid)",
      [accessAdminId, adminUserId]
    );
    const accessAdminPrincipal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-platform-access-admin",
      userId: accessAdminId
    });
    const accessAdminApp = express();
    accessAdminApp.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = accessAdminPrincipal;
      next();
    });
    accessAdminApp.use(express.json());
    accessAdminApp.use("/api", createAuthenticatedApiRouter());
    const accessAdminAttempt = await request(accessAdminApp)
      .post(`/api/platform/finance/payment-submissions/${paymentSubmissionId}/verify`)
      .send({});
    expect(accessAdminAttempt.status).toBe(404);
    expect(accessAdminAttempt.body).toEqual({ error: "platform_resource_not_found" });
    const paymentAfterAccessAdminAttempt = await adminPool.query<{ state: string }>(
      `SELECT state FROM rinovyx_settlement_payment_submissions
        WHERE tenant_id = $1 AND payment_submission_id = $2::uuid`,
      [tenantA, paymentSubmissionId]
    );
    expect(paymentAfterAccessAdminAttempt.rows[0]?.state).toBe("submitted");

    // A distinct tenant owner is the independent reconciliation actor.
    const generationBeforeStaffAssignment = await adminPool.query<{ generation: number }>(
      "SELECT session_security_generation AS generation FROM users WHERE id = $1::uuid",
      [directoryUserId]
    );
    await adminPool.query(
      `INSERT INTO tenant_memberships (tenant_id, user_id, internal_user_id, role)
       VALUES ($1, $2::text, $2::uuid, 'owner')`,
      [tenantA, directoryUserId]
    );
    await adminPool.query(
      "INSERT INTO platform_staff_accounts (user_id, created_by_user_id) VALUES ($1::uuid, $2::uuid)",
      [directoryUserId, adminUserId]
    );
    await adminPool.query(
      "INSERT INTO platform_staff_role_assignments (user_id, role_key, assigned_by_user_id) VALUES ($1::uuid, 'platform_finance_verifier', $2::uuid)",
      [directoryUserId, adminUserId]
    );
    const generationAfterStaffAssignment = await adminPool.query<{ generation: number }>(
      "SELECT session_security_generation AS generation FROM users WHERE id = $1::uuid",
      [directoryUserId]
    );
    expect(generationAfterStaffAssignment.rows[0]?.generation)
      .toBe(generationBeforeStaffAssignment.rows[0]!.generation + 1);
    const verifierPrincipal = await createTestPlatformFinancePrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-independent-payment-verifier",
      userId: directoryUserId
    });
    const unboundPlatformDecision = await appPool.query<{ decision: string }>(
      "SELECT public.platform_check_permission($1::uuid, $2) AS decision",
      [directoryUserId, "platform.finance.payment.verify"]
    );
    expect(unboundPlatformDecision.rows[0]?.decision).toBe("staff_inactive");
    const verifierApp = express();
    verifierApp.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = verifierPrincipal;
      next();
    });
    verifierApp.use(express.json());
    verifierApp.use("/api", createAuthenticatedApiRouter());

    const verified = await request(verifierApp)
      .post(`/api/platform/finance/payment-submissions/${paymentSubmissionId}/verify`)
      .query({ tenantId: tenantA }).send({});
    expect(verified.status, JSON.stringify(verified.body)).toBe(200);
    expect(verified.body.verified).toBe(true);

    const financialEvidence = await adminPool.query<{
      entry_type: string; amount_minor_units: string;
    }>(
      `SELECT entry_type, amount_minor_units::text AS amount_minor_units
         FROM rinovyx_financial_ledger
        WHERE tenant_id = $1 AND (
          (entry_type = 'commission_assessed' AND reference_id = $2::uuid) OR
          (entry_type = 'settlement_verified' AND reference_id = $3::uuid)
        )
        ORDER BY entry_type`,
      [tenantA, assessment.assessment_id, statementId]
    );
    expect(financialEvidence.rows.map(row => row.entry_type).sort())
      .toEqual(["commission_assessed", "settlement_verified"]);
    const finalStatement = await request(app).get("/api/commission/statements")
      .query({ tenantId: tenantA });
    expect(finalStatement.status).toBe(200);
    expect(finalStatement.body.statements).toEqual(expect.arrayContaining([
      expect.objectContaining({ statement_id: statementId, state: "settled" })
    ]));
  });


  it("does not create arrears-based suspensions in V0.1 when overdue statements exist", async () => {
    const suspensionTenant = `suspension-${randomUUID()}`;
    await adminPool.query(
      "INSERT INTO tenants (id, name, currency_code, currency_minor_unit_exponent) VALUES ($1, $2, 'USD', 2)",
      [suspensionTenant, "Suspension integration tenant"]
    );
    await adminPool.query(
      `INSERT INTO tenant_memberships (tenant_id, user_id, internal_user_id, role)
       VALUES ($1, $2::text, $2::uuid, 'owner')`,
      [suspensionTenant, adminUserId]
    );

    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Tehran", year: "numeric", month: "2-digit", day: "2-digit"
    }).format(new Date());
    const [year, month, day] = today.split("-").map(Number);
    const latestDate = new Date(Date.UTC(year!, month! - 1, day! - 1)).toISOString().slice(0, 10);
    const olderDate = new Date(Date.UTC(year!, month! - 1, day! - 2)).toISOString().slice(0, 10);
    const olderStatementId = randomUUID();
    const latestStatementId = randomUUID();
    await adminPool.query(
      `INSERT INTO rinovyx_daily_settlement_statements
         (statement_id, tenant_id, settlement_date, currency_code,
          currency_minor_unit_exponent, gross_commission_minor_units,
          adjustment_minor_units, amount_due_minor_units, state, closed_at)
       VALUES
         ($1::uuid, $2, $3::date, 'USD', 2, 100, 0, 100, 'closed', now()),
         ($4::uuid, $2, $5::date, 'USD', 2, 200, 0, 200, 'closed', now())`,
      [olderStatementId, suspensionTenant, olderDate, latestStatementId, latestDate]
    );

    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-suspension-owner",
      userId: adminUserId
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use("/api", createAuthenticatedApiRouter());

    const callerDateAttempt = await request(app)
      .post("/api/commission/suspensions/start")
      .query({ tenantId: suspensionTenant })
      .send({ settlementDate: olderDate });
    expect(callerDateAttempt.status).toBe(400);
    expect(callerDateAttempt.body).toEqual({ error: "empty_body_required" });

    const started = await request(app)
      .post("/api/commission/suspensions/start")
      .query({ tenantId: suspensionTenant })
      .send({});
    expect(started.status).toBe(404);
    expect(started.body).toEqual({ error: "commission_suspension_not_enabled_in_v01" });

    const persisted = await adminPool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM rinovyx_merchant_service_suspensions WHERE tenant_id = $1",
      [suspensionTenant]
    );
    expect(persisted.rows[0]?.count).toBe(0);
  });

  it("blocks every configured commercial-write permission for a suspended tenant under real PostgreSQL RLS", async () => {
    const suspensionTenant = `tenant-suspension-matrix-${randomUUID()}`;
    const statementId = randomUUID();
    const suspensionId = randomUUID();
    const now = new Date();
    const minimumUntil = new Date(now.getTime() + 24 * 60 * 60 * 1000);

    await adminPool.query(
      `INSERT INTO tenants (id, name, currency_code, currency_minor_unit_exponent)
       VALUES ($1, 'Suspension Permission Matrix', 'USD', 2)`,
      [suspensionTenant]
    );
    await adminPool.query(
      `INSERT INTO tenant_memberships (tenant_id, user_id, internal_user_id, role)
       VALUES ($1, $2::text, $2::uuid, 'owner')`,
      [suspensionTenant, adminUserId]
    );
    await adminPool.query(
      `INSERT INTO rinovyx_daily_settlement_statements
         (statement_id, tenant_id, settlement_date, currency_code,
          currency_minor_unit_exponent, gross_commission_minor_units,
          amount_due_minor_units, state, closed_at)
       VALUES ($1::uuid, $2, '2099-01-01', 'USD', 2, 100, 100, 'closed', now())`,
      [statementId, suspensionTenant]
    );
    await adminPool.query(
      `INSERT INTO rinovyx_merchant_service_suspensions
         (suspension_id, tenant_id, statement_id, suspended_at, cutoff_at, minimum_until)
       VALUES ($1::uuid, $2, $3::uuid, $4::timestamptz, $4::timestamptz, $5::timestamptz)`,
      [suspensionId, suspensionTenant, statementId, now.toISOString(), minimumUntil.toISOString()]
    );

    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-suspension-permission-matrix",
      userId: adminUserId
    });
    const tenantPool = createTenantSqlPool(appPool);
    const auditSink = new PostgresSecurityAuditSink(appPool);
    const blockedPermissions = [
      "customer.create",
      "customer.update",
      "customer.delete",
      "customer.followup.manage",
      "product.create",
      "product.update",
      "product.delete",
      "order.create",
      "order.update",
      "order.cancel",
      "marketing.manage",
      "sales.reply.suggest"
    ] as const;

    for (const permission of blockedPermissions) {
      const execute = vi.fn(async () => "must-not-run");
      await expect(runAuthorizedTenantOperation({
        pool: tenantPool,
        principal,
        tenantId: suspensionTenant,
        resourceTenantId: suspensionTenant,
        permission,
        audit: { sink: auditSink, correlationId: randomUUID() },
        execute
      })).rejects.toBeInstanceOf(MerchantSuspendedError);
      expect(execute).not.toHaveBeenCalled();
    }

    const debtResolution = await runAuthorizedTenantOperation({
      pool: tenantPool,
      principal,
      tenantId: suspensionTenant,
      resourceTenantId: suspensionTenant,
      permission: "commission.manage",
      audit: { sink: auditSink, correlationId: randomUUID() },
      execute: async () => "debt-resolution-available"
    });
    expect(debtResolution).toBe("debt-resolution-available");

    const denialCount = await adminPool.query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM security_audit_events
        WHERE tenant_id = $1
          AND resource_type = 'rinovyx.merchant_suspension'
          AND resource_id = $2
          AND reason_code = 'merchant_suspended'`,
      [suspensionTenant, suspensionId]
    );
    expect(Number(denialCount.rows[0]?.count)).toBe(blockedPermissions.length);
  });


  it("enforces the 20-product pilot cap under concurrent PostgreSQL writes and blocks over-cap restores", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-pilot-capacity-concurrency",
      userId: adminUserId
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createRinovyxStoreRouter(appPool, sharedSellerStoreCapability.port));

    const before = await adminPool.query<{ active_count: number | string }>(
      "SELECT count(*)::int AS active_count FROM products WHERE tenant_id = $1 AND archived_at IS NULL",
      [tenantA]
    );
    const activeBefore = Number(before.rows[0]?.active_count ?? 0);
    expect(activeBefore).toBeLessThan(20);
    const availableSlots = 20 - activeBefore;

    const attempts = await Promise.all(
      Array.from({ length: availableSlots + 6 }, (_, index) =>
        request(app)
          .post("/store/products")
          .query({ tenantId: tenantA })
          .send({
            name: `Concurrent pilot product ${index}`,
            sku: `PILOT-CONCURRENT-${randomUUID()}`,
            price: "1.00"
          })
      )
    );

    const created = attempts.filter(result => result.status === 201);
    const rejected = attempts.filter(result => result.status === 409);
    expect(created).toHaveLength(availableSlots);
    expect(rejected).toHaveLength(6);
    expect(rejected.every(result =>
      result.body.error === "active_product_limit_reached" &&
      result.body.activeProductLimit === 20
    )).toBe(true);

    const archivedProductId = created[0]?.body.productId as string | undefined;
    expect(archivedProductId).toMatch(/^[0-9a-f-]{36}$/iu);

    const archived = await request(app)
      .patch(`/store/products/${archivedProductId}/archive`)
      .query({ tenantId: tenantA })
      .send({ archived: true });
    expect(archived.status).toBe(200);

    const replacement = await request(app)
      .post("/store/products")
      .query({ tenantId: tenantA })
      .send({
        name: "Pilot replacement product",
        sku: `PILOT-REPLACEMENT-${randomUUID()}`,
        price: "1.00"
      });
    expect(replacement.status).toBe(201);

    const restored = await request(app)
      .patch(`/store/products/${archivedProductId}/archive`)
      .query({ tenantId: tenantA })
      .send({ archived: false });
    expect(restored.status).toBe(409);
    expect(restored.body).toEqual({
      error: "active_product_limit_reached",
      activeProductLimit: 20
    });

    const after = await adminPool.query<{ active_count: number | string }>(
      "SELECT count(*)::int AS active_count FROM products WHERE tenant_id = $1 AND archived_at IS NULL",
      [tenantA]
    );
    expect(Number(after.rows[0]?.active_count)).toBe(20);
  });

});