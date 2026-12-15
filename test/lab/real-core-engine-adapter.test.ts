import { describe, expect, it } from "vitest";
import { AgentModule } from "../../src/agent/agent-module.js";
import type { ModelPort } from "../../src/agent/model-port.js";
import { CoreEngine } from "../../src/core/core-engine.js";
import { createCoreEngineLabAdapter } from "./platform/core-engine-adapter.js";
import { LabSystemHarness } from "./platform/module-graph.js";

describe("real RINOVYX CoreEngine lab adapter", () => {
  it("runs the actual CoreEngine registry and AgentModule lifecycle inside the lab", async () => {
    const model: ModelPort = {
      complete: async () => "lab-agent-result"
    };
    const agent = new AgentModule({ modelPort: model });
    const core = new CoreEngine();
    core.register(agent);
    core.register({
      id: "lab-observer",
      version: "1.0.0",
      dependencies: ["agent"],
      initialize: async () => undefined,
      start: async () => undefined,
      stop: async () => undefined
    });

    const harness = new LabSystemHarness();
    harness.register(createCoreEngineLabAdapter(core));
    const started = await harness.start();
    expect(started.startedModules).toEqual(["rinovyx-core-engine"]);
    expect(core.state).toBe("running");
    expect(core.getModules().map((module) => module.id)).toEqual(["agent", "lab-observer"]);

    await expect(agent.execute({
      taskId: "real-agent-lab",
      prompt: "Exercise the actual AgentModule through its production runtime."
    })).resolves.toMatchObject({
      status: "completed",
      taskId: "real-agent-lab",
      output: "lab-agent-result"
    });

    const stopped = await harness.stop();
    expect(stopped.stoppedModules).toEqual(["rinovyx-core-engine"]);
    expect(core.state).toBe("stopped");
    expect(agent.isAccepting).toBe(false);
  });

  it("fails closed when the CoreEngine is not fresh", async () => {
    const core = new CoreEngine();
    await core.initialize();
    const harness = new LabSystemHarness();
    harness.register(createCoreEngineLabAdapter(core));
    await expect(harness.start()).rejects.toThrow("fresh, uninitialized CoreEngine");
    await core.stop();
  });
});
