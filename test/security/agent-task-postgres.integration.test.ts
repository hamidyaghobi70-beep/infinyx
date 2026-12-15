import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { createPostgresPool } from "../../src/persistence/postgres-pool.js";
import { createTenantSqlPool } from "../../src/persistence/postgres-pool-adapter.js";
import { PostgresAgentTaskStore } from "../../src/agent/postgres-agent-task-store.js";
import { createTestPrincipal } from "./test-principal.js";

const databaseUrl = process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe = describe.skipIf(!databaseUrl);

postgresDescribe("PostgreSQL agent task persistence", () => {
  const tenantA = `agent-task-a-${randomUUID()}`;
  const tenantB = `agent-task-b-${randomUUID()}`;
  const tenantDenied = `agent-task-denied-${randomUUID()}`;
  const tenantViewer = `agent-task-viewer-${randomUUID()}`;
  const userId = randomUUID();
  let adminPool: Pool;
  let appPool: Pool;
  let store: PostgresAgentTaskStore;
  let principal: Awaited<ReturnType<typeof createTestPrincipal>>;

  beforeAll(async () => {
    adminPool = new Pool({ connectionString: databaseUrl });
    appPool = createPostgresPool();
    store = new PostgresAgentTaskStore(createTenantSqlPool(appPool));
    await adminPool.query("INSERT INTO users (id) VALUES ($1::uuid)", [userId]);
    for (const tenantId of [tenantA, tenantB, tenantDenied, tenantViewer]) {
      await adminPool.query(
        "INSERT INTO tenants (id, name, currency_code, currency_minor_unit_exponent) VALUES ($1, $2, 'USD', 2)",
        [tenantId, "Agent task persistence fixture"]
      );
    }
    for (const tenantId of [tenantA, tenantB]) {
      await adminPool.query(
        `INSERT INTO tenant_memberships (tenant_id, user_id, internal_user_id, role)
         VALUES ($1, $2::text, $2::uuid, 'owner')`,
        [tenantId, userId]
      );
    }
    await adminPool.query(
      "INSERT INTO tenant_memberships (tenant_id, user_id, internal_user_id, role) VALUES ($1, $2::text, $2::uuid, 'viewer')",
      [tenantViewer, userId]
    );
    principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-agent-task-persistence",
      userId
    });
  }, 30_000);

  afterAll(async () => {
    if (adminPool) {
      for (const tenantId of [tenantA, tenantB, tenantDenied, tenantViewer]) {
        await adminPool.query("DELETE FROM public.rinovyx_agent_task_records WHERE tenant_id = $1", [tenantId]);
      }
      await adminPool.end();
    }
    await appPool?.end();
  });

  it("isolates task IDs by tenant and persona and enforces optimistic revisions", async () => {
    const task = {
      taskId: "same-task-id",
      status: "running" as const,
      executionState: "running" as const,
      startedAt: Date.now()
    };
    const hanaA = { tenantId: tenantA, agentId: "hana" as const };
    const hamidA = { tenantId: tenantA, agentId: "hamid" as const };
    const hanaB = { tenantId: tenantB, agentId: "hana" as const };

    await expect(store.create(principal, hanaA, task)).resolves.toEqual({ status: "created", revision: 1 });
    await expect(store.create(principal, hamidA, task)).resolves.toEqual({ status: "created", revision: 1 });
    await expect(store.create(principal, hanaB, task)).resolves.toEqual({ status: "created", revision: 1 });
    await expect(store.read(principal, hanaA, task.taskId)).resolves.toMatchObject({ taskId: task.taskId, revision: 1 });
    await expect(store.read(principal, hamidA, task.taskId)).resolves.toMatchObject({ taskId: task.taskId, revision: 1 });
    await expect(store.read(principal, hanaB, task.taskId)).resolves.toMatchObject({ taskId: task.taskId, revision: 1 });

    const completed = {
      ...task,
      status: "completed" as const,
      executionState: "settled" as const,
      finishedAt: task.startedAt + 1
    };
    await expect(store.update(principal, hanaA, completed, 1))
      .resolves.toEqual({ status: "updated", revision: 2 });
    await expect(store.update(principal, hanaA, task, 1))
      .resolves.toEqual({ status: "conflict", currentRevision: 2 });
    await expect(store.read(principal, hanaA, task.taskId))
      .resolves.toMatchObject({ status: "completed", revision: 2 });
    await expect(store.read(principal, hamidA, task.taskId))
      .resolves.toMatchObject({ status: "running", revision: 1 });
  });

  it("denies a tenant without an active membership and never falls back to another tenant", async () => {
    await expect(store.read(
      principal,
      { tenantId: tenantDenied, agentId: "hana" },
      "same-task-id"
    )).rejects.toThrow();
  });

  it("enforces persona-specific permissions within the authenticated tenant", async () => {
    const task = {
      taskId: "permission-check",
      status: "running" as const,
      executionState: "running" as const,
      startedAt: Date.now()
    };
    await expect(store.create(principal, { tenantId: tenantViewer, agentId: "hana" }, task))
      .resolves.toEqual({ status: "created", revision: 1 });
    await expect(store.create(principal, { tenantId: tenantViewer, agentId: "hamid" }, {
      ...task, taskId: "report-check"
    })).resolves.toEqual({ status: "created", revision: 1 });
    await expect(store.create(principal, { tenantId: tenantViewer, agentId: "rina" }, {
      ...task, taskId: "marketing-check"
    })).rejects.toThrow();
  });

  it("keeps the table forced-RLS and denies deletion to the app role", async () => {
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
        WHERE relation.oid = 'public.rinovyx_agent_task_records'::regclass`
    );
    expect(result.rows).toEqual([{
      rls_enabled: true, rls_forced: true,
      can_select: true, can_insert: true, can_update: true, can_delete: false
    }]);
  });
});
