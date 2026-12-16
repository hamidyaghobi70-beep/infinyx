import { describe, expect, it } from "vitest";
import { LabSystemHarness } from "./module-graph.js";

describe("RINOVYX synthetic full-system harness", () => {
  it("starts modules in dependency order and shuts them down in reverse order", async () => {
    const events: string[] = [];
    const system = new LabSystemHarness();
    system.register({
      id: "hana-engine", dependsOn: ["intelligence-core"], capabilities: ["conversation"],
      start: async (context) => { events.push("start:hana"); context.state.set("hana", true); },
      stop: async () => { events.push("stop:hana"); }
    });
    system.register({
      id: "intelligence-core", dependsOn: ["core-engine"], capabilities: ["memory-policy"],
      start: async () => { events.push("start:intelligence"); },
      stop: async () => { events.push("stop:intelligence"); }
    });
    system.register({
      id: "core-engine", dependsOn: [], capabilities: ["identity"],
      start: async () => { events.push("start:core"); },
      stop: async () => { events.push("stop:core"); }
    });
    const started = await system.start();
    expect(started.startedModules).toEqual(["core-engine", "intelligence-core", "hana-engine"]);
    const stopped = await system.stop();
    expect(stopped.stoppedModules).toEqual(["hana-engine", "intelligence-core", "core-engine"]);
    expect(events).toEqual([
      "start:core", "start:intelligence", "start:hana",
      "stop:hana", "stop:intelligence", "stop:core"
    ]);
  });

  it("rolls back already-started modules when a later module fails", async () => {
    const events: string[] = [];
    const system = new LabSystemHarness();
    system.register({
      id: "core-engine", dependsOn: [], capabilities: [],
      start: async () => { events.push("start:core"); },
      stop: async () => { events.push("stop:core"); }
    });
    system.register({
      id: "hana-engine", dependsOn: ["core-engine"], capabilities: [],
      start: async () => { throw new Error("synthetic startup fault"); },
      stop: async () => { events.push("stop:hana"); }
    });
    await expect(system.start()).rejects.toThrow("synthetic startup fault");
    expect(events).toEqual(["start:core", "stop:hana", "stop:core"]);
  });
});
