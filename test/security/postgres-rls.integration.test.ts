import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { createPostgresPool } from "../../src/persistence/postgres-pool.js";
import { createTenantSqlPool } from "../../src/persistence/postgres-pool-adapter.js";
import {
  TenantAuthorizationError,
  withTenantTransaction
} from "../../src/persistence/tenant-transaction.js";
import { createTestPrincipal } from "./test-principal.js";

const databaseUrl = process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe = describe.skipIf(!databaseUrl);

postgresDescribe("PostgreSQL tenant RLS integration", () => {
  let adminPool: Pool;
  let appPool: Pool;
  let roleName: string;
  let tenantA: string;
  let tenantB: string;
  let userId: string;

  beforeAll(async () => {
    adminPool = new Pool({ connectionString: databaseUrl, ssl: false });
    roleName = `infinyx_test_${randomUUID().replaceAll("-", "")}`;
    const password = randomBytes(32).toString("hex");
    tenantA = `tenant-a-${randomUUID()}`;
    tenantB = `tenant-b-${randomUUID()}`;
    userId = randomUUID();

    await adminPool.query(
      `CREATE ROLE ${roleName} LOGIN PASSWORD '${password}' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`
    );
    await adminPool.query("GRANT USAGE ON SCHEMA public TO " + roleName);
    await adminPool.query(
      "GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE tenants, tenant_memberships TO " + roleName
    );
    await adminPool.query(
      "INSERT INTO tenants (id, name) VALUES ($1, $2), ($3, $4)",
      [tenantA, "Tenant A", tenantB, "Tenant B"]
    );
    await adminPool.query("INSERT INTO users (id) VALUES ($1)", [userId]);
    await adminPool.query(
      `INSERT INTO tenant_memberships (tenant_id, user_id, internal_user_id, role)
       VALUES ($1, $2, $2::uuid, 'viewer')`,
      [tenantA, userId]
    );

    const appUrl = new URL(databaseUrl!);
    appUrl.username = roleName;
    appUrl.password = password;
    appPool = createPostgresPool({
      DATABASE_URL: appUrl.toString(),
      DATABASE_SSL: "disable",
      NODE_ENV: "test"
    });
  }, 30_000);

  afterAll(async () => {
    await appPool?.end();
    if (adminPool) {
      if (tenantA && tenantB) {
        await adminPool.query(
          "DELETE FROM tenant_memberships WHERE tenant_id = ANY($1::text[])",
          [[tenantA, tenantB]]
        );
        await adminPool.query(
          "DELETE FROM tenants WHERE id = ANY($1::text[])",
          [[tenantA, tenantB]]
        );
      }
      if (userId) await adminPool.query("DELETE FROM users WHERE id = $1", [userId]);
      if (roleName) {
        await adminPool.query("DROP OWNED BY " + roleName);
        await adminPool.query("DROP ROLE " + roleName);
      }
      await adminPool.end();
    }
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
});
