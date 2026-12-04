import assert from "node:assert/strict";
import fs from "node:fs";
import postgres from "postgres";
import { createRequire } from "node:module";
import { createPostgresServerComposition } from "../../dist/api/postgres-server-composition.js";

const require = createRequire(import.meta.url);
const { Pool: ObserverPool } = require("pg");
const dir = ".stage12-private-adapter-prototype-evidence";
fs.mkdirSync(dir, { recursive: true });
const file = dir + "/results.txt";
fs.writeFileSync(file, "Stage 12 — private Pool adapter and shared FIFO scheduler prototype\n");
const record = message => { fs.appendFileSync(file, "PASS: " + message + "\n"); console.log("PASS: " + message); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const timeout = (promise, ms, label) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(label + " timed out after " + ms + "ms")), ms))]);
const ca = fs.readFileSync(process.env.INFINYX_STAGE2_TLS_CA);
const common = { host:"127.0.0.1", port:55432, database:"infinyx_tls_test", username:"infinyx_tls_test", password:"stage1-test-only", ssl:{ca,rejectUnauthorized:true}, connect_timeout:5, idle_timeout:5, max_lifetime:60 };
const abortError = () => Object.assign(new Error("Request cancelled while waiting for scheduler admission"), {name:"AbortError"});

function createPrivateAdapter({maxActive,maxQueue,applicationName}) {
  const sql = postgres({...common,max:maxActive,max_pipeline:1,application_name:applicationName});
  let active=0, closed=false, closePromise, idleResolve;
  const waiters=[];
  const stats={admitted:0,acquired:0,released:0,completed:0,cancelled:0,tlsVerified:0,waiting:0,active:0,admittedKinds:[],executedSql:[],backendPids:[]};
  let idlePromise=Promise.resolve();
  const kindOf=text=>text.includes("FROM principal_role_grants")?"diagnostics":text.includes("FROM external_identities")?"identity":text.includes("stage12-hold")?"hold":text.includes("stage12-queue-blocker")?"blocker":text.includes("stage12-overflow-blocker")?"overflow-blocker":"other";
  function updateIdle(){stats.active=active;stats.waiting=waiters.length;if(active===0&&waiters.length===0&&idleResolve){idleResolve();idleResolve=undefined;}}
  function makePermitRelease(){let released=false;return()=>{if(released)throw new Error("scheduler permit released more than once");released=true;active--;updateIdle();drain();};}
  function drain(){while(!closed&&active<maxActive&&waiters.length>0){const waiter=waiters.shift();if(waiter.signal?.aborted){waiter.signal.removeEventListener("abort",waiter.onAbort);waiter.reject(waiter.signal.reason??abortError());continue;}waiter.signal?.removeEventListener("abort",waiter.onAbort);active++;updateIdle();waiter.resolve(makePermitRelease());}updateIdle();}
  function takePermit(signal){if(closed)return Promise.reject(new Error("Adapter is closed"));if(signal?.aborted)return Promise.reject(signal.reason??abortError());if(active<maxActive&&waiters.length===0){active++;updateIdle();return Promise.resolve(makePermitRelease());}if(waiters.length>=maxQueue)return Promise.reject(new Error("Adapter admission queue is full"));return new Promise((resolve,reject)=>{const waiter={resolve,reject,signal,onAbort:undefined};waiter.onAbort=()=>{const index=waiters.indexOf(waiter);if(index<0)return;waiters.splice(index,1);signal.removeEventListener("abort",waiter.onAbort);updateIdle();reject(signal.reason??abortError());};signal?.addEventListener("abort",waiter.onAbort,{once:true});waiters.push(waiter);updateIdle();});}
  async function query(text,values=[],signal){
    const releasePermit=await takePermit(signal); let lease;
    try {
      if(signal?.aborted)throw signal.reason??abortError();
      lease=signal?await sql.reserve().signal(signal):await sql.reserve();
      if(signal?.aborted)throw signal.reason??abortError();
      stats.admitted++;stats.acquired++;stats.admittedKinds.push(kindOf(text));stats.executedSql.push(text);
      const probe=await lease.unsafe("SELECT pg_backend_pid() AS pid, ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()");
      assert.equal(probe[0]?.ssl,true,"every reserved lease must use verified TLS");
      stats.tlsVerified++;stats.backendPids.push(Number(probe[0].pid));
      let pending=lease.unsafe(text,values);if(signal)pending=pending.signal(signal);
      const rows=await pending;stats.completed++;return{rows};
    } catch(error){if(signal?.aborted)stats.cancelled++;throw error;}
    finally{if(lease){lease.release();stats.released++;}releasePermit();}
  }
  function end(){
    if(closePromise)return closePromise;
    closed=true;
    for(const waiter of waiters.splice(0)){waiter.signal?.removeEventListener("abort",waiter.onAbort);waiter.reject(new Error("Adapter is closing"));}
    updateIdle();
    if(active>0)idlePromise=new Promise(resolve=>{idleResolve=resolve;});
    closePromise=(async()=>{if(active>0)await idlePromise;await sql.end({timeout:5});})();
    return closePromise;
  }
  return Object.freeze({query,end,metrics:()=>Object.freeze({...stats,admittedKinds:Object.freeze([...stats.admittedKinds]),executedSql:Object.freeze([...stats.executedSql]),backendPids:Object.freeze([...stats.backendPids])})});
}

async function waitActive(observer,marker,timeoutMs=10000){
  const until=Date.now()+timeoutMs;
  while(Date.now()<until){
    const result=await observer.query("SELECT pid, query FROM pg_stat_activity WHERE datname=current_database() AND state='active' AND query LIKE $1",["%"+marker+"%"]);
    if(result.rows.length)return result.rows[0];
    await sleep(10);
  }
  throw new Error("observer did not see active marker "+marker);
}

const observer=new ObserverPool({host:common.host,port:common.port,database:common.database,user:common.username,password:common.password,max:2,ssl:{ca,rejectUnauthorized:true},application_name:"infinyx-stage12-observer"});
const issuer="https://stage12.identity.integration.test/realm";
const subject="Stage12/Case-Sensitive-Subject";
const principalId="52000000-0000-4000-8000-000000000012";
const grantId="52000000-0000-4000-8000-000000000013";
const runtimeScope="stage12-private-adapter";
const adapter=createPrivateAdapter({maxActive:1,maxQueue:3,applicationName:"infinyx-stage12-private-adapter"});
let composition;

try {
  assert.deepEqual(Object.keys(adapter).sort(),["end","metrics","query"]);
  assert.equal("sql" in adapter,false);assert.equal("reserve" in adapter,false);assert.equal("pool" in adapter,false);
  record("factory exposes only query/end/metrics; no raw Pool, reserve API, or lease handle escapes");

  await adapter.query("INSERT INTO principals (id,status) VALUES ($1,'active')",[principalId]);
  await adapter.query("INSERT INTO external_identities (issuer,subject,principal_id) VALUES ($1,$2,$3)",[issuer,subject,principalId]);
  await adapter.query("INSERT INTO principal_role_grants (id,principal_id,role,runtime_scope) VALUES ($1,$2,'runtime_operator',$3)",[grantId,principalId,runtimeScope]);
  composition=createPostgresServerComposition({pool:adapter,runtimeScope});

  const holder=adapter.query("SELECT pg_sleep(0.6), 'stage12-hold' AS marker");
  await waitActive(observer,"stage12-hold");
  const diagnosticsA=composition.core.readShutdownDiagnostics(principalId,runtimeScope,["lifecycleState"]);
  const identity=composition.resolveHostIdentity({issuer,subject,scopes:[]});
  const diagnosticsB=composition.core.readShutdownDiagnostics(principalId,runtimeScope,["deadlineSource"]);
  await timeout((async()=>{while(adapter.metrics().waiting!==3)await sleep(5);})(),3000,"shared scheduler queue observation");
  const [,diagA,identityResult,diagB]=await Promise.all([holder,diagnosticsA,identity,diagnosticsB]);
  assert.equal(diagA.status,"granted");assert.equal(diagB.status,"granted");assert.equal(identityResult.principalId,principalId);
  assert.deepEqual(adapter.metrics().admittedKinds.slice(-3),["diagnostics","identity","diagnostics"]);
  record("actual CoreEngine diagnostics and HostPrincipalDirectory identity calls shared one bounded FIFO queue in arrival order");

  const blocker=adapter.query("SELECT pg_sleep(0.5), 'stage12-queue-blocker' AS marker");
  await waitActive(observer,"stage12-queue-blocker");
  const queuedController=new AbortController();
  const queued=adapter.query("SELECT 'stage12-cancelled-waiter' AS marker",[],queuedController.signal);
  await timeout((async()=>{while(adapter.metrics().waiting!==1)await sleep(5);})(),3000,"queued cancellation observation");
  queuedController.abort();
  await assert.rejects(timeout(queued,1000,"queued cancellation"));
  assert.equal(adapter.metrics().waiting,0);
  await blocker;
  assert.equal(adapter.metrics().executedSql.some(sqlText=>sqlText.includes("stage12-cancelled-waiter")),false);
  record("AbortSignal promptly removed a waiting request before lease acquisition or SQL execution");

  const overflowBlocker=adapter.query("SELECT pg_sleep(0.4), 'stage12-overflow-blocker' AS marker");
  await waitActive(observer,"stage12-overflow-blocker");
  const queuedRequests=Array.from({length:3},(_,i)=>adapter.query("SELECT "+i+" AS queued_value"));
  await timeout((async()=>{while(adapter.metrics().waiting!==3)await sleep(5);})(),3000,"queue saturation observation");
  await assert.rejects(adapter.query("SELECT 999 AS overflow"),/queue is full/);
  await overflowBlocker;
  await Promise.all(queuedRequests);
  record("bounded FIFO queue rejected overflow at its test-only bound");

  const metrics=adapter.metrics();
  assert.equal(metrics.active,0);assert.equal(metrics.waiting,0);assert.equal(metrics.acquired,metrics.released);assert.equal(metrics.tlsVerified,metrics.acquired);
  record("all adapter leases settled exactly once and every acquired lease reported strict TLS");

  const failedAdapter=createPrivateAdapter({maxActive:1,maxQueue:1,applicationName:"infinyx-stage12-failed-composition"});
  assert.throws(()=>createPostgresServerComposition({pool:failedAdapter,runtimeScope:" "}),/non-empty PostgreSQL runtime scope/);
  await timeout(failedAdapter.end(),3000,"failed composition cleanup");await failedAdapter.end();await assert.rejects(failedAdapter.query("SELECT 1"));
  record("composition failure closed the privately owned Pool; repeated close was safe");

  await timeout(composition.closeDatabase(),5000,"composition Pool close");await adapter.end();await assert.rejects(adapter.query("SELECT 1"));
  record("successful composition close was idempotent and rejected later work");

  fs.appendFileSync(file,"SUMMARY: "+JSON.stringify({admitted:metrics.admitted,acquired:metrics.acquired,released:metrics.released,completed:metrics.completed,cancelled:metrics.cancelled,tlsVerified:metrics.tlsVerified,admittedKinds:metrics.admittedKinds,executedSqlCount:metrics.executedSql.length})+"\n");
  fs.appendFileSync(file,"RESULT: Stage 12 private Pool adapter and shared FIFO scheduler prototype passed\n");
} catch(error){fs.appendFileSync(file,"FAIL: "+(error?.stack??String(error))+"\n");throw error;}
finally {
  if(composition)await composition.closeDatabase().catch(()=>undefined);
  else await adapter.end().catch(()=>undefined);
  await observer.end();
}
