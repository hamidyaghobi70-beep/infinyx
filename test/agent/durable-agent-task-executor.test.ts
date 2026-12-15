import { describe, expect, it, vi } from "vitest";
import type { AuthenticatedPrincipal } from "../../src/core/authenticated-principal.js";
import { DurableAgentTaskExecutor, type DurableAgentTaskPersistence } from "../../src/agent/durable-agent-task-executor.js";
import type { AgentTaskRecord } from "../../src/agent/agent-contracts.js";

function persistenceMock() {
  const updates: AgentTaskRecord[] = [];
  const persistence: DurableAgentTaskPersistence = {
    create: vi.fn(async () => ({ status: "created" as const, revision: 1 as const })),
    update: vi.fn(async (_principal, _scope, record) => {
      updates.push(record);
      return { status: "updated" as const, revision: 2 };
    })
  };
  return { persistence, updates };
}

const principal = {} as AuthenticatedPrincipal;
const scope = { tenantId: "tenant-a", agentId: "rina" as const };

describe("DurableAgentTaskExecutor", () => {
  it("persists an uncertain dispatch exception as unresolved and never replays it", async () => {
    const { persistence, updates } = persistenceMock();
    const dispatch = vi.fn(async () => {
      throw new Error("transport closed after request submission");
    });
    const executor = new DurableAgentTaskExecutor(persistence, () => 100);

    const result = await executor.execute(
      principal,
      scope,
      { taskId: "task-uncertain", prompt: "create a campaign draft" },
      dispatch
    );

    expect(result).toEqual({
      status: "error",
      taskId: "task-uncertain",
      code: "EXECUTION_OUTCOME_UNKNOWN"
    });
    expect(updates).toEqual([{
      taskId: "task-uncertain",
      status: "error",
      executionState: "unresolved",
      startedAt: 100,
      reason: "EXECUTION_OUTCOME_UNKNOWN"
    }]);
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it("does not dispatch when durable reservation is not confirmed", async () => {
    const persistence: DurableAgentTaskPersistence = {
      create: vi.fn(async () => ({ status: "conflict" as const, currentRevision: 1 })),
      update: vi.fn(async () => ({ status: "updated" as const, revision: 2 }))
    };
    const dispatch = vi.fn(async () => ({
      status: "completed" as const,
      taskId: "task-conflict",
      output: "should not run"
    }));
    const executor = new DurableAgentTaskExecutor(persistence, () => 100);

    const result = await executor.execute(
      principal,
      scope,
      { taskId: "task-conflict", prompt: "draft" },
      dispatch
    );

    expect(result.status).toBe("rejected");
    expect(dispatch).not.toHaveBeenCalled();
    expect(persistence.update).not.toHaveBeenCalled();
  });
});
