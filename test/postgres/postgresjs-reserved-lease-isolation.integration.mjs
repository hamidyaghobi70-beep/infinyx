import assert from "node:assert/strict";
import fs from "node:fs";
import postgres from "postgres";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { Pool: ObserverPool } = require("pg");
const dir = ".stage8-postgresjs-reserved-query-evidence";
fs.mkdirSync(dir, { recursive: true });
const file = dir + "/results.txt";
fs.writeFileSync(file, "Stage 8 — Postgres.js 4.2.0 isolated reserved-lease query cancellation\n");
const record = message => {
  fs.appendFileSync(file, "PASS: " + message + "\n");
  console.log("PASS: " + message);
};
const settle = (promise, ms, label) => Promise.race([
  promise.then(value => ({ kind: "fulfilled", value }), error => ({ kind: "rejected", error })),
  new Promise((_, reject) => setTimeout(() => reject(new Error(label + " timed out after " + ms + "ms")), ms))
]);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const codeOf = error => error?.code ?? error?.cause?.code;
const ca = fs.readFileSync(process.env.INFINYX_STAGE2_TLS_CA);
const common = {
  host: "127.0.0.1", port: 55432, database: "infinyx_tls_test",
  username: "infinyx_tls_test", password: "stage1-test-only",
  ssl: { ca, rejectUnauthorized: true }, connect_timeout: 5,
  idle_timeout: 5, max_lifetime: 60
};
const observer = new ObserverPool({
  host: common.host, port: common.port, database: common.database,
  user: common.username, password: common.password, max: 2,
  ssl: { ca, rejectUnauthorized: true },
  application_name: "infinyx-stage8-observer"
});
const sql = postgres({
  ...common, max: 2, max_pipeline: 1,
  application_name: "infinyx-stage8-reserved-leases"
});
async function waitActive(marker, timeoutMs = 10000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const result = await observer.query(
      "SELECT pid, state, query FROM pg_stat_activity WHERE datname=current_database() AND state='active' AND query LIKE $1",
      ["%" + marker + "%"]
    );
    if (result.rows.length) return result.rows[0];
    await sleep(20);
  }
  const snapshot = await observer.query(
    "SELECT pid, state, query FROM pg_stat_activity WHERE datname=current_database() AND state='active'"
  );
  fs.appendFileSync(file, JSON.stringify({ marker_timeout: marker, active: snapshot.rows }) + "\n");
  throw new Error("observer did not see active reserved-lease query " + marker);
}

let leaseA, leaseB;
try {
  leaseA = await sql.reserve();
  leaseB = await sql.reserve();
  const [tlsA, tlsB] = await Promise.all([
    leaseA`SELECT ssl, version FROM pg_stat_ssl WHERE pid = pg_backend_pid()`,
    leaseB`SELECT ssl, version FROM pg_stat_ssl WHERE pid = pg_backend_pid()`
  ]);
  assert.equal(tlsA[0]?.ssl, true, "lease A must use verified TLS");
  assert.equal(tlsB[0]?.ssl, true, "lease B must use verified TLS");
  const [pidA, pidB] = await Promise.all([
    leaseA`SELECT pg_backend_pid() AS pid`,
    leaseB`SELECT pg_backend_pid() AS pid`
  ]);
  assert.notEqual(Number(pidA[0].pid), Number(pidB[0].pid), "reserved leases must own distinct backend sessions");
  record("two reserved leases use distinct PostgreSQL backend sessions with strict CA-verified TLS");

  const markerA = "stage8-reserved-A";
  const markerB = "stage8-reserved-B";
  const controllerA = new AbortController();
  const queryA = leaseA.unsafe("SELECT pg_sleep(30), '" + markerA + "' AS marker, pg_backend_pid() AS pid").signal(controllerA.signal);
  const queryB = leaseB.unsafe("SELECT pg_sleep(1), '" + markerB + "' AS marker, pg_backend_pid() AS pid");
  const outcomeA = settle(queryA, 12000, "lease A cancellation");
  const outcomeB = settle(queryB, 12000, "lease B completion");
  const [activeA, activeB] = await Promise.all([waitActive(markerA), waitActive(markerB)]);
  assert.notEqual(Number(activeA.pid), Number(activeB.pid), "active queries must be on different backend sessions");
  assert.equal(Number(activeA.pid), Number(pidA[0].pid));
  assert.equal(Number(activeB.pid), Number(pidB[0].pid));
  record("both queries are concurrently active on their own reserved backend sessions");

  controllerA.abort();
  const [resultA, resultB] = await Promise.all([outcomeA, outcomeB]);
  assert.equal(resultA.kind, "rejected", "A must reject after cancellation");
  assert.equal(codeOf(resultA.error), "57014", "A must report PostgreSQL cancellation SQLSTATE");
  assert.equal(resultB.kind, "fulfilled", "cancelling A must not cancel B on its independent lease");
  assert.equal(resultB.value[0]?.marker, markerB);
  assert.equal(Number(resultB.value[0]?.pid), Number(pidB[0].pid));
  record("aborting Query A rejects only A with SQLSTATE 57014; concurrent Query B fulfills on its separate lease");

  const [healthA, healthB] = await Promise.all([
    leaseA`SELECT 1 AS healthy`,
    leaseB`SELECT 1 AS healthy`
  ]);
  assert.equal(Number(healthA[0].healthy), 1);
  assert.equal(Number(healthB[0].healthy), 1);
  record("both reserved leases remain healthy after A cancellation and B completion");

  leaseA.release(); leaseA = null;
  leaseB.release(); leaseB = null;
  const recovery = await settle(sql.reserve(), 3000, "pool recovery reservation");
  assert.equal(recovery.kind, "fulfilled");
  const recoveryResult = await recovery.value`SELECT 1 AS healthy`;
  assert.equal(Number(recoveryResult[0].healthy), 1);
  recovery.value.release();
  record("Pool capacity is recovered after both leases are released");
  fs.appendFileSync(file, "RESULT: Stage 8 reserved-lease isolation checks passed\n");
} catch (error) {
  fs.appendFileSync(file, "FAIL: " + (error?.stack ?? String(error)) + "\n");
  throw error;
} finally {
  leaseA?.release();
  leaseB?.release();
  await Promise.all([sql.end({ timeout: 5 }), observer.end()]);
}
