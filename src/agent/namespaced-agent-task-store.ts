import { createHash } from "node:crypto";
import type { AgentTaskRecord } from "./agent-contracts.js";
import type {
  AgentTaskStore,
  AgentTaskWriteResult,
  StoredAgentTaskRecord
} from "./sqlite-agent-task-store.js";

export type AgentPersonaId = "hana" | "hamid" | "rina";

export interface AgentTaskScope {
  /** Must come from authenticated server-side tenant context, never request JSON. */
  readonly tenantId: string;
  readonly agentId: AgentPersonaId;
}

export interface ScopedAgentTaskStore {
  create(scope: AgentTaskScope, record: AgentTaskRecord): Promise<AgentTaskWriteResult>;
  read(scope: AgentTaskScope, taskId: string): Promise<StoredAgentTaskRecord | null>;
  update(
    scope: AgentTaskScope,
    record: AgentTaskRecord,
    expectedRevision: number
  ): Promise<AgentTaskWriteResult>;
}

/**
 * Adds tenant + persona isolation to a low-level task store without storing raw
 * tenant identifiers in its task key. This is a namespace guard, not an
 * authentication mechanism: callers must derive scope from verified server context.
 */
export class NamespacedAgentTaskStore implements ScopedAgentTaskStore {
  constructor(private readonly store: AgentTaskStore) {}

  async create(scope: AgentTaskScope, record: AgentTaskRecord): Promise<AgentTaskWriteResult> {
    return this.store.create(namespacedRecord(scope, record));
  }

  async read(scope: AgentTaskScope, taskId: string): Promise<StoredAgentTaskRecord | null> {
    const stored = await this.store.read(namespacedTaskId(scope, taskId));
    return stored ? Object.freeze({ ...stored, taskId }) : null;
  }

  async update(
    scope: AgentTaskScope,
    record: AgentTaskRecord,
    expectedRevision: number
  ): Promise<AgentTaskWriteResult> {
    return this.store.update(namespacedRecord(scope, record), expectedRevision);
  }
}

function namespacedRecord(scope: AgentTaskScope, record: AgentTaskRecord): AgentTaskRecord {
  return Object.freeze({ ...record, taskId: namespacedTaskId(scope, record.taskId) });
}

function namespacedTaskId(scope: AgentTaskScope, taskId: string): string {
  if (!scope || typeof scope !== "object" ||
      typeof scope.tenantId !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(scope.tenantId) ||
      !["hana", "hamid", "rina"].includes(scope.agentId)) {
    throw new TypeError("Agent task scope is invalid.");
  }
  if (typeof taskId !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(taskId)) {
    throw new TypeError("Task identifier is invalid.");
  }
  return `scoped:${createHash("sha256")
    .update(scope.tenantId)
    .update("\\0")
    .update(scope.agentId)
    .update("\\0")
    .update(taskId)
    .digest("hex")}`;
}
