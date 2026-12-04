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
async function waitActive(pid, marker, timeoutMs=10000) {
 const until=Date.now()+timeoutMs;
 while(Date.now()<until){
  const r=await observer.query("SELECT pid,state,query FROM pg_stat_activity WHERE pid=$1 AND state='active'", [pid]);
  if(r.rows.length && r.rows[0].query.includes(marker)) {
   fs.appendFileSync(file, JSON.stringify({observed_marker:marker,pid:r.rows[0].pid,query:r.rows[0].query})+"\\n");
   return r.rows[0];
  }
  await sleep(20);
 }
 const snapshot=await observer.query("SELECT pid,state,query FROM pg_stat_activity WHERE pid=$1", [pid]);
 fs.appendFileSync(file, JSON.stringify({wait_timeout_marker:marker,backend:snapshot.rows})+"\\n");
 throw new Error("observer did not see active query marker " + marker + " on backend " + pid);
}
async function runConfig(maxPipeline, iterations=12) {
 const label="max_pipeline="+maxPipeline;
 const sql=postgres({...common,max:1,max_pipeline:maxPipeline,application_name:"infinyx-stage5-pipeline-"+maxPipeline});
 const reserved=await sql.reserve();
 try {
  await reserved.unsafe("CREATE TABLE IF NOT EXISTS public.stage5_pipeline_markers (marker text PRIMARY KEY)");
  await reserved.unsafe("DELETE FROM public.stage5_pipeline_markers");
  const pid=Number((await reserved.unsafe("SELECT pg_backend_pid() AS pid"))[0].pid);
  let fulfilled=0, cancelled=0, other=0;
  for(let i=0;i<iterations;i++){
   const marker="stage5-"+maxPipeline+"-"+i;
   const ctl=new AbortController();
   const a=reserved.unsafe("SELECT pg_sleep(2), '"+marker+"-A' AS marker").signal(ctl.signal);
   const b=reserved.unsafe("INSERT INTO public.stage5_pipeline_markers(marker) VALUES ('"+marker+"') RETURNING marker");
   const aOutcome=settle(a,marker+" A");
   const bOutcome=settle(b,marker+" B");
   await waitActive(pid,marker+"-A");
   await sleep(100);
   ctl.abort();
   const [ao,bo]=await Promise.all([aOutcome,bOutcome]);
   assert.equal(ao.kind,"rejected",label+" A should be canceled");
   assert.equal(codeOf(ao.error),"57014",label+" A expected SQLSTATE 57014");
   if(bo.kind==="fulfilled"){ fulfilled++; assert.equal(bo.value[0]?.marker,marker); }
   else if(codeOf(bo.error)==="57014"){ cancelled++; }
   else { other++; throw bo.error; }
   const health=await reserved.unsafe("SELECT 1 AS ok"); assert.equal(Number(health[0].ok),1,label+" connection health");
  }
  const row=await reserved.unsafe("SELECT count(*)::int AS n FROM public.stage5_pipeline_markers");
  const result={max_pipeline:maxPipeline,iterations,second_query_fulfilled:fulfilled,second_query_cancelled:cancelled,other_rejections:other,marker_rows:Number(row[0].n)};
  fs.appendFileSync(file,JSON.stringify(result)+"\n");
  if(maxPipeline===1) assert.equal(cancelled,0,label+" queued B must not be canceled by A");
  else if(cancelled>0) failRecord(label+" observed unrelated pipelined B cancellation in "+cancelled+"/"+iterations+" trials");
  else record(label+" second query fulfilled in all "+iterations+" bounded trials; this is evidence for tested schedule, not a proof race is impossible");
  if(maxPipeline===1) record(label+" queued second query survived cancellation of A in all "+iterations+" trials");
 } finally { await reserved.release(); await sql.end({timeout:5}); }
}
async function queuedAbort(){
 const sql=postgres({...common,max:1,max_pipeline:1,application_name:"infinyx-stage5-queued-abort"});
 const reserved=await sql.reserve();
 try {
  await reserved.unsafe("DELETE FROM public.stage5_pipeline_markers");
  const pid=Number((await reserved.unsafe("SELECT pg_backend_pid() AS pid"))[0].pid);
  const marker="stage5-queued-abort";
  const aCtl=new AbortController(), bCtl=new AbortController();
  const a=reserved.unsafe("SELECT pg_sleep(3), 'stage5-queued-abort-A' AS marker").signal(aCtl.signal);
  const b=reserved.unsafe("INSERT INTO public.stage5_pipeline_markers(marker) VALUES ('"+marker+"') RETURNING marker").signal(bCtl.signal);
  const aOutcome=settle(a,"active A abort");
  const bOutcome=settle(b,"queued B abort");
  await waitActive(pid,"stage5-queued-abort-A"); await sleep(100); bCtl.abort();
  const bo=await bOutcome; assert.equal(bo.kind,"rejected"); assert.equal(codeOf(bo.error),"57014");
  aCtl.abort(); const ao=await aOutcome; assert.equal(ao.kind,"rejected"); assert.equal(codeOf(ao.error),"57014");
  const rows=await reserved.unsafe("SELECT count(*)::int AS n FROM public.stage5_pipeline_markers WHERE marker=$1",[marker]);
  assert.equal(Number(rows[0].n),0,"aborted queued SQL must never execute");
  record("P1 queued B abort rejected with 57014 and marker proves SQL never executed after capacity became available");
 } finally { await reserved.release(); await sql.end({timeout:5}); }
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
