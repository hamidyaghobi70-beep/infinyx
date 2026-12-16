import { AgentModule } from "../../../src/agent/agent-module.js";
import { createAgentModuleIntelligencePort } from "../../../src/agent/intelligence-agent-port.js";
import { IntelligenceCore, type IntelligenceAuthorizationPort } from "../../../src/core/intelligence-core.js";
import { createRinovyxIntelligenceAgentPorts } from "../../../src/core/rinovyx-intelligence-agent-ports.js";
import { RinovyxCompanionConversation } from "../../../src/core/rinovyx-companion/conversation.js";
import { RinovyxCompanionCharacterEngine } from "../../../src/core/rinovyx-companion/character-engine.js";
import type { ModelPort } from "../../../src/agent/model-port.js";
import { CoreEngine } from "../../../src/core/core-engine.js";
import { createCoreEngineLabAdapter } from "./core-engine-adapter.js";
import type { LabModuleAdapter } from "./module-graph.js";
import { LabSystemHarness } from "./module-graph.js";
import { createRinovyxDomainEngineLabAdapters } from "./rinovyx-domain-engine-adapters.js";

/** No known companion identity gaps remain in the canonical production profile. */
export const RINOVYX_LAB_INTEGRATION_GAPS: readonly Readonly<{ id: string; reason: string }>[] = Object.freeze([]);

export interface RinovyxProductionLabOptions {
  readonly modelPort?: ModelPort;
  readonly authorization?: IntelligenceAuthorizationPort;
}

export function createRinovyxProductionLab(options: RinovyxProductionLabOptions = {}) {
  const modelPort: ModelPort = options.modelPort ?? {
    complete: async () => "deterministic local lab response"
  };
  const core = new CoreEngine();
  const agent = new AgentModule({ modelPort });
  core.register(agent);
  const createCharacterEngine = (characterId: "hamid" | "hana") => new RinovyxCompanionCharacterEngine({
    characterId,
    conversation: new RinovyxCompanionConversation({
      provider: {
        generate: async () => ({ text: characterId === "hamid" ? "پاسخ آزمایشگاهی حمید" : "پاسخ آزمایشگاهی هانا", inputTokens: 10, outputTokens: 8, providerModel: "deterministic-lab" })
      },
      budget: { maxEstimatedTurnCost: 1, estimateCost: () => 0 }
    }),
    policy: { authorize: async (request) => request.characterId === characterId },
    memory: { readSummary: async (request) => request.characterId === characterId ? null : Promise.reject(new Error("cross-character memory access")) }
  });
  const companionEngines = Object.freeze({
    hamid: createCharacterEngine("hamid"),
    hana: createCharacterEngine("hana")
  });
  const intelligenceCore = new IntelligenceCore(
    [createAgentModuleIntelligencePort(agent), ...createRinovyxIntelligenceAgentPorts({
      companionEngines
    })],
    options.authorization ?? {
      authorize: async (request) =>
        request.principalId === "lab-principal" &&
        request.tenantId === "00000000-0000-4000-8000-000000000001"
    }
  );
  core.register(intelligenceCore);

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
    intelligenceCore,
    companionEngines,
    engineIds: Object.freeze([
      "rinovyx-core-engine",
      ...domainAdapters.map((adapter) => adapter.id)
    ]),
    integrationGaps: RINOVYX_LAB_INTEGRATION_GAPS
  });
}
