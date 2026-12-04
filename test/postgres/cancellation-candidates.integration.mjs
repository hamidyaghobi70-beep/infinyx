import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import net from "node:net";
import { createRequire } from "node:module";
import postgres from "postgres";
import { Pool as PostgreJsPool } from "postgrejs";

const require = createRequire(import.meta.url);
const { Pool: ObserverPool } = require("pg");

const stage3EvidenceDir = ".stage3-cancel-tls-evidence";
fs.mkdirSync(stage3EvidenceDir, { recursive: true });
const stage3EvidenceFile = stage3EvidenceDir + "/results.txt";
fs.writeFileSync(stage3EvidenceFile, "Stage 3 — TLS prelude observation on PostgreSQL primary and CancelRequest sockets\n");
function recordStage3(message) {
  fs.appendFileSync(stage3EvidenceFile, "PASS: " + message + "\n");
  console.log("PASS: " + message);
}
async function startTlsObservingProxy() {
  const connections = [];
  const errors = [];
  const server = net.createServer(client => {
    const entry = { id: connections.length + 1, sslRequest: false, sslResponse: false };
    connections.push(entry);
    const upstream = net.connect({ host: "127.0.0.1", port: 55432 });
    let buffered = Buffer.alloc(0);
    const inspectPrelude = chunk => {
      buffered = Buffer.concat([buffered, chunk]);
      if (buffered.length < 8) return;
      client.off("data", inspectPrelude);
      entry.sslRequest = buffered.readInt32BE(0) === 8 && buffered.readInt32BE(4) === 80877103;
      if (!entry.sslRequest) {
        errors.push("connection " + entry.id + " did not begin with PostgreSQL SSLRequest");
        client.destroy(); upstream.destroy(); return;
      }
      upstream.write(buffered);
      client.pipe(upstream); upstream.pipe(client);
    };
    const inspectServerPrelude = chunk => {
      if (entry.sslResponse) return;
      entry.sslResponse = chunk.length > 0 && chunk[0] === 0x53;
      if (!entry.sslResponse) {
        errors.push("connection " + entry.id + " did not receive PostgreSQL TLS acceptance byte S");
        client.destroy(); upstream.destroy();
      }
    };
    client.on("data", inspectPrelude);
    client.on("error", () => {});
    upstream.on("data", inspectServerPrelude);
    upstream.on("error", error => { errors.push("upstream connection " + entry.id + " failed: " + error.code); client.destroy(); });
    client.on("close", () => upstream.destroy());
    upstream.on("close", () => client.destroy());
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return { port: server.address().port, connections, errors, close: () => new Promise(resolve => server.close(resolve)) };
}
async function waitForProxyTls(proxy, expectedCount, label, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const observedNow = proxy.connections.slice(0, expectedCount);
    if (observedNow.length >= expectedCount && observedNow.every(connection => connection.sslRequest && connection.sslResponse)) break;
    await delay(20);
  }
  assert.equal(proxy.errors.length, 0, label + ": " + proxy.errors.join("; "));
  assert.ok(proxy.connections.length >= expectedCount, label + ": expected a new CancelRequest socket");
  const observed = proxy.connections.slice(0, expectedCount);
  assert.ok(observed.every(connection => connection.sslRequest), label + ": a socket did not begin with SSLRequest");
  assert.ok(observed.every(connection => connection.sslResponse), label + ": PostgreSQL did not accept TLS on every observed socket");
  recordStage3(label + ": new socket sent SSLRequest and PostgreSQL accepted TLS with response S");
}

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

async function runPostgresJs(proxy) {
  const sql = postgres({
    host: common.host,
    port: proxy.port,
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
    const cancelSocketStart = proxy.connections.length;
    controller.abort();
    await expect57014(pending, "Postgres.js active cancellation", false);
    await waitForProxyTls(proxy, cancelSocketStart + 1, "Postgres.js CancelRequest TLS");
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
    const concurrentSocketStart = proxy.connections.length;
    controllerA.abort();
    await expect57014(pendingA, "Postgres.js concurrent operation A", false);
    await waitForProxyTls(proxy, concurrentSocketStart + 1, "Postgres.js concurrent CancelRequest A TLS");
    const activeB = await waitForActive(pidB, "Postgres.js isolation after cancelling A");
    assert.equal(activeB.ssl, true);
    controllerB.abort();
    await expect57014(pendingB, "Postgres.js concurrent operation B", false);
    await waitForProxyTls(proxy, concurrentSocketStart + 2, "Postgres.js concurrent CancelRequest B TLS");
    const reuseA = (await first.unsafe("SELECT 11 AS value"))[0];
    const reuseB = (await second.unsafe("SELECT 22 AS value"))[0];
    assert.equal(Number(reuseA.value), 11);
    assert.equal(Number(reuseB.value), 22);
    record("Postgres.js cancellation remained isolated across two reserved sessions; both sessions were reusable");

    await first.unsafe("BEGIN");
    const txController = new AbortController();
    const txPending = first.unsafe("SELECT pg_sleep(30)").signal(txController.signal).then(value => value);
    await waitForActive(pidA, "Postgres.js transaction cancellation");
    const transactionSocketStart = proxy.connections.length;
    txController.abort();
    await expect57014(txPending, "Postgres.js transaction cancellation", false);
    await waitForProxyTls(proxy, transactionSocketStart + 1, "Postgres.js transaction CancelRequest TLS");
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

async function runPostgreJs(proxy) {
  const pool = new PostgreJsPool({
    ...common,
    port: proxy.port,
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
    const cancelSocketStart = proxy.connections.length;
    controller.abort();
    await expect57014(pending, "PostgreJS active cancellation", true);
    await waitForProxyTls(proxy, cancelSocketStart + 1, "PostgreJS CancelRequest TLS");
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
    const concurrentSocketStart = proxy.connections.length;
    controllerA.abort();
    await expect57014(pendingA, "PostgreJS concurrent operation A", true);
    await waitForProxyTls(proxy, concurrentSocketStart + 1, "PostgreJS concurrent CancelRequest A TLS");
    const activeB = await waitForActive(pidB, "PostgreJS isolation after cancelling A");
    assert.equal(activeB.ssl, true);
    controllerB.abort();
    await expect57014(pendingB, "PostgreJS concurrent operation B", true);
    await waitForProxyTls(proxy, concurrentSocketStart + 2, "PostgreJS concurrent CancelRequest B TLS");
    const reuseA = await first.query("SELECT 11 AS value", { objectRows: true });
    const reuseB = await second.query("SELECT 22 AS value", { objectRows: true });
    assert.equal(Number(reuseA.rows[0].value), 11);
    assert.equal(Number(reuseB.rows[0].value), 22);
    record("PostgreJS cancellation remained isolated across two acquired sessions; both sessions were reusable");

    await first.startTransaction();
    const txController = new AbortController();
    const txPending = first.query("SELECT pg_sleep(30)", { signal: txController.signal, objectRows: true });
    await waitForActive(pidA, "PostgreJS transaction cancellation");
    const transactionSocketStart = proxy.connections.length;
    txController.abort();
    await expect57014(txPending, "PostgreJS transaction cancellation", true);
    await waitForProxyTls(proxy, transactionSocketStart + 1, "PostgreJS transaction CancelRequest TLS");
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
    "PostgreSQL: 16 TLS fixture (upstream port 55432; candidate TLS-observing proxy)",
    "Observer: node-postgres pg@8.16.3, same test role, strict CA verification",
    "Candidate A: postgres@4.2.0",
    "Candidate B: postgrejs@3.17.1",
    "Evidence excludes credentials, private keys, and cancellation secret keys."
  ].join("\n") + "\n");

  const proxy = await startTlsObservingProxy();
  try {
    await verifyObserverTls();
    await runPostgresJs(proxy);
    await runPostgreJs(proxy);
    assert.equal(proxy.errors.length, 0, proxy.errors.join("; "));
    assert.ok(proxy.connections.length >= 10, "expected primary and cancellation sockets for both candidates");
    assert.ok(proxy.connections.every(connection => connection.sslRequest), "every candidate socket must begin with SSLRequest");
    assert.ok(proxy.connections.every(connection => connection.sslResponse), "PostgreSQL must accept TLS on every candidate socket");
    recordStage3("all observed primary and cancellation-triggered sockets sent SSLRequest, received PostgreSQL TLS acceptance S, and completed cancellation with SQLSTATE 57014 through the hostssl-only endpoint using strict CA verification");
    recordStage3("Stage 3 TLS prelude checks completed; observed candidate socket count: " + proxy.connections.length);
    record("Stage 2 candidate cancellation checks completed");
  } finally { await proxy.close(); }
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
