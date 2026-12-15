import type { CoreEngine } from "../../../src/core/core-engine.js";
import type { LabSystemHarness, LabModuleAdapter } from "./module-graph.js";

/**
 * Bridges the real production CoreEngine lifecycle into the isolated lab.
 * Every CoreModule already registered on this CoreEngine is initialized and
 * started by the real registry; the lab does not replace modules with fakes.
 */
export function createCoreEngineLabAdapter(core: CoreEngine): LabModuleAdapter {
  if (!core || typeof core.getModules !== "function" ||
      typeof core.initialize !== "function" || typeof core.start !== "function" ||
      typeof core.stop !== "function") {
    throw new TypeError("A real CoreEngine instance is required.");
  }
  const modules = core.getModules();
  const moduleIds = modules.map((module) => module.id);
  let lifecycleOwned = false;
  if (new Set(moduleIds).size !== moduleIds.length) {
    throw new Error("CoreEngine contains duplicate module identifiers.");
  }
  return Object.freeze({
    id: "rinovyx-core-engine",
    dependsOn: [],
    capabilities: Object.freeze([
      "core-lifecycle",
      "core-policy",
      "core-protected-operations",
      ...moduleIds.map((id) => `core-module-${id}`)
    ]),
    start: async (context) => {
      if (context.signal.aborted) throw context.signal.reason ?? new Error("Lab startup cancelled.");
      if (core.state !== "created") {
        throw new Error("Lab CoreEngine adapter requires a fresh, uninitialized CoreEngine.");
      }
      lifecycleOwned = true;
      await core.initialize();
      if (context.signal.aborted) {
        await core.stop();
        throw context.signal.reason ?? new Error("Lab startup cancelled.");
      }
      await core.start();
      if (core.state !== "running") {
        throw new Error("The production CoreEngine did not reach running state.");
      }
      context.state.set("rinovyx.core.moduleIds", Object.freeze([...moduleIds]));
      context.emit("core-engine.running", { "module-count": moduleIds.length });
    },
    stop: async (context) => {
      if (!lifecycleOwned) return;
      if (core.state === "stopped") {
        lifecycleOwned = false;
        return;
      }
      await core.stop();
      if (core.state !== "stopped") throw new Error("The production CoreEngine did not stop cleanly.");
      lifecycleOwned = false;
      context.emit("core-engine.stopped", { "module-count": moduleIds.length });
    }
  });
}

/** Register the real CoreEngine composition as one lifecycle-managed lab adapter. */
export function registerCoreEngineWithLab(harness: LabSystemHarness, core: CoreEngine): void {
  harness.register(createCoreEngineLabAdapter(core));
}
