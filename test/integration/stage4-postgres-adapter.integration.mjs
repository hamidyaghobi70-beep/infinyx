import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { PostgresMemoryAuditAdapter } from "../../dist/security/postgres-memory-audit-adapter.js";

const { Pool } = pg;
const connectionString = process.env.DATABASE_URL;
assert.ok(connectionString, "DATABASE_URL is required");

const runtimeConnectionString = process.env.RUNTIME_DATABASE_URL;
assert.ok(runtimeConnectionString, "RUNTIME_DATABASE_URL is required");

// Keep fixture cleanup on the disposable admin connection. All adapter calls
// use the restricted LOGIN role that inherits only the audit runtime grants.
const adminPool = new Pool({ connectionString, max: 2 });
const runtimePool = new Pool({ connectionString: runtimeConnectionString, max: 8 });
const adapter = new PostgresMemoryAuditAdapter({ pool: runtimePool });

const runtimeIdentity = await runtimePool.query(`
  SELECT current_user AS role_name,
         role.rolsuper AS is_superuser,
         has_table_privilege(current_user, 'public.memory_audit_operations', 'SELECT') AS can_read,
         has_table_privilege(current_user, 'public.memory_audit_operations', 'INSERT') AS can_insert,
         has_table_privilege(current_user, 'public.memory_audit_operations', 'UPDATE') AS can_update,
         has_function_privilege(
           current_user,
           'public.infinyx_audit_record_decision(uuid,text,text,text,text,text,text,text,text,bytea,uuid)',
           'EXECUTE'
         ) AS can_record_decision
    FROM pg_roles role
   WHERE role.rolname = current_user
`);
assert.equal(runtimeIdentity.rows[0]?.role_name, "infinyx_memory_audit_ci");
assert.equal(runtimeIdentity.rows[0]?.is_superuser, false);
assert.equal(runtimeIdentity.rows[0]?.can_read, true);
assert.equal(runtimeIdentity.rows[0]?.can_insert, false);
assert.equal(runtimeIdentity.rows[0]?.can_update, false);
assert.equal(runtimeIdentity.rows[0]?.can_record_decision, true);

const ids = {
  duplicate: randomUUID(),
  ambiguous: randomUUID(),
  concurrent: randomUUID(),
  denied: randomUUID(),
  pageFirst: "30000000-0000-4000-8000-000000000001",
  pageSecond: "30000000-0000-4000-8000-000000000002",
  resolvedList: "30000000-0000-4000-8000-000000000003",
  deniedList: "30000000-0000-4000-8000-000000000004",
  lateInsert: "00000000-0000-4000-8000-000000000000"
};
const decision = {
  tenantId: "tenant-integration",
  actorId: "actor-integration",
  moduleId: "module-integration",
  operation: "write",
  namespace: "profile",
  key: "display-name",
  decision: "allow",
  reason: "integration-test"
};

async function cleanup() {
  await adminPool.query(
    "DELETE FROM memory_audit_outcomes WHERE operation_id = ANY($1::uuid[])",
    [Object.values(ids)]
  );
  await adminPool.query(
    "DELETE FROM memory_audit_operations WHERE operation_id = ANY($1::uuid[])",
    [Object.values(ids)]
  );
}

try {
  await cleanup();

  // Same operation ID + same immutable payload is idempotent.
  const first = await adapter.recordDecision(ids.duplicate, decision);
  const second = await adapter.recordDecision(ids.duplicate, decision);
  assert.equal(first.duplicate, false);
  assert.equal(second.duplicate, true);
  assert.equal((await adapter.getOperation(ids.duplicate)).latestOutcome, "DECISION_RECORDED");

  // Same operation ID with a different payload must be rejected.
  await assert.rejects(
    adapter.recordDecision(ids.duplicate, { ...decision, reason: "different-payload" }),
    /audit operation ID conflicts with immutable payload/
  );

  // Concurrent submissions with one operation ID create one durable row.
  const concurrentResults = await Promise.all([
    adapter.recordDecision(ids.concurrent, decision),
    adapter.recordDecision(ids.concurrent, decision),
    adapter.recordDecision(ids.concurrent, decision)
  ]);
  assert.equal(concurrentResults.filter(result => !result.duplicate).length, 1);
  assert.equal(concurrentResults.filter(result => result.duplicate).length, 2);
  const operationCount = await adminPool.query(
    "SELECT count(*)::int AS count FROM memory_audit_operations WHERE operation_id = $1::uuid",
    [ids.concurrent]
  );
  assert.equal(operationCount.rows[0].count, 1);

  // Outcome appends are idempotent by event ID and follow the allowed state graph.
  const unresolvedEventId = randomUUID();
  const unresolved = await adapter.appendOutcome(ids.concurrent, unresolvedEventId, "UNRESOLVED");
  const unresolvedRetry = await adapter.appendOutcome(ids.concurrent, unresolvedEventId, "UNRESOLVED");
  assert.equal(unresolved.sequence, "2");
  assert.equal(unresolved.duplicate, false);
  assert.equal(unresolvedRetry.duplicate, true);
  assert.equal((await adapter.getOperation(ids.concurrent)).latestOutcome, "UNRESOLVED");

  const succeeded = await adapter.appendOutcome(ids.concurrent, randomUUID(), "EFFECT_SUCCEEDED");
  assert.equal(succeeded.sequence, "3");
  assert.equal((await adapter.getOperation(ids.concurrent)).latestOutcome, "EFFECT_SUCCEEDED");

  // Denied decisions cannot receive memory-effect outcomes.
  await adapter.recordDecision(ids.denied, { ...decision, decision: "deny" });
  await assert.rejects(
    adapter.appendOutcome(ids.denied, randomUUID(), "EFFECT_SUCCEEDED"),
    /denied operation cannot have a memory-effect outcome/
  );

  // Unresolved listing is bounded, ordered, cursor-resumable, and excludes terminal/denied records.
  // Remove earlier fixtures so the expected page boundary is deterministic.
  await cleanup();
  await adapter.recordDecision(ids.pageFirst, decision);
  await adapter.recordDecision(ids.pageSecond, decision);
  await adapter.recordDecision(ids.resolvedList, decision);
  await adapter.appendOutcome(ids.resolvedList, randomUUID(), "EFFECT_SUCCEEDED");
  await adapter.recordDecision(ids.deniedList, { ...decision, decision: "deny" });

  const firstPage = await adapter.listUnresolved(null, 1);
  assert.equal(firstPage.length, 1);
  assert.equal(firstPage[0].operationId, ids.pageFirst);
  assert.equal(firstPage[0].latestOutcome, "DECISION_RECORDED");

  // Temporary relations can shadow unqualified public table names in PostgreSQL.
  // Pin one restricted-role session, create same-named empty temp tables, and prove
  // adapter reads still resolve the authoritative public audit tables.
  const shadowClient = await runtimePool.connect();
  try {
    await shadowClient.query(
      "CREATE TEMP TABLE memory_audit_operations (operation_id uuid, decision text, recorded_at timestamptz)"
    );
    await shadowClient.query(
      "CREATE TEMP TABLE memory_audit_outcomes (operation_id uuid, sequence bigint, outcome text)"
    );
    const shadowAdapter = new PostgresMemoryAuditAdapter({
      pool: { async connect() { return { query: shadowClient.query.bind(shadowClient), release() {} }; } }
    });
    const shadowLookup = await shadowAdapter.getOperation(ids.pageFirst);
    assert.equal(shadowLookup.status, "found");
    assert.equal(shadowLookup.latestOutcome, "DECISION_RECORDED");
    const shadowPage = await shadowAdapter.listUnresolved(null, 1);
    assert.equal(shadowPage[0]?.operationId, ids.pageFirst);
  } finally {
    shadowClient.release();
  }

  // A lower-sorting UUID inserted after the first page is intentionally not part
  // of this cursor walk. A subsequent full scan from null must discover it.
  await adapter.recordDecision(ids.lateInsert, decision);
  const secondPage = await adapter.listUnresolved(firstPage[0].operationId, 1);
  assert.equal(secondPage.length, 1);
  assert.equal(secondPage[0].operationId, ids.pageSecond);

  const afterSecondPage = await adapter.listUnresolved(secondPage[0].operationId, 1);
  assert.equal(afterSecondPage.length, 0);

  const nextFullScan = [];
  let scanCursor = null;
  for (;;) {
    const page = await adapter.listUnresolved(scanCursor, 1);
    if (page.length === 0) break;
    nextFullScan.push(...page);
    scanCursor = page[page.length - 1].operationId;
  }
  assert.ok(nextFullScan.some(row => row.operationId === ids.lateInsert));
  await assert.rejects(adapter.listUnresolved("not-a-uuid", 1), /valid UUID/);
  await assert.rejects(adapter.listUnresolved(null, 0), /limit must be an integer/);
  await assert.rejects(adapter.listUnresolved(null, 501), /limit must be an integer/);

  // Simulate the client losing the acknowledgement after PostgreSQL committed.
  let commitAcknowledgementLost = false;
  const ambiguousPool = {
    async connect() {
      const client = await runtimePool.connect();
      return {
        async query(sql, values) {
          const result = await client.query(sql, values);
          if (sql.trim().toUpperCase() === "COMMIT" && !commitAcknowledgementLost) {
            commitAcknowledgementLost = true;
            throw new Error("simulated connection loss after server-side commit");
          }
          return result;
        },
        release() { client.release(); }
      };
    }
  };
  const ambiguousAdapter = new PostgresMemoryAuditAdapter({ pool: ambiguousPool });
  await assert.rejects(
    ambiguousAdapter.recordDecision(ids.ambiguous, decision),
    /simulated connection loss/
  );

  const reconciled = await adapter.getOperation(ids.ambiguous);
  assert.equal(reconciled.status, "found");
  assert.equal(reconciled.latestOutcome, "DECISION_RECORDED");

  // Retrying with the exact same operation ID confirms the committed record.
  const retry = await adapter.recordDecision(ids.ambiguous, decision);
  assert.equal(retry.duplicate, true);

  // A fresh adapter instance can recover the persisted operation after restart.
  const restartedAdapter = new PostgresMemoryAuditAdapter({ pool: runtimePool });
  assert.equal((await restartedAdapter.getOperation(ids.ambiguous)).status, "found");

  console.log("Stage 4 PostgreSQL adapter integration checks passed");
} finally {
  await cleanup();
  await Promise.all([runtimePool.end(), adminPool.end()]);
}
