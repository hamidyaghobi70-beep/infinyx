import type { AuthenticatedPrincipal } from "../core/authenticated-principal.js";
import type {
  AgentTaskRecord,
  AgentTaskRequest,
  AgentTaskResult
} from "./agent-contracts.js";
import type { AgentTaskScope } from "./namespaced-agent-task-store.js";
import type {
  AgentTaskWriteResult
} from "./sqlite-agent-task-store.js";

export interface DurableAgentTaskPersistence {
  create(
    principal: AuthenticatedPrincipal,
    scope: AgentTaskScope,
    record: AgentTaskRecord
  ): Promise<AgentTaskWriteResult>;
  update(
    principal: AuthenticatedPrincipal,
    scope: AgentTaskScope,
    record: AgentTaskRecord,
    expectedRevision: number
  ): Promise<AgentTaskWriteResult>;
}

/**
 * Reserves durable metadata before dispatch and records the observed outcome.
 * It never persists prompts or outputs and never replays unresolved work.
 */
export class DurableAgentTaskExecutor {
  constructor(
    private readonly persistence: DurableAgentTaskPersistence,
    private readonly now: () => number = Date.now
  ) {
    if (!persistence || typeof persistence.create !== "function" ||
        typeof persistence.update !== "function" || typeof now !== "function") {
      throw new TypeError("Durable task persistence configuration is invalid.");
    }
  }

  async execute(
    principal: AuthenticatedPrincipal,
    scope: AgentTaskScope,
    request: AgentTaskRequest,
    dispatch: () => Promise<AgentTaskResult>
  ): Promise<AgentTaskResult> {
    if (!request || typeof request.taskId !== "string" ||
        !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(request.taskId) ||
        typeof dispatch !== "function") {
      return { status: "rejected", taskId: "unknown", reason: "Durable task request is invalid." };
    }

    const startedAt = this.now();
    const initial: AgentTaskRecord = {
      taskId: request.taskId,
      status: "running",
      executionState: "running",
      startedAt
    };

    let created: AgentTaskWriteResult;
    try {
      created = await this.persistence.create(principal, scope, initial);
    } catch {
      return { status: "error", taskId: request.taskId, code: "TASK_PERSISTENCE_ERROR" };
    }
    if (created.status !== "created") {
      return {
        status: "rejected",
        taskId: request.taskId,
        reason: created.status === "conflict"
          ? "A durable task with this identifier already exists."
          : "Durable task reservation could not be confirmed."
      };
    }

    let result: AgentTaskResult;
    let dispatchOutcomeUnknown = false;
    try {
      result = await dispatch();
    } catch {
      // A thrown dispatch boundary does not prove that downstream work never
      // started. Preserve an unresolved record and never automatically replay it.
      dispatchOutcomeUnknown = true;
      result = {
        status: "error",
        taskId: request.taskId,
        code: "EXECUTION_OUTCOME_UNKNOWN"
      };
    }

    const finishedAt = this.now();
    const terminal: AgentTaskRecord = dispatchOutcomeUnknown
      ? {
          taskId: request.taskId,
          status: "error",
          executionState: "unresolved",
          startedAt,
          reason: "EXECUTION_OUTCOME_UNKNOWN"
        }
      : {
          taskId: request.taskId,
          status: result.status,
          executionState: result.status === "cancelled" || result.status === "timed_out"
            ? result.executionState
            : "settled",
          startedAt,
          ...(result.status === "cancelled" || result.status === "timed_out"
            ? result.executionState === "settled" ? { finishedAt } : {}
            : { finishedAt }),
          ...(result.status === "rejected"
            ? { reason: result.reason.slice(0, 512) }
            : result.status === "error"
              ? { reason: result.code }
              : {})
        };

    let updated: AgentTaskWriteResult;
    try {
      updated = await this.persistence.update(principal, scope, terminal, created.revision);
    } catch {
      return { status: "error", taskId: request.taskId, code: "TASK_PERSISTENCE_ERROR" };
    }
    if (updated.status !== "updated") {
      return { status: "error", taskId: request.taskId, code: "TASK_PERSISTENCE_CONFLICT" };
    }
    return result;
  }
}
