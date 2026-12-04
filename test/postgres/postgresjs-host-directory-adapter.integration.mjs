import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import postgres from "postgres";
import { createRequire } from "node:module";
import { KeycloakAccessTokenVerifier } from "../../dist/api/keycloak-auth.js";
import {
  configureApiAuthentication,
  configureApiHostIdentityResolver,
  app
} from "../../dist/api/app.js";
import { createPostgresServerComposition } from "../../dist/api/postgres-server-composition.js";

const require = createRequire(import.meta.url);
const { Pool: ObserverPool } = require("pg");
const evidenceDir = ".stage11-host-directory-adapter-evidence";
fs.mkdirSync(evidenceDir, { recursive: true });
const evidenceFile = evidenceDir + "/results.txt";
fs.writeFileSync(evidenceFile, "Stage 11 — actual HostPrincipalDirectory through Postgres.js reserved-lease adapter and HTTP client disconnect\n");
const record = message => {
  fs.appendFileSync(evidenceFile, "PASS: " + message + "\n");
  console.log("PASS: " + message);
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const timeout = (promise, ms, label) => Promise.race([
  promise,
  new Promise((_, reject) => setTimeout(() => reject(new Error(label + " timed out after " + ms + "ms")), ms))
]);

const ca = fs.readFileSync(process.env.INFINYX_STAGE2_TLS_CA);
const common = {
  host: "127.0.0.1",
  port: 55432,
  database: "infinyx_tls_test",
  username: "infinyx_tls_test",
  password: "stage1-test-only",
  ssl: { ca, rejectUnauthorized: true },
  connect_timeout: 5,
  idle_timeout: 5,
  max_lifetime: 60
};
const sql = postgres({
  ...common,
  max: 2,
  max_pipeline: 1,
  application_name: "infinyx-stage11-host-directory-adapter"
});
const observer = new ObserverPool({
  host: common.host,
  port: common.port,
  database: common.database,
  user: common.username,
  password: common.password,
  max: 2,
  ssl: { ca, rejectUnauthorized: true },
  application_name: "infinyx-stage11-observer"
});

const issuer = "https://stage11.identity.integration.test/realm";
const subject = "Stage11/Case-Sensitive-Subject";
const principalId = "51000000-0000-4000-8000-000000000011";
const scope = "stage11-host-directory-adapter";
const token = "stage11-test-token";
const stats = {
  acquired: 0,
  released: 0,
  active: 0,
  cancelled: 0,
  completed: 0,
  markers: [],
  backendPids: new Map()
};
let markerSequence = 0;

/**
 * Test-only PostgresQueryable adapter. It uses only documented Postgres.js APIs:
 * reserve().signal(signal), lease.unsafe(...).signal(signal), and lease.release().
 * The pg_sleep target expression is injected only into this test's exact
 * HostPrincipalDirectory SELECT so a real directory lookup remains active long
 * enough for an actual TCP client disconnect to exercise the complete signal path.
 */
class PostgresJsReservedLeaseQueryable {
  async query(text, values = [], signal) {
    if (signal?.aborted) throw signal.reason ?? new Error("Caller aborted before Pool acquisition");
    const lease = signal
      ? await sql.reserve().signal(signal)
      : await sql.reserve().execute?.() ?? await sql.reserve();

    let countedActive = false;
    let released = false;
    const marker = "stage11-host-directory-" + (++markerSequence);
    try {
      stats.acquired++;
      if (signal?.aborted) throw signal.reason ?? new Error("Caller aborted after Pool acquisition");
      const needle = "SELECT p.id::text AS principal_id";
      assert.ok(text.includes(needle), "adapter received the actual HostPrincipalDirectory SQL");
      const delayedText = text.replace(
        needle,
        "SELECT pg_sleep($3::double precision) AS test_delay, p.id::text AS principal_id"
      ) + " /* " + marker + " */";
      const queryValues = [...values, 2.0];
      let query = lease.unsafe(delayedText, queryValues);
      if (signal) query = query.signal(signal);
      stats.active++;
      countedActive = true;
      stats.markers.push(marker);
      try {
        const rows = await query;
        stats.completed++;
        return { rows };
      } catch (error) {
        if (signal?.aborted) stats.cancelled++;
        throw error;
      } finally {
        if (countedActive) {
          stats.active--;
          countedActive = false;
        }
      }
    } finally {
      if (!released) {
        released = true;
        lease.release();
        stats.released++;
      }
    }
  }

  async end() {
    await sql.end({ timeout: 5 });
  }
}

async function waitForActive(marker, timeoutMs = 10000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const result = await observer.query(
      "SELECT pid, query FROM pg_stat_activity WHERE datname=current_database() AND state='active' AND query LIKE $1",
      ["%" + marker + "%"]
    );
    if (result.rows.length === 1) return result.rows[0];
    if (result.rows.length > 1) throw new Error("marker appeared on more than one backend: " + marker);
    await sleep(10);
  }
  throw new Error("observer did not see active HostPrincipalDirectory lookup " + marker);
}

function startIdentityRequest(port) {
  let resolveResponse;
  let rejectResponse;
  const response = new Promise((resolve, reject) => {
    resolveResponse = resolve;
    rejectResponse = reject;
  });
  const request = http.request({
    host: "127.0.0.1",
    port,
    path: "/api/identity",
    method: "GET",
    headers: { authorization: "Bearer " + token }
  }, incoming => {
    const chunks = [];
    incoming.on("data", chunk => chunks.push(chunk));
    incoming.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      resolveResponse({
        status: incoming.statusCode,
        body: body ? JSON.parse(body) : undefined
      });
    });
  });
  request.on("error", error => rejectResponse(error));
  request.end();
  return { request, response };
}

let composition;
let server;
let serverPort;
try {
  // The fixture is a fresh PostgreSQL 16 database; apply only the repository schema.
  await sql.unsafe(
    "INSERT INTO principals (id, status) VALUES ($1, 'active')",
    [principalId]
  );
  await sql.unsafe(
    "INSERT INTO external_identities (issuer, subject, principal_id) VALUES ($1, $2, $3)",
    [issuer, subject, principalId]
  );

  const database = new PostgresJsReservedLeaseQueryable();
  composition = createPostgresServerComposition({
    pool: database,
    runtimeScope: scope
  });

  const verifier = new KeycloakAccessTokenVerifier(
    issuer,
    "infinyx-stage11-api",
    async () => { throw new Error("Stage 11 verifier must not perform network I/O"); }
  );
  verifier.verify = async suppliedToken => {
    if (suppliedToken !== token) throw new Error("Invalid Stage 11 test token");
    return Object.freeze({
      issuer,
      subject,
      scopes: Object.freeze(["identity:read"])
    });
  };
  configureApiAuthentication(verifier);
  configureApiHostIdentityResolver(composition.resolveHostIdentity);

  server = http.createServer(app);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  serverPort = server.address().port;
  record("actual API, createPostgresServerComposition, createHostIdentityResolver, and PostgresHostPrincipalDirectory are connected to the test-only reserved-lease adapter");

  // Start two real HTTP requests. Both execute the actual directory SQL on distinct
  // reserved backend sessions. Disconnect A while active; B must finish normally.
  const requestA = startIdentityRequest(serverPort);
  const requestB = startIdentityRequest(serverPort);
  const markerA = "stage11-host-directory-1";
  const markerB = "stage11-host-directory-2";
  const [activeA, activeB] = await Promise.all([
    waitForActive(markerA),
    waitForActive(markerB)
  ]);
  const pidA = Number(activeA.pid);
  const pidB = Number(activeB.pid);
  assert.ok(pidA > 0 && pidB > 0);
  assert.notEqual(pidA, pidB, "concurrent HTTP identity requests must use distinct reserved backend sessions");
  stats.backendPids.set(markerA, pidA);
  stats.backendPids.set(markerB, pidB);
  record("two simultaneous /api/identity HTTP requests reached the real directory SELECT on distinct PostgreSQL backend sessions");

  requestA.response.catch(() => undefined);
  requestA.request.destroy();
  record("client TCP connection for request A was deliberately closed while its directory SELECT was active");

  const responseB = await timeout(requestB.response, 10000, "unaborted HTTP request B");
  assert.equal(responseB.status, 200);
  assert.deepEqual(responseB.body, {
    authenticated: true,
    scopes: ["identity:read"]
  });
  record("request B completed with HTTP 200 after request A disconnected; cancellation did not cross lease boundaries");

  const until = Date.now() + 5000;
  while (Date.now() < until && (stats.released < 2 || stats.active !== 0)) await sleep(10);
  assert.equal(stats.acquired, 2, "both HTTP requests must acquire one lease");
  assert.equal(stats.released, 2, "both leases must be released exactly once");
  assert.equal(stats.active, 0, "no directory query may remain active");
  assert.equal(stats.cancelled, 1, "only the disconnected request must be canceled");
  assert.equal(stats.completed, 1, "only the connected request must complete its lookup");
  record("adapter accounting: 2 acquired, 2 released exactly once, 1 canceled, 1 completed, zero active");

  const [remainingA, remainingB] = await Promise.all([
    observer.query("SELECT count(*)::int AS count FROM pg_stat_activity WHERE pid=$1 AND state='active'", [pidA]),
    observer.query("SELECT count(*)::int AS count FROM pg_stat_activity WHERE pid=$1 AND state='active'", [pidB])
  ]);
  assert.equal(Number(remainingA.rows[0].count), 0, "canceled backend must have no active query");
  assert.equal(Number(remainingB.rows[0].count), 0, "completed backend must have no active query");
  const healthLease = await sql.reserve();
  try {
    const health = await healthLease`SELECT 1 AS healthy`;
    assert.equal(Number(health[0].healthy), 1);
  } finally {
    healthLease.release();
  }
  record("both PostgreSQL sessions settled and the reserved-lease Pool remained reusable after HTTP cancellation");

  fs.appendFileSync(evidenceFile, "SUMMARY: " + JSON.stringify({
    acquired: stats.acquired,
    released: stats.released,
    active: stats.active,
    cancelled: stats.cancelled,
    completed: stats.completed,
    backendPids: Object.fromEntries(stats.backendPids)
  }) + "\n");
  fs.appendFileSync(evidenceFile, "RESULT: Stage 11 actual HostPrincipalDirectory adapter and HTTP disconnect checks passed\n");
} catch (error) {
  fs.appendFileSync(evidenceFile, "FAIL: " + (error?.stack ?? String(error)) + "\n");
  throw error;
} finally {
  configureApiAuthentication();
  configureApiHostIdentityResolver();
  if (server?.listening) {
    await new Promise(resolve => server.close(resolve));
  }
  try {
    await sql.unsafe("DELETE FROM external_identities WHERE issuer = $1 AND subject = $2", [issuer, subject]);
    await sql.unsafe("DELETE FROM principals WHERE id = $1", [principalId]);
  } catch {
    // Preserve the original test failure; the fixture is disposable.
  }
  if (composition) {
    await composition.closeDatabase();
  } else {
    await sql.end({ timeout: 5 });
  }
  await observer.end();
}
