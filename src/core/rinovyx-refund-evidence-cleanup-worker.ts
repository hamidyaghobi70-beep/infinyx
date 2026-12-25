import type { Logger } from "pino";
import type { Pool, PoolClient } from "pg";
import type { CoreModule, ModuleContext } from "./contracts.js";
import { deleteRinovyxRefundEvidence } from "../storage/rinovyx-refund-evidence-storage.js";

export interface RinovyxRefundEvidenceCleanupWorkerOptions {
  readonly intervalMs?: number;
  readonly batchSize?: number;
  /** Injectable storage boundary for deterministic tests; production defaults to the private object-storage adapter. */
  readonly deleteEvidence?: (objectKey: string) => Promise<boolean>;
}
const DEFAULT_INTERVAL_MS=30_000, DEFAULT_BATCH_SIZE=10;
function boundedInteger(value:number|undefined,fallback:number,min:number,max:number,name:string):number {
  const resolved=value??fallback;
  if(!Number.isSafeInteger(resolved)||resolved<min||resolved>max) throw new TypeError(`${name} must be an integer between ${min} and ${max}.`);
  return resolved;
}

/** Deletes only DB-proven orphan objects while retaining evidence-ID locks through provider I/O and result persistence. */
export function createRinovyxRefundEvidenceCleanupWorkerModule(
  pool:Pick<Pool,"connect"|"query">,logger:Pick<Logger,"info"|"error">,options:RinovyxRefundEvidenceCleanupWorkerOptions={}
):CoreModule {
  const intervalMs=boundedInteger(options.intervalMs,DEFAULT_INTERVAL_MS,1_000,300_000,"intervalMs");
  const batchSize=boundedInteger(options.batchSize,DEFAULT_BATCH_SIZE,1,50,"batchSize");
  const deleteEvidence=options.deleteEvidence??deleteRinovyxRefundEvidence;
  let timer:ReturnType<typeof setTimeout>|undefined,running:Promise<void>|undefined,stopped=true;
  const schedule=():void=>{if(stopped)return;timer=setTimeout(()=>{void runBatch()},intervalMs);timer.unref?.()};
  const runBatch=async():Promise<void>=>{
    if(stopped||running)return running;
    running=(async()=>{
      let client:PoolClient|undefined,open=false;
      try {
        client=await pool.connect(); await client.query("BEGIN"); open=true;
        const jobs=await client.query<{cleanup_id:string;evidence_review_id:string;object_key:string;claim_token:string}>(
          "SELECT * FROM public.rinovyx_claim_refund_evidence_cleanup($1::integer)",[batchSize]);
        let completed=0,deferred=0;
        for(const job of jobs.rows) {
          const deleted=await deleteEvidence(job.object_key);
          const recorded=await client.query<{recorded:boolean}>(
            "SELECT public.rinovyx_finish_refund_evidence_cleanup($1::uuid,$2::uuid,$3::boolean,$4::text) AS recorded",
            [job.cleanup_id,job.claim_token,deleted,deleted?null:"storage_delete_failed"]);
          if(recorded.rows[0]?.recorded!==true) throw new Error("Refund evidence cleanup claim was lost before result persistence.");
          if(deleted)completed++;else deferred++;
        }
        await client.query("COMMIT");open=false;
        if(completed||deferred)logger.info({completed,deferred},"RINOVYX orphan refund evidence cleanup batch finished");
      } catch(error) {
        if(client&&open){try{await client.query("ROLLBACK");open=false}catch{/* discard uncertain connection */}}
        logger.error({err:error},"RINOVYX orphan refund evidence cleanup batch failed");
      } finally {
        client?.release(open?new Error("Uncertain refund evidence cleanup transaction"):undefined);
        running=undefined;schedule();
      }
    })();
    await running;
  };
  return Object.freeze({
    id:"rinovyx-refund-evidence-cleanup-worker",version:"1.0.0",
    dependencies:["rinovyx-postgres-pool","rinovyx-financial-worker-postgres-pool"],
    initialize:async(_context:ModuleContext):Promise<void>=>{
      const result=await pool.query<{available:boolean;claim_executable:boolean;finish_executable:boolean;worker_member:boolean;is_login:boolean;is_superuser:boolean;bypass_rls:boolean;is_app_role:boolean}>(
        `SELECT to_regprocedure('public.rinovyx_claim_refund_evidence_cleanup(integer)') IS NOT NULL AS available,
          has_function_privilege(current_user,'public.rinovyx_claim_refund_evidence_cleanup(integer)','EXECUTE') AS claim_executable,
          has_function_privilege(current_user,'public.rinovyx_finish_refund_evidence_cleanup(uuid,uuid,boolean,text)','EXECUTE') AS finish_executable,
          pg_has_role(current_user,'rinovyx_financial_worker','MEMBER') AS worker_member,
          role.rolcanlogin AS is_login,role.rolsuper AS is_superuser,role.rolbypassrls AS bypass_rls,current_user='infinyx_app' AS is_app_role
         FROM pg_catalog.pg_roles role WHERE role.rolname=current_user`);
      const row=result.rows[0];
      if(!row?.available)throw new Error("RINOVYX refund evidence cleanup migration is not installed.");
      if(!row.claim_executable||!row.finish_executable||!row.worker_member||!row.is_login||row.is_superuser||row.bypass_rls||row.is_app_role)
        throw new Error("RINOVYX refund evidence cleanup worker identity is not isolated or authorized.");
    },
    start:async(_context:ModuleContext):Promise<void>=>{stopped=false;await runBatch()},
    stop:async(_context:ModuleContext):Promise<void>=>{stopped=true;if(timer!==undefined)clearTimeout(timer);timer=undefined;await running}
  });
}
