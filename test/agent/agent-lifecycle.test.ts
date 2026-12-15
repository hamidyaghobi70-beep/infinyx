import { describe, expect, it } from "vitest";
import { CoreEngine } from "../../src/core/core-engine.js";
import { AgentModule } from "../../src/agent/agent-module.js";
import type { AuthenticatedPrincipal } from "../../src/core/authenticated-principal.js";
import type { DurableAgentTaskPersistence } from "../../src/agent/durable-agent-task-executor.js";

describe("Agent CoreModule lifecycle", () => {
  it("starts and stops through CoreEngine ModuleContext", async () => {
    const core = new CoreEngine();
    const agent = new AgentModule({ modelPort: { complete: async () => "ok" } });
    core.register(agent);

    await expect(agent.execute({ taskId: "before", prompt: "hello" }))
      .resolves.toMatchObject({ status: "rejected" });
    await core.initialize();
    expect(core.getModuleStates().get("agent")).toBe("initialized");
    await core.start();
    expect(core.getModuleStates().get("agent")).toBe("running");
    await expect(agent.execute({ taskId: "running", prompt: "hello" }))
      .resolves.toMatchObject({ status: "completed", output: "ok" });
    await core.stop();
    expect(core.getModuleStates().get("agent")).toBe("stopped");
    await expect(agent.execute({ taskId: "after", prompt: "hello" }))
      .resolves.toMatchObject({ status: "rejected" });
  });

  it("rejects malformed durable requests before creating a persistence record", async () => {
    const create = async () => ({ status: "created" as const, revision: 1 as const });
    let reservations = 0;
    const persistence: DurableAgentTaskPersistence = {
      create: async (...args) => {
        reservations += 1;
        return create(...args);
      },
      update: async () => ({ status: "updated" as const, revision: 2 })
    };
    const core = new CoreEngine();
    const agent = new AgentModule({
      modelPort: { complete: async () => "unused" },
      taskPersistence: persistence
    });
    core.register(agent);
    await core.initialize();
    await core.start();

    await expect(agent.executeDurable(
      { taskId: "invalid-durable", prompt: " " },
      {} as AuthenticatedPrincipal,
      { tenantId: "tenant-a", agentId: "hana" }
    )).resolves.toMatchObject({ status: "rejected" });
    expect(reservations).toBe(0);
    await core.stop();
  });

  it("stops accepting new work as shutdown begins", async () => {
    const core = new CoreEngine();
    const agent = new AgentModule({ modelPort: { complete: async () => "ok" } });
    core.register(agent);
    await core.initialize();
    await core.start();
    const stopping = core.stop();
    // CoreEngine aborts ModuleContext.shutdownSignal synchronously at stop initiation.
    expect(agent.isAccepting).toBe(false);
    await stopping;
    expect(agent.isAccepting).toBe(false);
    await expect(agent.execute({ taskId: "after-shutdown", prompt: "hello" }))
      .resolves.toMatchObject({ status: "rejected" });
  });

  it("requests cooperative cancellation of in-flight work when Core shutdown begins", async () => {
    let release!: (value: string) => void;
    const gate = new Promise<string>((resolve) => { release = resolve; });
    const core = new CoreEngine();
    const agent = new AgentModule({ modelPort: { complete: () => gate } });
    core.register(agent);
    await core.initialize();
    await core.start();

    const pending = agent.execute({ taskId: "in-flight", prompt: "hello" });
    await Promise.resolve();
    const stopping = core.stop();
    await expect(pending).resolves.toMatchObject({ status: "cancelled", executionState: "unresolved" });
    await stopping;
    expect(agent.getTaskStatus("in-flight")).toMatchObject({
      status: "cancelled", executionState: "unresolved"
    });

    release("late provider response");
    await Promise.resolve();
    await Promise.resolve();
    expect(agent.getTaskStatus("in-flight")).toMatchObject({
      status: "cancelled", executionState: "settled"
    });
  });
});
