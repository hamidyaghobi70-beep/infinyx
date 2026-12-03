import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { after, before, test } from "node:test";
import { CoreEngine } from "../../dist/core/core-engine.js";
import { PostgresDiagnosticsAuthorizer, PostgresHostPrincipalDirectory } from "../../dist/api/postgres-identity-authorization.js";
import { createHostIdentityResolver } from "../../dist/api/host-identity.js";

const require = createRequire(import.meta.url);
const { Pool } = require("pg");
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 2,
  connectionTimeoutMillis: 5_000,
  idleTimeoutMillis: 5_000,
  statement_timeout: 5_000,
  query_timeout: 5_000
});
const principalId = "30000000-0000-4000-8000-000000000001";
const grantId = "40000000-0000-4000-8000-000000000001";
const issuer = "https://live.integration.test/realm";
const subject = "case-sensitive/Subject";
const scope = "postgres-live-integration";

before(async () => {
  await pool.query("INSERT INTO principals (id, status) VALUES ($1, 'active')", [principalId]);
  await pool.query(
    "INSERT INTO external_identities (issuer, subject, principal_id) VALUES ($1, $2, $3)",
    [issuer, subject, principalId]
  );
  await pool.query(
    `INSERT INTO principal_role_grants
       (id, principal_id, role, runtime_scope, granted_at, expires_at)
     VALUES ($1, $2, 'runtime_operator', $3, statement_timestamp(),
             statement_timestamp() + interval '10 minutes')`,
    [grantId, principalId, scope]
  );
});

after(async () => {
  await pool.query("DELETE FROM principal_role_grants WHERE id = $1", [grantId]);
  await pool.query("DELETE FROM external_identities WHERE issuer = $1 AND subject = $2", [issuer, subject]);
  await pool.query("DELETE FROM principals WHERE id = $1", [principalId]);
  await pool.end();
});

test("live PostgreSQL resolves the exact verified issuer and subject", async () => {
  const directory = new PostgresHostPrincipalDirectory(pool);
  const resolve = createHostIdentityResolver(directory);
  const principal = await resolve({ issuer, subject, scopes: [] });
  assert.deepEqual(principal, { principalId, issuer, subject });
  assert.equal(await directory.resolvePrincipalId(issuer, "Case-sensitive/Subject"), undefined);
  assert.equal(await directory.resolvePrincipalId(issuer + "/other", subject), undefined);
});

test("live PostgreSQL authorizes diagnostics and observes revocation on the next read", async () => {
  const authorizer = new PostgresDiagnosticsAuthorizer(pool, scope);
  const core = new CoreEngine({ diagnosticsAuthorizer: authorizer, diagnosticsScope: scope });

  const granted = await core.readShutdownDiagnostics(principalId, scope, ["lifecycleState"]);
  assert.equal(granted.status, "granted");
  if (granted.status === "granted") assert.equal(granted.snapshot.lifecycleState, "created");

  await pool.query(
    "UPDATE principal_role_grants SET revoked_at = statement_timestamp() WHERE id = $1",
    [grantId]
  );
  const denied = await core.readShutdownDiagnostics(principalId, scope, ["lifecycleState"]);
  assert.deepEqual(denied, { status: "denied" });
});
