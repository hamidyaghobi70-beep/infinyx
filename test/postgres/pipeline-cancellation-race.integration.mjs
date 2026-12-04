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
async function completionObservedBeforeAbort(iterations=8){
 const dispatches=[];
 const sql=postgres({...common,max:1,max_pipeline:4,application_name:"infinyx-stage5-completion-observed",debug:(connectionId,query)=>{if(query.includes("stage5-")) dispatches.push({connectionId,query,at:Date.now()});}});
 try {
  const probeMarker="stage5-completion-probe";
  const probe=await sql.unsafe("SELECT pg_backend_pid() AS pid, '"+probeMarker+"' AS marker");
  const probeDispatch=dispatches.find(d=>d.query.includes(probeMarker));
  assert.ok(probeDispatch,"completion case debug hook did not observe backend probe");
  const pid=Number(probe[0].pid);
  for(let i=0;i<iterations;i++){
   const marker="stage5-complete-"+i;
   const ctl=new AbortController();
   const a=sql.unsafe("SELECT pg_sleep(0.1), '"+marker+"-A' AS marker").signal(ctl.signal);
   const b=sql.unsafe("SELECT pg_sleep(0.5), '"+marker+"-B' AS marker");
   const aOutcome=settle(a,marker+" A completion");
   const bOutcome=settle(b,marker+" B completion");
   await waitActive(marker+"-A");
   await sleep(10);
   const aDispatch=dispatches.find(d=>d.query.includes(marker+"-A"));
   const bDispatch=dispatches.find(d=>d.query.includes(marker+"-B"));
   assert.ok(aDispatch && bDispatch,"completion case A/B dispatch not observed");
   assert.equal(aDispatch.connectionId,probeDispatch.connectionId);
   assert.equal(bDispatch.connectionId,aDispatch.connectionId,"B was not dispatched on A's same connection");
   const ao=await aOutcome;
   assert.equal(ao.kind,"fulfilled","A result must be observed before abort");
   assert.equal(ao.value[0]?.marker,marker+"-A");
   const aObservedAt=Date.now();
   assert.ok(bDispatch.at<=aObservedAt,"B was not dispatched before A completion was observed");
   await waitActive(marker+"-B");
   ctl.abort();
   const bo=await bOutcome;
   assert.equal(bo.kind,"fulfilled","aborting A after its result was observed must not cancel B");
   assert.equal(bo.value[0]?.marker,marker+"-B");
   fs.appendFileSync(file,JSON.stringify({completion_observed_case:marker,a_connection_id:aDispatch.connectionId,b_connection_id:bDispatch.connectionId,b_dispatched_before_a_observed:true,a_observed_before_abort:true,b_fulfilled:true})+"\n");
   const health=await sql.unsafe("SELECT 1 AS ok"); assert.equal(Number(health[0].ok),1);
  }
  record("PIPE-RACE-002: A result observed before abort; already-dispatched B remained fulfilled in "+iterations+" trials");
 } finally { await sql.end({timeout:5}); }
}
async function completionBoundaryRace(iterations=18,maxPipeline=4){
 const dispatches=[];
 const label="max_pipeline="+maxPipeline;
 const sql=postgres({...common,max:1,max_pipeline:maxPipeline,application_name:"infinyx-stage5-completion-boundary-"+maxPipeline,debug:(connectionId,query)=>{if(query.includes("stage5-")) dispatches.push({connectionId,query,at:Date.now()});}});
 try {
  const probeMarker="stage5-boundary-probe-"+maxPipeline;
  const probe=await sql.unsafe("SELECT pg_backend_pid() AS pid, '"+probeMarker+"' AS marker");
  const probeDispatch=dispatches.find(d=>d.query.includes(probeMarker));
  assert.ok(probeDispatch,"boundary case debug hook did not observe backend probe");
  let fulfilledA=0, cancelledA=0, fulfilledB=0, failedB=0;
  const failureCodes=[];
  const delays=[0,50,100];
  for(let i=0;i<iterations;i++){
   const marker="stage5-boundary-"+maxPipeline+"-"+i;
   const delayMs=delays[i%delays.length];
   const ctl=new AbortController();
   const a=sql.unsafe("SELECT pg_sleep(0.12), '"+marker+"-A' AS marker").signal(ctl.signal);
   const b=sql.unsafe("SELECT pg_sleep(0.25), '"+marker+"-B' AS marker");
   const aOutcome=settle(a,marker+" A boundary");
   const bOutcome=settle(b,marker+" B boundary");
   await waitActive(marker+"-A");
   await sleep(10);
   const aDispatch=dispatches.find(d=>d.query.includes(marker+"-A"));
   const bDispatchBeforeAbort=dispatches.find(d=>d.query.includes(marker+"-B"));
   assert.ok(aDispatch,"boundary case A dispatch not observed");
   assert.equal(aDispatch.connectionId,probeDispatch.connectionId);
   if(maxPipeline===1) assert.equal(bDispatchBeforeAbort,undefined,"P1 B must remain queued while A is active");
   else {
    assert.ok(bDispatchBeforeAbort,"Pn B was not dispatched while A was active");
    assert.equal(bDispatchBeforeAbort.connectionId,aDispatch.connectionId,"Pn B was not dispatched on A's same connection");
   }
   await sleep(delayMs);
   const beforeAbort=await Promise.race([aOutcome,sleep(10).then(()=>({kind:"pending"}))]);
   let ao, timing;
   if(beforeAbort.kind==="pending"){
    timing="abort-requested-while-A-pending";
    const abortAt=Date.now();
    ctl.abort();
    ao=await aOutcome;
    if(maxPipeline===1) {
     // Pool-waiting B must only dispatch after A's cancellation releases capacity.
     const bEvent=await waitForDispatch(dispatches,marker+"-B");
     assert.ok(bEvent.at>=abortAt,"P1 B dispatched before A cancellation released Pool capacity");
    }
   } else {
    timing="A-result-observed-before-abort";
    ao=beforeAbort;
    ctl.abort();
   }
   if(ao.kind==="fulfilled"){
    assert.equal(ao.value[0]?.marker,marker+"-A");
    fulfilledA++;
   } else {
    assert.equal(ao.kind,"rejected","A must either fulfill or reject exactly once");
    assert.equal(codeOf(ao.error),"57014","A cancellation expected SQLSTATE 57014");
    cancelledA++;
   }
   const bo=await bOutcome;
   if(bo.kind==="fulfilled"){
    assert.equal(bo.value[0]?.marker,marker+"-B");
    fulfilledB++;
   } else {
    failedB++;
    failureCodes.push(codeOf(bo.error)??"NO_SQLSTATE");
   }
   const bDispatch=dispatches.find(d=>d.query.includes(marker+"-B"));
   assert.ok(bDispatch,"boundary case B dispatch not observed after settlement");
   assert.equal(bDispatch.connectionId,aDispatch.connectionId,"boundary B did not use A's same connection");
   fs.appendFileSync(file,JSON.stringify({completion_boundary_case:marker,delay_ms:delayMs,timing,a_connection_id:aDispatch.connectionId,b_connection_id:bDispatch.connectionId,b_dispatched_before_abort:Boolean(bDispatchBeforeAbort),a_outcome:ao.kind,b_outcome:bo.kind,b_sqlstate:codeOf(bo.error)??null,b_error:bo.error?.message??null})+"\n");
   const health=await sql.unsafe("SELECT 1 AS ok"); assert.equal(Number(health[0].ok),1);
  }
  const summary={max_pipeline:maxPipeline,completion_boundary_iterations:iterations,a_fulfilled:fulfilledA,a_cancelled:cancelledA,b_fulfilled:fulfilledB,b_failed:failedB,b_failure_codes:failureCodes};
  fs.appendFileSync(file,JSON.stringify(summary)+"\n");
  if(failedB>0) failRecord("PIPE-RACE-003 "+label+": B was canceled/rejected in "+failedB+"/"+iterations+" boundary trials; SQLSTATEs="+failureCodes.join(","));
  else record("PIPE-RACE-003 "+label+": "+iterations+" controlled completion-boundary trials; A fulfilled="+fulfilledA+", canceled="+cancelledA+"; B fulfilled="+fulfilledB);
 } finally { await sql.end({timeout:5}); }
}
async function waitForDispatch(dispatches, marker, timeoutMs=5000){
 const until=Date.now()+timeoutMs;
 while(Date.now()<until){
  const found=dispatches.find(d=>d.query.includes(marker));
  if(found) return found;
  await sleep(10);
 }
 throw new Error("driver dispatch hook did not observe queued query "+marker);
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
 await completionObservedBeforeAbort(8);
 await completionBoundaryRace(18,1);
 await completionBoundaryRace(18,4);
 await queuedAbort();
 record("Stage 5 matrix completed");
} catch(e) { failRecord((e?.code??e?.cause?.code??e?.name??"Error")+": "+String(e?.message??"").slice(0,240)); process.exitCode=1; }
finally { await observer.end(); }
