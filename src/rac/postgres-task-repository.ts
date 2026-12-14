import type { AuthenticatedPrincipal } from "../core/authenticated-principal.js";
import {
  getTenantTransactionContext,
  type TenantTransaction
} from "../persistence/tenant-transaction.js";
import {
  transitionRacTask,
  type RacTaskCommand,
  type RacTaskRecord
} from "./task-state.js";

export interface RacTaskSubmission {
  readonly taskType: string;
  /** Opaque domain-record reference; never store prompts, secrets, or customer PII here. */
  readonly inputRef: string;
  readonly payloadVersion?: number;
  readonly idempotencyKey: string;
  readonly maxAttempts?: number;
  readonly availableAt?: string;
}

export interface RacTaskClaimOptions {
  readonly workerId: string;
  readonly batchSize?: number;
  readonly leaseSeconds?: number;
}

interface RacTaskDbRow {
  readonly task_id: string;
  readonly tenant_id: string;
  readonly task_type: string;
  readonly input_ref: string;
  readonly payload_version: number;
  readonly idempotency_key: string;
  readonly status: RacTaskRecord["status"];
  readonly version: string | number;
  readonly attempt_count: number;
  readonly max_attempts: number;
  readonly available_at: Date | string;
  readonly worker_id: string | null;
  readonly lease_token: string | null;
  readonly lease_expires_at: Date | string | null;
  readonly last_error_code: string | null;
  readonly created_at: Date | string;
  readonly updated_at: Date | string;
}

export class RacTaskConflictError extends Error {
  constructor() {
    super("RAC task changed concurrently or its idempotency key was reused with different input.");
    this.name = "RacTaskConflictError";
  }
}

export class RacTaskRepositoryError extends Error {
  constructor() {
    super("RAC task persistence operation failed.");
    this.name = "RacTaskRepositoryError";
  }
}

function timestamp(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new RacTaskRepositoryError();
  return date.toISOString();
}

function safeInteger(value: number | string): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new RacTaskRepositoryError();
  return parsed;
}

export function parseRacRecoveryCount(value: number | string): number {
  return safeInteger(value);
}

export function mapRacTaskRow(row: RacTaskDbRow): RacTaskRecord {
  const hasLease = row.lease_token !== null &&
    row.worker_id !== null && row.lease_expires_at !== null;
  if ((row.lease_token !== null || row.worker_id !== null || row.lease_expires_at !== null) && !hasLease) {
    throw new RacTaskRepositoryError();
  }
  return Object.freeze({
    taskId: row.task_id,
    scope: Object.freeze({ kind: "tenant" as const, tenantId: row.tenant_id }),
    taskType: row.task_type,
    idempotencyKey: row.idempotency_key,
    payloadVersion: safeInteger(row.payload_version),
    status: row.status,
    version: safeInteger(row.version),
    attemptCount: safeInteger(row.attempt_count),
    maxAttempts: safeInteger(row.max_attempts),
    availableAt: timestamp(row.available_at),
    createdAt: timestamp(row.created_at),
    updatedAt: timestamp(row.updated_at),
    ...(hasLease ? {
      lease: Object.freeze({
        workerId: row.worker_id!,
        leaseToken: row.lease_token!,
        leaseExpiresAt: timestamp(row.lease_expires_at!)
      })
    } : {}),
    ...(row.last_error_code ? { lastErrorCode: row.last_error_code } : {})
  });
}

function assertTenant(
  transaction: TenantTransaction,
  principal: AuthenticatedPrincipal,
  tenantId: string
): void {
  const context = getTenantTransactionContext(transaction, principal);
  if (context.tenantId !== tenantId) throw new RacTaskRepositoryError();
}

export class PostgresRacTaskRepository {
  async enqueue(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal,
    submission: RacTaskSubmission
  ): Promise<RacTaskRecord> {
    const context = getTenantTransactionContext(transaction, principal);
    const maxAttempts = submission.maxAttempts ?? 3;
    const payloadVersion = submission.payloadVersion ?? 1;
    const availableAt = submission.availableAt ?? new Date().toISOString();
    if (!/^[a-z][a-z0-9._-]{0,95}$/.test(submission.taskType) ||
        !/^[A-Za-z0-9._:-]{1,256}$/.test(submission.inputRef) ||
        !/^[A-Za-z0-9._:-]{16,128}$/.test(submission.idempotencyKey) ||
        !Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 20 ||
        !Number.isSafeInteger(payloadVersion) || payloadVersion < 1 || payloadVersion > 16 ||
        !Number.isFinite(Date.parse(availableAt))) {
      throw new TypeError("RAC task submission is invalid.");
    }

    const inserted = await transaction.query<RacTaskDbRow>(
      `INSERT INTO public.rac_tasks
         (tenant_id, task_type, input_ref, payload_version, idempotency_key, max_attempts, available_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz)
       ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
       RETURNING task_id, tenant_id, task_type, input_ref, payload_version, idempotency_key, status,
                 version, attempt_count, max_attempts, available_at, worker_id,
                 lease_token, lease_expires_at, last_error_code, created_at, updated_at`,
      [context.tenantId, submission.taskType, submission.inputRef,
        payloadVersion, submission.idempotencyKey, maxAttempts, availableAt]
    );
    if (inserted[0]) return mapRacTaskRow(inserted[0]);

    const existing = await transaction.query<RacTaskDbRow>(
      `SELECT task_id, tenant_id, task_type, input_ref, payload_version, idempotency_key, status,
              version, attempt_count, max_attempts, available_at, worker_id,
              lease_token, lease_expires_at, last_error_code, created_at, updated_at
         FROM public.rac_tasks
        WHERE tenant_id = $1 AND idempotency_key = $2`,
      [context.tenantId, submission.idempotencyKey]
    );
    if (!existing[0] || existing[0].task_type !== submission.taskType ||
        existing[0].input_ref !== submission.inputRef ||
        existing[0].payload_version !== payloadVersion ||
        existing[0].max_attempts !== maxAttempts) {
      throw new RacTaskConflictError();
    }
    return mapRacTaskRow(existing[0]);
  }

  async claim(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal,
    options: RacTaskClaimOptions
  ): Promise<readonly RacTaskRecord[]> {
    const context = getTenantTransactionContext(transaction, principal);
    const batchSize = options.batchSize ?? 5;
    const leaseSeconds = options.leaseSeconds ?? 120;
    if (!/^[A-Za-z0-9._:-]{1,128}$/.test(options.workerId) ||
        !Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 25 ||
        !Number.isSafeInteger(leaseSeconds) || leaseSeconds < 15 || leaseSeconds > 900) {
      throw new TypeError("RAC task claim options are invalid.");
    }
    assertTenant(transaction, principal, context.tenantId);
    const rows = await transaction.query<RacTaskDbRow>(
      `SELECT task_id, $1::text AS tenant_id, task_type, input_ref, payload_version, idempotency_key,
              'leased'::text AS status, version, attempt_count, max_attempts,
              available_at, worker_id, lease_token, lease_expires_at,
              NULL::text AS last_error_code, created_at, updated_at
         FROM public.claim_rac_tasks_for_current_tenant($2, $3, $4)`,
      [context.tenantId, options.workerId, batchSize, leaseSeconds]
    );
    return Object.freeze(rows.map(mapRacTaskRow));
  }

  async transition(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal,
    taskId: string,
    expectedVersion: number,
    command: RacTaskCommand
  ): Promise<RacTaskRecord> {
    const context = getTenantTransactionContext(transaction, principal);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(taskId) ||
        !Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
      throw new TypeError("RAC task transition reference is invalid.");
    }
    const selected = await transaction.query<RacTaskDbRow>(
      `SELECT task_id, tenant_id, task_type, input_ref, payload_version, idempotency_key, status,
              version, attempt_count, max_attempts, available_at, worker_id,
              lease_token, lease_expires_at, last_error_code, created_at, updated_at
         FROM public.rac_tasks
        WHERE tenant_id = $1 AND task_id = $2::uuid`,
      [context.tenantId, taskId]
    );
    if (!selected[0]) throw new RacTaskConflictError();
    const current = mapRacTaskRow(selected[0]);
    if (current.version !== expectedVersion) throw new RacTaskConflictError();
    const next = transitionRacTask(current, command);
    const lease = next.lease;
    const updated = await transaction.query<RacTaskDbRow>(
      `UPDATE public.rac_tasks
          SET status = $1,
              version = $2,
              attempt_count = $3,
              available_at = $4::timestamptz,
              worker_id = $5,
              lease_token = $6::uuid,
              lease_expires_at = $7::timestamptz,
              last_error_code = $8
        WHERE tenant_id = $9 AND task_id = $10::uuid AND version = $11
        RETURNING task_id, tenant_id, task_type, input_ref, payload_version, idempotency_key, status,
                  version, attempt_count, max_attempts, available_at, worker_id,
                  lease_token, lease_expires_at, last_error_code, created_at, updated_at`,
      [next.status, next.version, next.attemptCount, next.availableAt,
        lease?.workerId ?? null, lease?.leaseToken ?? null,
        lease?.leaseExpiresAt ?? null, next.lastErrorCode ?? null,
        context.tenantId, taskId, expectedVersion]
    );
    const persisted = updated[0];
    if (updated.length !== 1 || !persisted) throw new RacTaskConflictError();
    return mapRacTaskRow(persisted);
  }
  async recoverExpired(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal,
    batchSize = 25
  ): Promise<number> {
    getTenantTransactionContext(transaction, principal);
    if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 100) {
      throw new TypeError("RAC recovery batch size is invalid.");
    }
    const rows = await transaction.query<{ recovered_count: number | string }>(
      `SELECT public.recover_expired_rac_tasks_for_current_tenant($1) AS recovered_count`,
      [batchSize]
    );
    const result = rows[0];
    if (!result) throw new RacTaskRepositoryError();
    return parseRacRecoveryCount(result.recovered_count);
  }

}
