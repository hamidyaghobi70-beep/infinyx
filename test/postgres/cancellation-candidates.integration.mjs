import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import { createRequire } from "node:module";
import postgres from "postgres";
import { Pool as PostgreJsPool } from "postgrejs";

const require = createRequire(import.meta.url);
const { Pool: ObserverPool } = require("pg");
const evidenceDir = ".stage2-cancellation-evidence";
fs.mkdirSync(evidenceDir, { recursive: true });
const evidenceFile = evidenceDir + "/results.txt";
fs.writeFileSync(evidenceFile, "Stage 2 — live query cancellation against PostgreSQL 16 over strict TLS\n");

function record(message) {
  fs.appendFileSync(evidenceFile, "PASS: " + message + "\n");
  console.log("PASS: " + message);
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function settleWithin(promise, label, timeoutMs = 15000) {
  let timer;
  try {
    return await Promise.race([
      promise.then(value => ({ kind: "fulfilled", value }), error => ({ kind: "rejected", error })),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(label + ": original query did not settle within the test deadline")), timeoutMs);
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function expect57014(promise, label, causeMode) {
  const outcome = await settleWithin(promise, label);
  assert.equal(outcome.kind, "rejected", label + ": expected query cancellation, but it fulfilled");
  const code = causeMode ? outcome.error?.cause?.code : outcome.error?.code;
  assert.equal(code, "57014", label + ": expected SQLSTATE 57014; received " + (code ?? "no SQLSTATE"));
  return outcome.error;
}

const ca = fs.readFileSync(process.env.INFINYX_STAGE2_TLS_CA);
const common = {
  host: "127.0.0.1",
  port: 55432,
  database: "infinyx_tls_test",
  user: "infinyx_tls_test",
  password: "stage1-test-only"
};

const observer = new ObserverPool({
  ...common,
  max: 2,
  application_name: "infinyx-stage2-observer",
  ssl: { ca, rejectUnauthorized: true }
});

async function waitForActive(pid, label, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  let lastState = "no row";
  let lastQueryMatched = false;
  while (Date.now() < deadline) {
    const result = await observer.query(
      "SELECT a.state, a.query, s.ssl FROM pg_stat_activity AS a LEFT JOIN pg_stat_ssl AS s USING (pid) WHERE a.pid = $1",
      [pid]
    );
    const row = result.rows[0];
    lastState = row?.state ?? "no row";
    lastQueryMatched = Boolean(row && /pg_sleep\(30\)/i.test(row.query));
    if (row?.state === "active" && lastQueryMatched && row.ssl === true) {
      return row;
    }
    await delay(40);
  }
  throw new Error(label + ": observer did not see target query active over TLS (last state=" + lastState + ", query matched=" + lastQueryMatched + ")");
}

async function verifyObserverTls() {
  const result = await observer.query("SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()");
  assert.equal(result.rows[0]?.ssl, true, "observer connection did not negotiate TLS");
  record("independent observer connection uses verified TLS");
}

async function runPostgresJs() {
  const sql = postgres({
    host: common.host,
    port: common.port,
    database: common.database,
    username: common.user,
    password: common.password,
    ssl: { ca, rejectUnauthorized: true },
    max: 4,
    connect_timeout: 5,
    idle_timeout: 5
  });
  const reserved = [];
  try {
    const first = await sql.reserve();
    const second = await sql.reserve();
    reserved.push(first, second);

    const identityA = (await first.unsafe("SELECT pg_backend_pid() AS pid, ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()"))[0];
    const identityB = (await second.unsafe("SELECT pg_backend_pid() AS pid, ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()"))[0];
    const pidA = Number(identityA.pid);
    const pidB = Number(identityB.pid);
    assert.equal(identityA.ssl, true, "Postgres.js primary connection A did not use TLS");
    assert.equal(identityB.ssl, true, "Postgres.js primary connection B did not use TLS");
    assert.notEqual(pidA, pidB, "Postgres.js reserved operations did not get distinct backend sessions");
    record("Postgres.js 4.2.0 strict-TLS reserved connections are distinct");

    const controller = new AbortController();
    const pending = first.unsafe("SELECT pg_sleep(30)").signal(controller.signal).then(value => value);
    await waitForActive(pidA, "Postgres.js active cancellation");
    controller.abort();
    await expect57014(pending, "Postgres.js active cancellation", false);
    const reuse = (await first.unsafe("SELECT 1 AS value"))[0];
    assert.equal(Number(reuse.value), 1);
    record("Postgres.js active cancellation settled with 57014 and the same reserved connection was reusable");

    const controllerA = new AbortController();
    const controllerB = new AbortController();
    const pendingA = first.unsafe("SELECT pg_sleep(30)").signal(controllerA.signal).then(value => value);
    const pendingB = second.unsafe("SELECT pg_sleep(30)").signal(controllerB.signal).then(value => value);
    await Promise.all([
      waitForActive(pidA, "Postgres.js concurrent operation A"),
      waitForActive(pidB, "Postgres.js concurrent operation B")
    ]);
    controllerA.abort();
    await expect57014(pendingA, "Postgres.js concurrent operation A", false);
    const activeB = await waitForActive(pidB, "Postgres.js isolation after cancelling A");
    assert.equal(activeB.ssl, true);
    controllerB.abort();
    await expect57014(pendingB, "Postgres.js concurrent operation B", false);
    const reuseA = (await first.unsafe("SELECT 11 AS value"))[0];
    const reuseB = (await second.unsafe("SELECT 22 AS value"))[0];
    assert.equal(Number(reuseA.value), 11);
    assert.equal(Number(reuseB.value), 22);
    record("Postgres.js cancellation remained isolated across two reserved sessions; both sessions were reusable");

    await first.unsafe("BEGIN");
    const txController = new AbortController();
    const txPending = first.unsafe("SELECT pg_sleep(30)").signal(txController.signal).then(value => value);
    await waitForActive(pidA, "Postgres.js transaction cancellation");
    txController.abort();
    await expect57014(txPending, "Postgres.js transaction cancellation", false);
    await first.unsafe("ROLLBACK");
    const afterRollback = (await first.unsafe("SELECT 33 AS value"))[0];
    assert.equal(Number(afterRollback.value), 33);
    record("Postgres.js cancelled transaction was explicitly rolled back before connection reuse");
  } finally {
    for (const connection of reserved.reverse()) {
      try { await connection.release(); } catch {}
    }
    await sql.end({ timeout: 5 });
  }
}

async function runPostgreJs() {
  const pool = new PostgreJsPool({
    ...common,
    ssl: { ca, rejectUnauthorized: true },
    requireSSL: true,
    max: 4,
    connectTimeoutMs: 5000
  });
  const acquired = [];
  try {
    const first = await pool.acquire();
    const second = await pool.acquire();
    acquired.push(first, second);

    const identityA = await first.query(
      "SELECT pg_backend_pid() AS pid, ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()",
      { objectRows: true }
    );
    const identityB = await second.query(
      "SELECT pg_backend_pid() AS pid, ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()",
      { objectRows: true }
    );
    const pidA = Number(identityA.rows[0].pid);
    const pidB = Number(identityB.rows[0].pid);
    assert.equal(identityA.rows[0].ssl, true, "PostgreJS primary connection A did not use TLS");
    assert.equal(identityB.rows[0].ssl, true, "PostgreJS primary connection B did not use TLS");
    assert.notEqual(pidA, pidB, "PostgreJS acquired operations did not get distinct backend sessions");
    record("PostgreJS 3.17.1 strict-TLS acquired connections are distinct");

    const controller = new AbortController();
    const pending = first.query("SELECT pg_sleep(30)", { signal: controller.signal, objectRows: true });
    await waitForActive(pidA, "PostgreJS active cancellation");
    controller.abort();
    await expect57014(pending, "PostgreJS active cancellation", true);
    const reuse = await first.query("SELECT 1 AS value", { objectRows: true });
    assert.equal(Number(reuse.rows[0].value), 1);
    record("PostgreJS active cancellation settled with cause SQLSTATE 57014 and the same connection was reusable");

    const controllerA = new AbortController();
    const controllerB = new AbortController();
    const pendingA = first.query("SELECT pg_sleep(30)", { signal: controllerA.signal, objectRows: true });
    const pendingB = second.query("SELECT pg_sleep(30)", { signal: controllerB.signal, objectRows: true });
    await Promise.all([
      waitForActive(pidA, "PostgreJS concurrent operation A"),
      waitForActive(pidB, "PostgreJS concurrent operation B")
    ]);
    controllerA.abort();
    await expect57014(pendingA, "PostgreJS concurrent operation A", true);
    const activeB = await waitForActive(pidB, "PostgreJS isolation after cancelling A");
    assert.equal(activeB.ssl, true);
    controllerB.abort();
    await expect57014(pendingB, "PostgreJS concurrent operation B", true);
    const reuseA = await first.query("SELECT 11 AS value", { objectRows: true });
    const reuseB = await second.query("SELECT 22 AS value", { objectRows: true });
    assert.equal(Number(reuseA.rows[0].value), 11);
    assert.equal(Number(reuseB.rows[0].value), 22);
    record("PostgreJS cancellation remained isolated across two acquired sessions; both sessions were reusable");

    await first.startTransaction();
    const txController = new AbortController();
    const txPending = first.query("SELECT pg_sleep(30)", { signal: txController.signal, objectRows: true });
    await waitForActive(pidA, "PostgreJS transaction cancellation");
    txController.abort();
    await expect57014(txPending, "PostgreJS transaction cancellation", true);
    await first.rollback();
    assert.equal(first.inTransaction, false);
    const afterRollback = await first.query("SELECT 33 AS value", { objectRows: true });
    assert.equal(Number(afterRollback.rows[0].value), 33);
    record("PostgreJS cancelled transaction was explicitly rolled back before connection reuse");
  } finally {
    for (const connection of acquired.reverse()) {
      try { await pool.release(connection); } catch {}
    }
    await pool.close(5000);
  }
}

async function main() {
  fs.writeFileSync(evidenceDir + "/runtime.txt", [
    "Node.js: " + process.version,
    "Platform: " + process.platform + " " + os.release(),
    "PostgreSQL: 16 TLS fixture (port 55432)",
    "Observer: node-postgres pg@8.16.3, same test role, strict CA verification",
    "Candidate A: postgres@4.2.0",
    "Candidate B: postgrejs@3.17.1",
    "Evidence excludes credentials, private keys, and cancellation secret keys."
  ].join("\n") + "\n");

  await verifyObserverTls();
  await runPostgresJs();
  await runPostgreJs();
  record("Stage 2 candidate cancellation checks completed");
}

try {
  await main();
} catch (error) {
  const safeCode = error?.code ?? error?.cause?.code ?? error?.name ?? "Error";
  fs.appendFileSync(evidenceFile, "FAIL: Stage 2 stopped (" + safeCode + ")\n");
  console.error("Stage 2 failed (" + safeCode + "): " + String(error?.message ?? "no diagnostic message").slice(0, 240));
  process.exitCode = 1;
} finally {
  try { await observer.end(); } catch {}
}
