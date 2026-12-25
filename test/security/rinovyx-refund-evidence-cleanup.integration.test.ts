import {randomUUID} from "node:crypto";
import {afterAll,beforeAll,describe,expect,it} from "vitest";
import {Pool} from "pg";
const databaseUrl=process.env.INFINYX_POSTGRES_INTEGRATION_URL ?? process.env.DATABASE_URL;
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
 it("persists a failed storage delete and recovers on a later retry",async()=>{
  const evidenceId=randomUUID(),digest="d".repeat(64),objectKey=`refund-evidence/${evidenceId}/${digest}`;
  const inserted=await admin.query<{cleanup_id:string}>(`INSERT INTO public.rinovyx_refund_evidence_cleanup_jobs
   (evidence_review_id,object_key,sha256,size_bytes,content_type,reason_code)
   VALUES($1::uuid,$2,$3,12,'application/pdf','refund_completion_rejected') RETURNING cleanup_id`,[evidenceId,objectKey,digest]);
  const cleanupId=inserted.rows[0]!.cleanup_id,worker=await admin.connect();
  let open=false;
  try{
   await worker.query("SET SESSION AUTHORIZATION rinovyx_financial_worker");await worker.query("BEGIN");open=true;
   const first=await worker.query<{claim_token:string}>("SELECT claim_token FROM public.rinovyx_claim_refund_evidence_cleanup(1)");
   expect(first.rows).toHaveLength(1);
   const failed=await worker.query<{recorded:boolean}>(
    "SELECT public.rinovyx_finish_refund_evidence_cleanup($1::uuid,$2::uuid,false,'storage_delete_failed') AS recorded",
    [cleanupId,first.rows[0]!.claim_token]);
   expect(failed.rows[0]?.recorded).toBe(true);await worker.query("COMMIT");open=false;
   await worker.query("RESET SESSION AUTHORIZATION");
   const pending=await admin.query<{status:string;attempts:number;last_error_code:string}>(
    "SELECT status,attempts,last_error_code FROM public.rinovyx_refund_evidence_cleanup_jobs WHERE cleanup_id=$1::uuid",[cleanupId]);
   expect(pending.rows[0]).toEqual({status:"pending",attempts:1,last_error_code:"storage_delete_failed"});
   await admin.query("UPDATE public.rinovyx_refund_evidence_cleanup_jobs SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE cleanup_id=$1::uuid",[cleanupId]);
   await worker.query("SET SESSION AUTHORIZATION rinovyx_financial_worker");await worker.query("BEGIN");open=true;
   const retry=await worker.query<{cleanup_id:string;claim_token:string}>("SELECT cleanup_id,claim_token FROM public.rinovyx_claim_refund_evidence_cleanup(1)");
   expect(retry.rows).toHaveLength(1);expect(retry.rows[0]?.cleanup_id).toBe(cleanupId);
   const recovered=await worker.query<{recorded:boolean}>(
    "SELECT public.rinovyx_finish_refund_evidence_cleanup($1::uuid,$2::uuid,true,NULL) AS recorded",
    [cleanupId,retry.rows[0]!.claim_token]);
   expect(recovered.rows[0]?.recorded).toBe(true);await worker.query("COMMIT");open=false;
   await worker.query("RESET SESSION AUTHORIZATION");
   const completed=await admin.query<{status:string;attempts:number;last_error_code:string|null}>(
    "SELECT status,attempts,last_error_code FROM public.rinovyx_refund_evidence_cleanup_jobs WHERE cleanup_id=$1::uuid",[cleanupId]);
   expect(completed.rows[0]).toEqual({status:"completed",attempts:2,last_error_code:null});
  }finally{
   if(open)await worker.query("ROLLBACK").catch(()=>undefined);
   await worker.query("RESET SESSION AUTHORIZATION").catch(()=>undefined);worker.release();
   await admin.query("DELETE FROM public.rinovyx_refund_evidence_cleanup_jobs WHERE cleanup_id=$1::uuid",[cleanupId]);
  }
 });

 it("protects a cleanup job when the exact object key is attached to a valid refund evidence row",async()=>{
  const tenantId=`cleanup-protected-${randomUUID()}`;
  const storeSlug=`cleanup-protected-${randomUUID().replaceAll("-","").slice(0,16)}`;
  const orderId=randomUUID(),actorId=randomUUID(),evidenceId=randomUUID(),digest="e".repeat(64);
  const objectKey=`refund-evidence/${evidenceId}/${digest}`,refundReference=`refund-${randomUUID()}`;
  await admin.query(`INSERT INTO public.tenants
    (id,name,currency_code,currency_minor_unit_exponent,storefront_slug,storefront_status,storefront_published_at)
    VALUES($1,'Cleanup protection fixture','USD',2,$2,'published',clock_timestamp())`,[tenantId,storeSlug]);
  await admin.query("INSERT INTO public.users (id) VALUES ($1::uuid)",[actorId]);
  await admin.query(`INSERT INTO public.orders
    (order_id,tenant_id,status,currency_code,currency_minor_unit_exponent,subtotal_minor_units,total_minor_units)
    VALUES($1::uuid,$2,'draft','USD',2,0,0)`,[orderId,tenantId]);
  await admin.query(`INSERT INTO public.rinovyx_refund_bank_evidence_reviews(
    evidence_review_id,tenant_id,order_id,refund_reference,object_key,content_type,size_bytes,sha256,
    bank_transaction_id,bank_settled_at,beneficiary_account_ref,transfer_reference,amount_minor_units,
    currency_code,reviewer_user_id,review_reason,idempotency_key
   ) VALUES($1::uuid,$2,$3::uuid,$4,$5,'application/pdf',12,$6,$7,clock_timestamp(),
    'bankref:cleanup-fixture','transfer-cleanup-fixture',1000,'USD',$8::uuid,
    'Valid attached refund evidence fixture',$9)`,
   [evidenceId,tenantId,orderId,refundReference,objectKey,digest,`bank-${randomUUID()}`,actorId,`idem-${randomUUID()}`]);
  const queued=await admin.query<{cleanup_id:string}>(`INSERT INTO public.rinovyx_refund_evidence_cleanup_jobs
    (evidence_review_id,object_key,sha256,size_bytes,content_type,reason_code)
    VALUES($1::uuid,$2,$3,12,'application/pdf','refund_completion_rejected') RETURNING cleanup_id`,
    [evidenceId,objectKey,digest]);
  const cleanupId=queued.rows[0]!.cleanup_id,worker=await admin.connect();
  let open=false;
  try{
   await worker.query("SET SESSION AUTHORIZATION rinovyx_financial_worker");await worker.query("BEGIN");open=true;
   const claimed=await worker.query("SELECT * FROM public.rinovyx_claim_refund_evidence_cleanup(1)");
   expect(claimed.rows).toHaveLength(0);
   await worker.query("COMMIT");open=false;await worker.query("RESET SESSION AUTHORIZATION");
   const state=await admin.query<{status:string;attempts:number;last_error_code:string}>(
    "SELECT status,attempts,last_error_code FROM public.rinovyx_refund_evidence_cleanup_jobs WHERE cleanup_id=$1::uuid",[cleanupId]);
   expect(state.rows[0]).toEqual({status:"protected",attempts:1,last_error_code:"object_became_referenced"});
  }finally{
   if(open)await worker.query("ROLLBACK").catch(()=>undefined);
   await worker.query("RESET SESSION AUTHORIZATION").catch(()=>undefined);worker.release();
   await admin.query("DELETE FROM public.rinovyx_refund_evidence_cleanup_jobs WHERE cleanup_id=$1::uuid",[cleanupId]);
  }
 });


 it("reclaims an expired lease and rejects a stale worker claim token",async()=>{
  const evidenceId=randomUUID(),digest="f".repeat(64),objectKey=`refund-evidence/${evidenceId}/${digest}`;
  const inserted=await admin.query<{cleanup_id:string}>(`INSERT INTO public.rinovyx_refund_evidence_cleanup_jobs
   (evidence_review_id,object_key,sha256,size_bytes,content_type,reason_code)
   VALUES($1::uuid,$2,$3,12,'application/pdf','uncertain_commit_reconciliation') RETURNING cleanup_id`,[evidenceId,objectKey,digest]);
  const cleanupId=inserted.rows[0]!.cleanup_id,worker=await admin.connect();
  let open=false;
  try{
   await worker.query("SET SESSION AUTHORIZATION rinovyx_financial_worker");
   await worker.query("BEGIN");open=true;
   const first=await worker.query<{claim_token:string}>("SELECT claim_token FROM public.rinovyx_claim_refund_evidence_cleanup(1)");
   expect(first.rows).toHaveLength(1);
   const staleToken=first.rows[0]!.claim_token;
   await worker.query("COMMIT");open=false;
   await worker.query("RESET SESSION AUTHORIZATION");
   await admin.query("UPDATE public.rinovyx_refund_evidence_cleanup_jobs SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE cleanup_id=$1::uuid",[cleanupId]);
   await worker.query("SET SESSION AUTHORIZATION rinovyx_financial_worker");
   await worker.query("BEGIN");open=true;
   const reclaimed=await worker.query<{claim_token:string}>("SELECT claim_token FROM public.rinovyx_claim_refund_evidence_cleanup(1)");
   expect(reclaimed.rows).toHaveLength(1);
   expect(reclaimed.rows[0]!.claim_token).not.toBe(staleToken);
   const staleFinish=await worker.query<{recorded:boolean}>(
    "SELECT public.rinovyx_finish_refund_evidence_cleanup($1::uuid,$2::uuid,true,NULL) AS recorded",
    [cleanupId,staleToken]);
   expect(staleFinish.rows[0]?.recorded).toBe(false);
   const currentFinish=await worker.query<{recorded:boolean}>(
    "SELECT public.rinovyx_finish_refund_evidence_cleanup($1::uuid,$2::uuid,true,NULL) AS recorded",
    [cleanupId,reclaimed.rows[0]!.claim_token]);
   expect(currentFinish.rows[0]?.recorded).toBe(true);
   await worker.query("COMMIT");open=false;
   await worker.query("RESET SESSION AUTHORIZATION");
   const completed=await admin.query<{status:string;attempts:number}>(
    "SELECT status,attempts FROM public.rinovyx_refund_evidence_cleanup_jobs WHERE cleanup_id=$1::uuid",[cleanupId]);
   expect(completed.rows[0]).toEqual({status:"completed",attempts:2});
  }finally{
   if(open)await worker.query("ROLLBACK").catch(()=>undefined);
   await worker.query("RESET SESSION AUTHORIZATION").catch(()=>undefined);worker.release();
   await admin.query("DELETE FROM public.rinovyx_refund_evidence_cleanup_jobs WHERE cleanup_id=$1::uuid",[cleanupId]);
  }
 });

});
