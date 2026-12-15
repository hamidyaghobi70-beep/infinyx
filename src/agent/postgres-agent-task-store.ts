import type { AuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { TenantAuthorizationError, getTenantTransactionContext, withTenantTransaction, type TenantSqlPool, type TenantTransaction } from "../persistence/tenant-transaction.js";
import { requireTenantPermission, type TenantPermission } from "../security/tenant-authorization.js";
import type { AgentTaskRecord, AgentTaskStatus, AgentExecutionState } from "./agent-contracts.js";
import type { AgentTaskWriteResult, StoredAgentTaskRecord } from "./sqlite-agent-task-store.js";
import type { AgentTaskScope } from "./namespaced-agent-task-store.js";

interface TaskRow {
  readonly task_id: string;
  readonly status: AgentTaskStatus;
  readonly execution_state: AgentExecutionState;
  readonly started_at: string | number;
  readonly finished_at: string | number | null;
  readonly reason: string | null;
  readonly revision: string | number;
}

/**
 * PostgreSQL-backed task metadata. Each operation opens a verified tenant
 * transaction; the tenant scope is checked against its authenticated context.
 * This class is internal infrastructure, not an HTTP-facing authorization API.
 */
export class PostgresAgentTaskStore {
  constructor(private readonly pool: TenantSqlPool) {}

  async create(
    principal: AuthenticatedPrincipal,
    scope: AgentTaskScope,
    record: AgentTaskRecord
  ): Promise<AgentTaskWriteResult> {
    validateScope(scope);
    validateRecord(record);
    return this.withScope(principal, scope, async transaction => {
      const inserted = await transaction.query<{ revision: string | number }>(
        `INSERT INTO public.rinovyx_agent_task_records
           (tenant_id, agent_id, task_id, status, execution_state,
            started_at, finished_at, reason, revision)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1)
         ON CONFLICT (tenant_id, agent_id, task_id) DO NOTHING
         RETURNING revision`,
        [scope.tenantId, scope.agentId, record.taskId, record.status,
          record.executionState, record.startedAt, record.finishedAt ?? null, record.reason ?? null]
      );
      if (inserted[0]) return { status: "created", revision: 1 };
      const current = await this.readRevision(transaction, scope, record.taskId);
      return current === null
        ? { status: "not_found" }
        : { status: "conflict", currentRevision: current };
    });
  }

  async read(
    principal: AuthenticatedPrincipal,
    scope: AgentTaskScope,
    taskId: string
  ): Promise<StoredAgentTaskRecord | null> {
    validateScope(scope);
    validateTaskId(taskId);
    return this.withScope(principal, scope, async transaction => {
      const rows = await transaction.query<TaskRow>(
        `SELECT task_id, status, execution_state, started_at, finished_at, reason, revision
           FROM public.rinovyx_agent_task_records
          WHERE tenant_id = $1 AND agent_id = $2 AND task_id = $3`,
        [scope.tenantId, scope.agentId, taskId]
      );
      return rows[0] ? toRecord(rows[0]) : null;
    });
  }

  async update(
    principal: AuthenticatedPrincipal,
    scope: AgentTaskScope,
    record: AgentTaskRecord,
    expectedRevision: number
  ): Promise<AgentTaskWriteResult> {
    validateScope(scope);
    validateRecord(record);
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) {
      throw new TypeError("Expected task revision must be a positive safe integer.");
    }
    return this.withScope(principal, scope, async transaction => {
      const updated = await transaction.query<{ revision: string | number }>(
        `UPDATE public.rinovyx_agent_task_records
            SET status = $4, execution_state = $5, started_at = $6,
                finished_at = $7, reason = $8, revision = revision + 1,
                updated_at = clock_timestamp()
          WHERE tenant_id = $1 AND agent_id = $2 AND task_id = $3
            AND revision = $9
          RETURNING revision`,
        [scope.tenantId, scope.agentId, record.taskId, record.status,
          record.executionState, record.startedAt, record.finishedAt ?? null,
          record.reason ?? null, expectedRevision]
      );
      if (updated[0]) return { status: "updated", revision: expectedRevision + 1 };
      const current = await this.readRevision(transaction, scope, record.taskId);
      return current === null
        ? { status: "not_found" }
        : { status: "conflict", currentRevision: current };
    });
  }

  private async withScope<Result>(
    principal: AuthenticatedPrincipal,
    scope: AgentTaskScope,
    work: (transaction: TenantTransaction) => Promise<Result>
  ): Promise<Result> {
    return withTenantTransaction(this.pool, principal, scope.tenantId, async transaction => {
      const context = getTenantTransactionContext(transaction, principal);
      if (context.tenantId !== scope.tenantId) throw new TenantAuthorizationError();
      const permission: TenantPermission = scope.agentId === "rina"
        ? "marketing.manage"
        : scope.agentId === "hamid" ? "report.read" : "tenant.read";
      await requireTenantPermission(transaction, principal, permission, scope.tenantId);
      return work(transaction);
    });
  }

  private async readRevision(
    transaction: TenantTransaction,
    scope: AgentTaskScope,
    taskId: string
  ): Promise<number | null> {
    const rows = await transaction.query<{ revision: string | number }>(
      `SELECT revision FROM public.rinovyx_agent_task_records
        WHERE tenant_id = $1 AND agent_id = $2 AND task_id = $3`,
      [scope.tenantId, scope.agentId, taskId]
    );
    if (!rows[0]) return null;
    return safeInteger(rows[0].revision, "Stored task revision is invalid.");
  }
}

function validateScope(scope: AgentTaskScope): asserts scope is AgentTaskScope {
  if (!scope || typeof scope !== "object" ||
      typeof scope.tenantId !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(scope.tenantId) ||
      !["hana", "hamid", "rina"].includes(scope.agentId)) {
    throw new TenantAuthorizationError();
  }
}

function validateTaskId(taskId: string): void {
  if (typeof taskId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(taskId)) {
    throw new TypeError("Task identifier is invalid.");
  }
}

function validateRecord(record: AgentTaskRecord): void {
  if (!record || typeof record !== "object") throw new TypeError("Task record is invalid.");
  validateTaskId(record.taskId);
  const statuses: readonly AgentTaskStatus[] = ["running", "completed", "cancelled", "timed_out", "rejected", "error"];
  const executionStates: readonly AgentExecutionState[] = ["running", "unresolved", "settled"];
  if (!statuses.includes(record.status) || !executionStates.includes(record.executionState)) {
    throw new TypeError("Task status or execution state is invalid.");
  }
  if (!Number.isSafeInteger(record.startedAt) || record.startedAt < 0 ||
      (record.finishedAt !== undefined &&
        (!Number.isSafeInteger(record.finishedAt) || record.finishedAt < record.startedAt)) ||
      (record.reason !== undefined &&
        (typeof record.reason !== "string" || record.reason.length > 512 ||
         /[\u0000-\u001f\u007f-\u009f]/u.test(record.reason)))) {
    throw new TypeError("Task record metadata is invalid.");
  }
}

function safeInteger(value: string | number, message: string): number {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(number) || number < 0) throw new Error(message);
  return number;
}

function toRecord(row: TaskRow): StoredAgentTaskRecord {
  const startedAt = safeInteger(row.started_at, "Stored task start time is invalid.");
  const finishedAt = row.finished_at === null
    ? undefined
    : safeInteger(row.finished_at, "Stored task finish time is invalid.");
  const revision = safeInteger(row.revision, "Stored task revision is invalid.");
  return Object.freeze({
    taskId: row.task_id,
    status: row.status,
    executionState: row.execution_state,
    startedAt,
    ...(finishedAt === undefined ? {} : { finishedAt }),
    ...(row.reason === null ? {} : { reason: row.reason }),
    revision
  });
}
