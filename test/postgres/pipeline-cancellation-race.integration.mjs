import assert from "node:assert/strict";
import fs from "node:fs";
import postgres from "postgres";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { Pool: ObserverPool } = require("pg");
const dir = ".stage5-pipeline-evidence";
fs.mkdirSync(dir, { recursive: true });
const file = dir + "/results.txt";
fs.writeFileSync(file, "Stage 5 — Postgres.js pipeline cancellation race matrix\n");
const record = (s) => { fs.appendFileSync(file, "PASS: " + s + "\n"); console.log("PASS: " + s); };
const failRecord = (s) => { fs.appendFileSync(file, "FAIL: " + s + "\n"); console.error("FAIL: " + s); process.exitCode = 1; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const settle = async (p, label, ms = 12000) => {
 let timer;
 try { return await Promise.race([p.then(value => ({kind:"fulfilled",value}), error => ({kind:"rejected",error})), new Promise((_,reject) => { timer=setTimeout(()=>reject(new Error(label + " did not settle")),ms); })]); }
 finally { clearTimeout(timer); }
};
const codeOf = e => e?.code ?? e?.cause?.code;
const ca = fs.readFileSync(process.env.INFINYX_STAGE2_TLS_CA);
const common = {host:"127.0.0.1",port:55432,database:"infinyx_tls_test",username:"infinyx_tls_test",password:"stage1-test-only",ssl:{ca,rejectUnauthorized:true},connect_timeout:5,idle_timeout:5};
const observer = new ObserverPool({host:common.host,port:55432,database:common.database,user:"infinyx_tls_test",password:common.password,max:2,ssl:{ca,rejectUnauthorized:true},application_name:"infinyx-stage5-observer"});
async function waitActive(marker, timeoutMs=10000) {
 const until=Date.now()+timeoutMs;
 while(Date.now()<until){
  const r=await observer.query("SELECT pid,state,query FROM pg_stat_activity WHERE datname=current_database() AND state='active' AND query LIKE $1", ["%"+marker+"%"]);
  if(r.rows.length) {
   fs.appendFileSync(file, JSON.stringify({observed_marker:marker,pid:r.rows[0].pid,query:r.rows[0].query})+"\n");
   return r.rows[0];
  }
  await sleep(20);
 }
 const snapshot=await observer.query("SELECT pid,state,query FROM pg_stat_activity WHERE datname=current_database() AND state='active'");
 fs.appendFileSync(file, JSON.stringify({wait_timeout_marker:marker,active:snapshot.rows})+"\n");
 throw new Error("observer did not see active query marker " + marker);
}
async function runConfig(maxPipeline, iterations=12) {
 const label="max_pipeline="+maxPipeline;
 const dispatches=[];
 const sql=postgres({...common,max:1,max_pipeline:maxPipeline,application_name:"infinyx-stage5-pipeline-"+maxPipeline,debug:(connectionId,query)=>{if(query.includes("stage5-")) dispatches.push({connectionId,query,at:Date.now()});}});
 try {
  await sql.unsafe("CREATE TABLE IF NOT EXISTS public.stage5_pipeline_markers (marker text PRIMARY KEY)");
  await sql.unsafe("DELETE FROM public.stage5_pipeline_markers");
  const probeMarker="stage5-backend-probe-"+maxPipeline;
  const probe=await sql.unsafe("SELECT pg_backend_pid() AS pid, '"+probeMarker+"' AS marker");
  const probeDispatch=dispatches.find(d=>d.query.includes(probeMarker));
  assert.ok(probeDispatch,"documented debug hook did not observe backend probe dispatch");
  const pid=Number(probe[0].pid);
  let fulfilled=0, cancelled=0, other=0;
  for(let i=0;i<iterations;i++){
   const marker="stage5-"+maxPipeline+"-"+i;
   const ctl=new AbortController();
   const a=sql.unsafe("SELECT pg_sleep(2), '"+marker+"-A' AS marker").signal(ctl.signal);
   const b=sql.unsafe("INSERT INTO public.stage5_pipeline_markers(marker) VALUES ('"+marker+"') RETURNING marker");
   const aOutcome=settle(a,marker+" A");
   const bOutcome=settle(b,marker+" B");
   await waitActive(marker+"-A");
   await sleep(100);
   await waitActive(marker+"-A");
   const aDispatch=dispatches.find(d=>d.query.includes(marker+"-A"));
   const bDispatchBeforeAbort=dispatches.find(d=>d.query.includes(marker) && !d.query.includes(marker+"-A"));
   assert.ok(aDispatch,"debug hook did not observe A dispatch");
   assert.equal(aDispatch.connectionId,probeDispatch.connectionId,"A did not use the probed backend connection");
   if(maxPipeline===1) assert.equal(bDispatchBeforeAbort,undefined,"P1 B must remain queued while A is active");
   else {
    assert.ok(bDispatchBeforeAbort,"Pn B was not dispatched while A was active");
    assert.equal(bDispatchBeforeAbort.connectionId,aDispatch.connectionId,"Pn B was not dispatched on A's same connection");
   }
   const abortAt=Date.now();
   ctl.abort();
   const [ao,bo]=await Promise.all([aOutcome,bOutcome]);
   const bDispatch=dispatches.find(d=>d.query.includes(marker) && !d.query.includes(marker+"-A"));
   assert.ok(bDispatch,"debug hook did not observe B dispatch");
   if(maxPipeline===1) assert.ok(bDispatch.at>=abortAt,"P1 B dispatched before A cancellation released the connection");
   fs.appendFileSync(file,JSON.stringify({dispatch_case:marker,configuration:label,a:{connection_id:aDispatch.connectionId,at:aDispatch.at,query:aDispatch.query},b:{connection_id:bDispatch.connectionId,at:bDispatch.at,query:bDispatch.query},b_dispatched_before_abort:Boolean(bDispatchBeforeAbort),same_connection:aDispatch.connectionId===bDispatch.connectionId})+"\n");
   assert.equal(ao.kind,"rejected",label+" A should be canceled");
   assert.equal(codeOf(ao.error),"57014",label+" A expected SQLSTATE 57014");
   if(bo.kind==="fulfilled"){ fulfilled++; assert.equal(bo.value[0]?.marker,marker); }
   else if(codeOf(bo.error)==="57014"){ cancelled++; }
   else { other++; throw bo.error; }
   const health=await sql.unsafe("SELECT 1 AS ok"); assert.equal(Number(health[0].ok),1,label+" connection health");
  }
  const row=await sql.unsafe("SELECT count(*)::int AS n FROM public.stage5_pipeline_markers");
  const result={max_pipeline:maxPipeline,iterations,second_query_fulfilled:fulfilled,second_query_cancelled:cancelled,other_rejections:other,marker_rows:Number(row[0].n),dispatch_observed:true,connection_id:probeDispatch.connectionId};
  fs.appendFileSync(file,JSON.stringify(result)+"\n");
  if(maxPipeline===1) assert.equal(cancelled,0,label+" queued B must not be canceled by A");
  else if(cancelled>0) failRecord(label+" observed unrelated pipelined B cancellation in "+cancelled+"/"+iterations+" trials");
  else record(label+" second query fulfilled in all "+iterations+" bounded trials; this is evidence for tested schedule, not a proof race is impossible");
  if(maxPipeline===1) record(label+" queued second query survived cancellation of A in all "+iterations+" trials");
 } finally { await sql.end({timeout:5}); }
}
async function queuedAbort(){
 const dispatches=[];
 const sql=postgres({...common,max:1,max_pipeline:1,application_name:"infinyx-stage5-queued-abort",debug:(connectionId,query)=>{if(query.includes("stage5-")) dispatches.push({connectionId,query,at:Date.now()});}});
 try {
  await sql.unsafe("DELETE FROM public.stage5_pipeline_markers");
  const marker="stage5-queued-abort";
  const aCtl=new AbortController(), bCtl=new AbortController();
  const a=sql.unsafe("SELECT pg_sleep(3), 'stage5-queued-abort-A' AS marker").signal(aCtl.signal);
  const b=sql.unsafe("INSERT INTO public.stage5_pipeline_markers(marker) VALUES ('"+marker+"') RETURNING marker").signal(bCtl.signal);
  const aOutcome=settle(a,"active A abort");
  const bOutcome=settle(b,"queued B abort");
  await waitActive("stage5-queued-abort-A"); await sleep(100);
  assert.equal(dispatches.some(d=>d.query.includes("INSERT INTO public.stage5_pipeline_markers") && d.query.includes(marker)),false,"queued B reached the driver's dispatch hook before abort");
  bCtl.abort();
  const beforeRelease=await Promise.race([bOutcome,sleep(250).then(()=>({kind:"pending"}))]);
  assert.equal(beforeRelease.kind,"rejected","queued B must reject before A releases pool capacity");
  assert.equal(codeOf(beforeRelease.error),"57014","queued B abort expected SQLSTATE 57014");
  aCtl.abort(); const ao=await aOutcome; assert.equal(ao.kind,"rejected"); assert.equal(codeOf(ao.error),"57014");
  assert.equal(dispatches.some(d=>d.query.includes("INSERT INTO public.stage5_pipeline_markers") && d.query.includes(marker)),false,"aborted queued B was dispatched after cancellation");
  const aDispatch=dispatches.find(d=>d.query.includes("stage5-queued-abort-A"));
  fs.appendFileSync(file,JSON.stringify({queued_abort:{a_dispatch_connection_id:aDispatch?.connectionId,b_dispatch_observed:false,aborted_before_pool_release:true}})+"\n");
  const rows=await sql.unsafe("SELECT count(*)::int AS n FROM public.stage5_pipeline_markers WHERE marker=$1",[marker]);
  assert.equal(Number(rows[0].n),0,"aborted queued SQL must never execute");
  record("P1 queued B abort rejected before A released pool capacity; marker proves SQL never executed");
 } finally { await sql.end({timeout:5}); }
}
try {
 const tls=await observer.query("SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()"); assert.equal(tls.rows[0]?.ssl,true); record("independent observer uses strict verified TLS");
 fs.appendFileSync(dir+"/runtime.txt",["Node.js: "+process.version,"Candidate: postgres@4.2.0","PostgreSQL: 16 strict TLS hostssl fixture","Configurations: max_pipeline=1 and max_pipeline=4","No application dependency, production source, or runtime configuration changed."].join("\n")+"\n");
 await runConfig(1,12);
 await runConfig(4,20);
 await queuedAbort();
 record("Stage 5 matrix completed");
} catch(e) { failRecord((e?.code??e?.cause?.code??e?.name??"Error")+": "+String(e?.message??"").slice(0,240)); process.exitCode=1; }
finally { await observer.end(); }
