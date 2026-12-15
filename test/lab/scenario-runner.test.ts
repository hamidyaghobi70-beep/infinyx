import { describe, expect, it } from "vitest";
import { createLabRuntime, runLabScenario, ScriptedModelPort } from "./support/scenario-harness.js";

describe("RINOVYX extensible scenario runner", () => {
  it("runs a named multi-task scenario and returns immutable results", async () => {
    const scenario = await runLabScenario({
      id: "three-persona-smoke",
      description: "Run synthetic prompts through each current persona task scope.",
      run: async () => {
        const personas = ["hana", "hamid", "rina"] as const;
        const model = new ScriptedModelPort(personas.map((persona) => ({
          kind: "return" as const,
          output: `scenario-output:${persona}`
        })));
        const runtime = createLabRuntime(model);
        try {
          return await Promise.all(personas.map((persona) => runtime.execute({
            taskId: `scenario-${persona}`,
            prompt: `synthetic test for ${persona}`
          })));
        } finally {
          runtime.shutdown();
        }
      }
    });
    expect(scenario.id).toBe("three-persona-smoke");
    expect(scenario.results.map((result) => result.status)).toEqual(["completed", "completed", "completed"]);
    expect(Object.isFrozen(scenario.results)).toBe(true);
  });

  it("rejects malformed scenario identifiers before running user code", async () => {
    let called = false;
    await expect(runLabScenario({
      id: "../escape",
      description: "invalid scenario",
      run: async () => { called = true; return []; }
    })).rejects.toThrow("Lab scenario definition is invalid");
    expect(called).toBe(false);
  });
});
