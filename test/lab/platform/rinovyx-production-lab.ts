import { AgentModule } from "../../../src/agent/agent-module.js";
import { createAgentModuleIntelligencePort } from "../../../src/agent/intelligence-agent-port.js";
import { IntelligenceCore, type IntelligenceAuthorizationPort } from "../../../src/core/intelligence-core.js";
import type { ModelPort } from "../../../src/agent/model-port.js";
import { CoreEngine } from "../../../src/core/core-engine.js";
import { createCoreEngineLabAdapter } from "./core-engine-adapter.js";
import type { LabModuleAdapter } from "./module-graph.js";
import { LabSystemHarness } from "./module-graph.js";
import { createRinovyxDomainEngineLabAdapters } from "./rinovyx-domain-engine-adapters.js";

/**
 * Explicit inventory gaps. These are intentionally not represented by fake
 * engines: the production source does not currently expose an Intelligence
 * Core CoreModule, and companion profiles still use legacy ario/rina IDs.
 */
export const RINOVYX_LAB_INTEGRATION_GAPS = Object.freeze([
  Object.freeze({
    id: "intelligence-core",
    reason: "No production Intelligence Core module is currently present in the source tree."
  }),
  Object.freeze({
    id: "hamid-hana-companion-identity",
    reason: "The production companion profile still exposes the legacy ario/rina identifiers."
  })
]);

export interface RinovyxProductionLabOptions {
  readonly modelPort?: ModelPort;
}

export function createRinovyxProductionLab(options: RinovyxProductionLabOptions = {}) {
  const modelPort: ModelPort = options.modelPort ?? {
    complete: async () => "deterministic local lab response"
  };
  const core = new CoreEngine();
  const agent = new AgentModule({ modelPort });
  core.register(agent);

  const harness = new LabSystemHarness();
  harness.register(createCoreEngineLabAdapter(core));

  const domainAdapters = createRinovyxDomainEngineLabAdapters();
  for (const adapter of domainAdapters) {
    const coreDependentAdapter: LabModuleAdapter = Object.freeze({
      id: adapter.id,
      dependsOn: Object.freeze(["rinovyx-core-engine"]),
      capabilities: adapter.capabilities,
      start: adapter.start,
      stop: adapter.stop
    });
    harness.register(coreDependentAdapter);
  }

  return Object.freeze({
    harness,
    core,
    agent,
    engineIds: Object.freeze([
      "rinovyx-core-engine",
      ...domainAdapters.map((adapter) => adapter.id)
    ]),
    integrationGaps: RINOVYX_LAB_INTEGRATION_GAPS
  });
}
