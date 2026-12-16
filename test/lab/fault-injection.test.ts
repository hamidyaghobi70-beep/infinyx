import { afterEach, describe, expect, it } from "vitest";
import { createLabRuntime, deferred, ScriptedModelPort } from "./support/scenario-harness.js";

const runtimes: ReturnType<typeof createLabRuntime>[] = [];
function runtime(model: ScriptedModelPort, options?: ConstructorParameters<typeof createLabRuntime>[1]) {
  const instance = createLabRuntime(model, options);
  runtimes.push(instance);
  return instance;
}
afterEach(() => { for (const instance of runtimes.splice(0)) instance.shutdown(); });

describe("RINOVYX lab fault injection", () => {
  it("cancels before provider dispatch without invoking the model", async () => {
    const model = new ScriptedModelPort([{ kind: "return", output: "must-not-run" }]);
    const instance = runtime(model);
    const controller = new AbortController();
    const pending = instance.execute({ taskId: "cancel-before-start", prompt: "synthetic scenario", signal: controller.signal });
    controller.abort();
    await expect(pending).resolves.toMatchObject({ status: "cancelled", executionState: "settled" });
    expect(model.requests).toHaveLength(0);
  });

  it("records timeout as unresolved until a non-cooperative provider really settles", async () => {
    const gate = deferred<string>();
    const model = new ScriptedModelPort([{ kind: "deferred", gate }]);
    const instance = runtime(model);
    await expect(instance.execute({
      taskId: "timeout-unresolved", prompt: "synthetic slow provider", timeoutMs: 5
    })).resolves.toMatchObject({ status: "timed_out", executionState: "unresolved" });
    expect(instance.getTaskStatus("timeout-unresolved"))
      .toMatchObject({ status: "timed_out", executionState: "unresolved" });
    gate.resolve("late but observed");
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(instance.getTaskStatus("timeout-unresolved"))
      .toMatchObject({ status: "timed_out", executionState: "settled" });
  });

  it("isolates provider failure details from the public result while retaining a trace", async () => {
    const model = new ScriptedModelPort([{ kind: "throw", message: "private simulated endpoint detail" }]);
    const instance = runtime(model);
    await expect(instance.execute({ taskId: "provider-fault", prompt: "inject failure" }))
      .resolves.toEqual({ status: "error", taskId: "provider-fault", code: "MODEL_PROVIDER_ERROR" });
    expect(model.trace.map((entry) => entry.event)).toEqual(["model.started", "model.failed"]);
    expect(model.trace.map((entry) => entry.sequence)).toEqual([1, 2]);
    expect(JSON.stringify(model.trace)).not.toContain("private simulated endpoint detail");
  });

  it("rejects oversized outputs from a simulated provider", async () => {
    const instance = runtime(new ScriptedModelPort([{ kind: "return", output: "x".repeat(50) }]), { maxOutputLength: 20 });
    await expect(instance.execute({ taskId: "oversized-output", prompt: "synthetic output" }))
      .resolves.toMatchObject({ status: "error", code: "INVALID_MODEL_RESPONSE" });
  });
});
