import {randomUUID} from "node:crypto";
import {afterAll,beforeAll,describe,expect,it} from "vitest";
import {Pool} from "pg";
const databaseUrl=process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe=describe.skipIf(!databaseUrl);
postgresDescribe("RINOVYX refund evidence cleanup worker PostgreSQL concurrency",()=>{
 let admin:Pool;
 beforeAll(()=>{if(!databaseUrl)throw new Error("PostgreSQL integration database URL is required.");admin=new Pool({connectionString:databaseUrl,ssl:false,max:4})});
 afterAll(async()=>{await admin?.end()});
 it("skips an evidence lock held by another worker and claims independent work",async()=>{
  const firstEvidenceId=randomUUID(),secondEvidenceId=randomUUID();
  const firstDigest="b".repeat(64),secondDigest="c".repeat(64);
  const firstObjectKey=`refund-evidence/${firstEvidenceId}/${firstDigest}`;
  const secondObjectKey=`refund-evidence/${secondEvidenceId}/${secondDigest}`;
  const firstInserted=await admin.query<{cleanup_id:string}>(`INSERT INTO public.rinovyx_refund_evidence_cleanup_jobs
   (evidence_review_id,object_key,sha256,size_bytes,content_type,reason_code)
   VALUES($1::uuid,$2,$3,12,'application/pdf','upload_verification_failed') RETURNING cleanup_id`,[firstEvidenceId,firstObjectKey,firstDigest]);
  const secondInserted=await admin.query<{cleanup_id:string}>(`INSERT INTO public.rinovyx_refund_evidence_cleanup_jobs
   (evidence_review_id,object_key,sha256,size_bytes,content_type,reason_code)
   VALUES($1::uuid,$2,$3,12,'application/pdf','upload_verification_failed') RETURNING cleanup_id`,[secondEvidenceId,secondObjectKey,secondDigest]);
  const firstCleanupId=firstInserted.rows[0]!.cleanup_id,secondCleanupId=secondInserted.rows[0]!.cleanup_id;
  // Make selection order deterministic even when both inserts share a timestamp.
  await admin.query("UPDATE public.rinovyx_refund_evidence_cleanup_jobs SET created_at=clock_timestamp()-interval '1 minute',next_attempt_at=clock_timestamp()-interval '1 minute' WHERE cleanup_id=$1::uuid",[firstCleanupId]);
  const first=await admin.connect(),second=await admin.connect();
  let firstOpen=false,secondOpen=false;
  try{
   await first.query("SET SESSION AUTHORIZATION rinovyx_financial_worker");await first.query("BEGIN");firstOpen=true;
   const claim1=await first.query<{claim_token:string;object_key:string}>("SELECT claim_token,object_key FROM public.rinovyx_claim_refund_evidence_cleanup(1)");
   expect(claim1.rows).toHaveLength(1);expect(claim1.rows[0]?.object_key).toBe(firstObjectKey);
   await second.query("SET SESSION AUTHORIZATION rinovyx_financial_worker");await second.query("BEGIN");secondOpen=true;
   await second.query("SET LOCAL lock_timeout='1s'");
   const claim2=await second.query<{cleanup_id:string;claim_token:string;object_key:string}>("SELECT * FROM public.rinovyx_claim_refund_evidence_cleanup(1)");
   expect(claim2.rows).toHaveLength(1);
   expect(claim2.rows[0]?.cleanup_id).toBe(secondCleanupId);
   expect(claim2.rows[0]?.object_key).toBe(secondObjectKey);
   const finished2=await second.query<{recorded:boolean}>("SELECT public.rinovyx_finish_refund_evidence_cleanup($1::uuid,$2::uuid,true,NULL) AS recorded",[secondCleanupId,claim2.rows[0]!.claim_token]);
   expect(finished2.rows[0]?.recorded).toBe(true);
   const finished1=await first.query<{recorded:boolean}>("SELECT public.rinovyx_finish_refund_evidence_cleanup($1::uuid,$2::uuid,true,NULL) AS recorded",[firstCleanupId,claim1.rows[0]!.claim_token]);
   expect(finished1.rows[0]?.recorded).toBe(true);
   await second.query("COMMIT");secondOpen=false;
   await first.query("COMMIT");firstOpen=false;
   const state=await admin.query<{cleanup_id:string;status:string;attempts:number}>(
    "SELECT cleanup_id,status,attempts FROM public.rinovyx_refund_evidence_cleanup_jobs WHERE cleanup_id=ANY($1::uuid[]) ORDER BY cleanup_id",
    [[firstCleanupId,secondCleanupId]]);
   expect(state.rows).toHaveLength(2);
   expect(state.rows.every(row=>row.status==="completed"&&row.attempts===1)).toBe(true);
  }finally{
   if(firstOpen)await first.query("ROLLBACK").catch(()=>undefined);if(secondOpen)await second.query("ROLLBACK").catch(()=>undefined);
   await first.query("RESET SESSION AUTHORIZATION").catch(()=>undefined);await second.query("RESET SESSION AUTHORIZATION").catch(()=>undefined);
   first.release();second.release();
   await admin.query("DELETE FROM public.rinovyx_refund_evidence_cleanup_jobs WHERE cleanup_id=ANY($1::uuid[])",[[firstCleanupId,secondCleanupId]]);
  }
 });
});
