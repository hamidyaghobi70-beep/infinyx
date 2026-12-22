import {randomUUID} from "node:crypto";
import {afterAll,beforeAll,describe,expect,it} from "vitest";
import {Pool} from "pg";
const databaseUrl=process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe=describe.skipIf(!databaseUrl);
postgresDescribe("RINOVYX refund evidence cleanup worker PostgreSQL concurrency",()=>{
 let admin:Pool;
 beforeAll(()=>{if(!databaseUrl)throw new Error("PostgreSQL integration database URL is required.");admin=new Pool({connectionString:databaseUrl,ssl:false,max:4})});
 afterAll(async()=>{await admin?.end()});
 it("allows only one concurrent worker to claim and complete the same orphan job",async()=>{
  const evidenceId=randomUUID(),digest="b".repeat(64),objectKey=`refund-evidence/${evidenceId}/${digest}`;
  const inserted=await admin.query<{cleanup_id:string}>(`INSERT INTO public.rinovyx_refund_evidence_cleanup_jobs
   (evidence_review_id,object_key,sha256,size_bytes,content_type,reason_code)
   VALUES($1::uuid,$2,$3,12,'application/pdf','upload_verification_failed') RETURNING cleanup_id`,[evidenceId,objectKey,digest]);
  const cleanupId=inserted.rows[0]!.cleanup_id,first=await admin.connect(),second=await admin.connect();
  let firstOpen=false,secondOpen=false;
  try{
   await first.query("SET SESSION AUTHORIZATION rinovyx_financial_worker");await first.query("BEGIN");firstOpen=true;
   const claim1=await first.query<{claim_token:string;object_key:string}>("SELECT claim_token,object_key FROM public.rinovyx_claim_refund_evidence_cleanup(1)");
   expect(claim1.rows).toHaveLength(1);expect(claim1.rows[0]?.object_key).toBe(objectKey);
   await second.query("SET SESSION AUTHORIZATION rinovyx_financial_worker");await second.query("BEGIN");secondOpen=true;
   let secondResolved=false;
   const secondClaim=second.query("SELECT * FROM public.rinovyx_claim_refund_evidence_cleanup(1)").then(value=>{secondResolved=true;return value});
   await new Promise(resolve=>setTimeout(resolve,100));expect(secondResolved).toBe(false);
   const finished=await first.query<{recorded:boolean}>("SELECT public.rinovyx_finish_refund_evidence_cleanup($1::uuid,$2::uuid,true,NULL) AS recorded",[cleanupId,claim1.rows[0]!.claim_token]);
   expect(finished.rows[0]?.recorded).toBe(true);await first.query("COMMIT");firstOpen=false;
   const claim2=await secondClaim;expect(claim2.rows).toHaveLength(0);await second.query("COMMIT");secondOpen=false;
   const state=await admin.query<{status:string;attempts:number}>("SELECT status,attempts FROM public.rinovyx_refund_evidence_cleanup_jobs WHERE cleanup_id=$1::uuid",[cleanupId]);
   expect(state.rows[0]).toEqual({status:"completed",attempts:1});
  }finally{
   if(firstOpen)await first.query("ROLLBACK").catch(()=>undefined);if(secondOpen)await second.query("ROLLBACK").catch(()=>undefined);
   await first.query("RESET SESSION AUTHORIZATION").catch(()=>undefined);await second.query("RESET SESSION AUTHORIZATION").catch(()=>undefined);
   first.release();second.release();await admin.query("DELETE FROM public.rinovyx_refund_evidence_cleanup_jobs WHERE cleanup_id=$1::uuid",[cleanupId]);
  }
 });
});
